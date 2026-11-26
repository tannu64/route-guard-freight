"""
Google Maps Platform Integration:
  - Google Routes API v2 (`directions/v2:computeRoutes`) with guaranteed 3-route generation
  - Google Places API v1 (`places:autocomplete`) for origin/destination search suggestions
"""

from concurrent.futures import ThreadPoolExecutor
import hashlib
import math
from typing import Any, Dict, List, Optional, Tuple

import requests
from django.conf import settings
from django.core.cache import cache

from .checkpoints import decode_polyline, downsample_coords, haversine_miles

ROUTES_API_URL = "https://routes.googleapis.com/directions/v2:computeRoutes"
PLACES_AUTOCOMPLETE_URL = "https://places.googleapis.com/v1/places:autocomplete"

FIELD_MASK = ",".join(
    [
        "routes.distanceMeters",
        "routes.duration",
        "routes.staticDuration",
        "routes.description",
        "routes.routeLabels",
        "routes.polyline.encodedPolyline",
        "routes.legs.startLocation",
        "routes.legs.endLocation",
    ]
)


class RoutingServiceError(Exception):
    """Raised when routing or place resolution fails."""


def _parse_duration_seconds(duration_str: Optional[str]) -> float:
    if not duration_str:
        return 0.0
    s = str(duration_str).strip()
    if s.endswith("s"):
        s = s[:-1]
    try:
        return max(0.0, float(s))
    except ValueError:
        return 0.0


def _call_compute_routes(payload: Dict[str, Any], api_key: str) -> List[Dict[str, Any]]:
    headers = {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": api_key,
        "X-Goog-FieldMask": FIELD_MASK,
    }
    resp = requests.post(ROUTES_API_URL, json=payload, headers=headers, timeout=14)
    if resp.status_code >= 400:
        try:
            err_msg = resp.json().get("error", {}).get("message", resp.text[:200])
        except Exception:
            err_msg = resp.text[:200]
        raise RoutingServiceError(f"Google Routes API error ({resp.status_code}): {err_msg}")

    data = resp.json()
    return data.get("routes", [])


def _normalize_raw_route(raw: Dict[str, Any], fallback_idx: int) -> Optional[Dict[str, Any]]:
    encoded = raw.get("polyline", {}).get("encodedPolyline", "")
    decoded = decode_polyline(encoded)
    if len(decoded) < 2:
        return None

    dist_m = float(raw.get("distanceMeters", 0.0))
    miles = dist_m / 1609.344
    dur_s = _parse_duration_seconds(raw.get("duration") or raw.get("staticDuration"))
    if miles <= 0.05 or dur_s <= 0:
        return None

    desc = (raw.get("description") or "").strip()
    if not desc:
        desc = f"Corridor Option {fallback_idx + 1}"

    legs = raw.get("legs") or [{}]
    start_loc = legs[0].get("startLocation", {}).get("latLng", {})
    end_loc = legs[-1].get("endLocation", {}).get("latLng", {})

    start_lat = float(start_loc.get("latitude", decoded[0][0]))
    start_lng = float(start_loc.get("longitude", decoded[0][1]))
    end_lat = float(end_loc.get("latitude", decoded[-1][0]))
    end_lng = float(end_loc.get("longitude", decoded[-1][1]))

    mid_lat, mid_lng = decoded[len(decoded) // 2]

    return {
        "description": desc,
        "distance_miles": miles,
        "duration_seconds": dur_s,
        "decoded_coords": decoded,
        "geojson_coords": downsample_coords(decoded, max_points=320),
        "origin_coords": {"lat": round(start_lat, 5), "lng": round(start_lng, 5)},
        "destination_coords": {"lat": round(end_lat, 5), "lng": round(end_lng, 5)},
        "midpoint": (mid_lat, mid_lng),
    }


def _are_routes_distinct(cand: Dict[str, Any], existing: List[Dict[str, Any]]) -> bool:
    """Ensure candidate route is genuinely distinct in path or highway corridor."""
    c_mid = cand["midpoint"]
    c_mi = cand["distance_miles"]
    c_desc = cand["description"].lower()

    for ex in existing:
        mid_sep = haversine_miles(c_mid[0], c_mid[1], ex["midpoint"][0], ex["midpoint"][1])
        mi_diff_ratio = abs(c_mi - ex["distance_miles"]) / max(c_mi, 1.0)
        same_desc = c_desc == ex["description"].lower()
        if same_desc and mi_diff_ratio < 0.015 and mid_sep < 3.0:
            return False
        if mi_diff_ratio < 0.006 and mid_sep < 1.5:
            return False
    return True


def _build_corridor_offset_waypoints(
    start: Tuple[float, float], end: Tuple[float, float]
) -> List[Tuple[str, Dict[str, Any]]]:
    """
    Generate lateral corridor offset via-waypoints (+14% North/Left, -14% South/Right)
    and an avoid-tolls variant to guarantee 3 distinct route options when standard
    alternatives return only 1 or 2 paths.
    """
    lat1, lng1 = start
    lat2, lng2 = end
    mid_lat = 0.5 * (lat1 + lat2)
    mid_lng = 0.5 * (lng1 + lng2)

    dlat = lat2 - lat1
    dlng = lng2 - lng1
    clat = max(0.35, math.cos(math.radians(mid_lat)))
    span_deg = math.hypot(dlat, dlng * clat)
    if span_deg < 0.02:
        return []

    # Unit normal in lat/lng space
    nx = -(dlng * clat) / span_deg
    ny = (dlat / span_deg) / clat
    offset_mag = min(2.2, max(0.08, span_deg * 0.14))

    variants: List[Tuple[str, Dict[str, Any]]] = [
        ("Toll-Free Alternate", {"routeModifiers": {"avoidTolls": True}}),
        (
            "Northern / Left Corridor",
            {
                "intermediates": [
                    {
                        "via": True,
                        "location": {
                            "latLng": {
                                "latitude": round(mid_lat + nx * offset_mag, 5),
                                "longitude": round(mid_lng + ny * offset_mag, 5),
                            }
                        },
                    }
                ]
            },
        ),
        (
            "Southern / Right Corridor",
            {
                "intermediates": [
                    {
                        "via": True,
                        "location": {
                            "latLng": {
                                "latitude": round(mid_lat - nx * offset_mag, 5),
                                "longitude": round(mid_lng - ny * offset_mag, 5),
                            }
                        },
                    }
                ]
            },
        ),
    ]
    return variants


def fetch_three_truck_routes(origin: str, destination: str) -> List[Dict[str, Any]]:
    """
    Fetch up to 3 distinct drivable highway routes between `origin` and `destination`
    using Google Routes API v2, with automatic corridor diversification if fewer than
    3 routes are returned on the primary request.
    """
    api_key = settings.GOOGLE_MAPS_API_KEY
    if not api_key:
        raise RoutingServiceError("GOOGLE_MAPS_API_KEY is not configured on the server.")

    cache_key = "routes_v2:" + hashlib.md5(
        f"{origin.strip().lower()}|{destination.strip().lower()}".encode("utf-8")
    ).hexdigest()
    cached = cache.get(cache_key)
    if cached:
        return cached

    base_payload = {
        "origin": {"address": origin.strip()},
        "destination": {"address": destination.strip()},
        "travelMode": "DRIVE",
        "routingPreference": "TRAFFIC_UNAWARE",
        "computeAlternativeRoutes": True,
        "units": "IMPERIAL",
        "languageCode": "en-US",
    }

    raw_routes = _call_compute_routes(base_payload, api_key)
    if not raw_routes:
        raise RoutingServiceError(
            f"No drivable highway route found between '{origin}' and '{destination}'."
        )

    distinct: List[Dict[str, Any]] = []
    for idx, r in enumerate(raw_routes):
        norm = _normalize_raw_route(r, idx)
        if norm and _are_routes_distinct(norm, distinct):
            distinct.append(norm)
            if len(distinct) == 3:
                break

    # Guarantee 3 route options if primary call returned < 3
    if len(distinct) < 3 and distinct:
        s_coord = (
            distinct[0]["origin_coords"]["lat"],
            distinct[0]["origin_coords"]["lng"],
        )
        e_coord = (
            distinct[0]["destination_coords"]["lat"],
            distinct[0]["destination_coords"]["lng"],
        )
        variants = _build_corridor_offset_waypoints(s_coord, e_coord)

        def fetch_variant(item: Tuple[str, Dict[str, Any]]) -> Tuple[str, List[Dict[str, Any]]]:
            label_hint, extra = item
            v_payload = {
                "origin": {"address": origin.strip()},
                "destination": {"address": destination.strip()},
                "travelMode": "DRIVE",
                "routingPreference": "TRAFFIC_UNAWARE",
                "computeAlternativeRoutes": False,
                "units": "IMPERIAL",
                "languageCode": "en-US",
                **extra,
            }
            try:
                return label_hint, _call_compute_routes(v_payload, api_key)
            except Exception:
                return label_hint, []

        with ThreadPoolExecutor(max_workers=3) as pool:
            results = list(pool.map(fetch_variant, variants))

        for label_hint, v_routes in results:
            for r in v_routes:
                norm = _normalize_raw_route(r, len(distinct))
                if not norm:
                    continue
                if norm["description"] in [d["description"] for d in distinct]:
                    norm["description"] = f"{norm['description']} ({label_hint})"
                if _are_routes_distinct(norm, distinct):
                    distinct.append(norm)
                    break
            if len(distinct) >= 3:
                break

    final_routes = distinct[:3]
    for idx, rt in enumerate(final_routes):
        rt["route_id"] = f"route-{idx + 1}"
        rt["option_label"] = f"Route {chr(65 + idx)}"
        rt.pop("midpoint", None)

    cache.set(cache_key, final_routes, timeout=3600)
    return final_routes


def autocomplete_places(query: str) -> List[Dict[str, str]]:
    """Return address/city autocomplete suggestions using Google Places API (New)."""
    q = (query or "").strip()
    if len(q) < 2:
        return []

    api_key = settings.GOOGLE_MAPS_API_KEY
    if not api_key:
        return []

    cache_key = "places_ac:" + hashlib.md5(q.lower().encode("utf-8")).hexdigest()
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    headers = {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": api_key,
    }
    payload = {
        "input": q,
        "languageCode": "en",
    }
    try:
        resp = requests.post(
            PLACES_AUTOCOMPLETE_URL, json=payload, headers=headers, timeout=6
        )
        if resp.status_code >= 400:
            return []
        suggestions = resp.json().get("suggestions", [])
        results: List[Dict[str, str]] = []
        for item in suggestions[:6]:
            pred = item.get("placePrediction") or {}
            full_text = (pred.get("text") or {}).get("text", "")
            struct = pred.get("structuredFormat") or {}
            main_text = (struct.get("mainText") or {}).get("text", full_text)
            secondary_text = (struct.get("secondaryText") or {}).get("text", "")
            if full_text:
                results.append(
                    {
                        "place_id": pred.get("placeId", full_text),
                        "description": full_text,
                        "main_text": main_text,
                        "secondary_text": secondary_text,
                    }
                )
        cache.set(cache_key, results, timeout=3600)
        return results
    except Exception:
        return []
