"""
Polyline decoding, geodesic distance & checkpoint interpolation (10 / 25 / 50 mi),
Voronoi segment mileage attribution, and trip corridor heatmap ribbon generation.
"""

import math
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Tuple

EARTH_RADIUS_MILES = 3958.7613


def decode_polyline(encoded: str) -> List[Tuple[float, float]]:
    """Decode a Google Encoded Polyline string into a list of (lat, lng) tuples."""
    if not encoded:
        return []
    coords: List[Tuple[float, float]] = []
    index = 0
    length = len(encoded)
    lat = 0
    lng = 0

    while index < length:
        shift = 0
        result = 0
        while True:
            b = ord(encoded[index]) - 63
            index += 1
            result |= (b & 0x1F) << shift
            shift += 5
            if b < 0x20:
                break
        dlat = ~(result >> 1) if (result & 1) else (result >> 1)
        lat += dlat

        shift = 0
        result = 0
        while True:
            b = ord(encoded[index]) - 63
            index += 1
            result |= (b & 0x1F) << shift
            shift += 5
            if b < 0x20:
                break
        dlng = ~(result >> 1) if (result & 1) else (result >> 1)
        lng += dlng

        coords.append((lat / 1e5, lng / 1e5))

    return coords


def haversine_miles(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance between two WGS84 coordinates in statute miles."""
    rlat1 = math.radians(lat1)
    rlat2 = math.radians(lat2)
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = (
        math.sin(dlat / 2.0) ** 2
        + math.cos(rlat1) * math.cos(rlat2) * math.sin(dlon / 2.0) ** 2
    )
    return 2.0 * EARTH_RADIUS_MILES * math.asin(min(1.0, math.sqrt(a)))


def downsample_coords(
    coords: List[Tuple[float, float]], max_points: int = 320
) -> List[List[float]]:
    """
    Downsample dense polyline to [lng, lat] GeoJSON coordinates while preserving
    exact start/end vertices and smooth road curvature.
    """
    n = len(coords)
    if n == 0:
        return []
    if n <= max_points:
        return [[round(lng, 5), round(lat, 5)] for lat, lng in coords]

    step = (n - 1) / float(max_points - 1)
    sampled: List[List[float]] = []
    for i in range(max_points - 1):
        lat, lng = coords[int(round(i * step))]
        sampled.append([round(lng, 5), round(lat, 5)])
    end_lat, end_lng = coords[-1]
    sampled.append([round(end_lng, 5), round(end_lat, 5)])
    return sampled


def sample_route_checkpoints(
    coords: List[Tuple[float, float]],
    official_miles: float,
    duration_seconds: float,
    departure_dt: datetime,
    interval_miles: int = 25,
) -> List[Dict[str, Any]]:
    """
    Sample checkpoints every `interval_miles` (10 / 25 / 50) along `coords`,
    scaling cumulative geodesic arc length to match `official_miles` and computing:
      - interpolated (lat, lng)
      - truck estimated arrival time (ETA) at each checkpoint
      - exact Voronoi `segment_miles` summing to `official_miles`
    """
    if not coords:
        return []

    if departure_dt.tzinfo is None:
        departure_dt = departure_dt.replace(tzinfo=timezone.utc)

    raw_cum: List[float] = [0.0]
    for i in range(1, len(coords)):
        d = haversine_miles(
            coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]
        )
        raw_cum.append(raw_cum[-1] + d)

    raw_total = raw_cum[-1]
    total_miles = max(float(official_miles), raw_total if official_miles <= 0 else 0.1)
    scale = (total_miles / raw_total) if raw_total > 1e-6 else 1.0
    scaled_cum = [c * scale for c in raw_cum]

    step = max(5, int(interval_miles))
    target_miles: List[float] = [0.0]
    m = float(step)
    while m < total_miles:
        if total_miles - m >= max(2.0, step * 0.15):
            target_miles.append(m)
        m += step
    if total_miles > 0.2:
        target_miles.append(total_miles)

    checkpoints: List[Dict[str, Any]] = []
    seg_idx = 0
    num_verts = len(coords)
    n_targets = len(target_miles)

    for idx, dist_mi in enumerate(target_miles):
        while seg_idx < num_verts - 2 and scaled_cum[seg_idx + 1] < dist_mi:
            seg_idx += 1

        if num_verts == 1 or scaled_cum[-1] <= 1e-6:
            lat, lng = coords[0]
        else:
            d0 = scaled_cum[seg_idx]
            d1 = scaled_cum[min(seg_idx + 1, num_verts - 1)]
            span = d1 - d0
            t = 0.0 if span <= 1e-9 else max(0.0, min(1.0, (dist_mi - d0) / span))
            lat0, lng0 = coords[seg_idx]
            lat1, lng1 = coords[min(seg_idx + 1, num_verts - 1)]
            lat = lat0 + t * (lat1 - lat0)
            lng = lng0 + t * (lng1 - lng0)

        frac = 0.0 if total_miles <= 1e-6 else min(1.0, dist_mi / total_miles)
        elapsed_sec = duration_seconds * frac
        eta_dt = departure_dt + timedelta(seconds=elapsed_sec)

        left_mi = 0.0 if idx == 0 else 0.5 * (target_miles[idx - 1] + dist_mi)
        right_mi = (
            total_miles
            if idx == n_targets - 1
            else 0.5 * (dist_mi + target_miles[idx + 1])
        )
        segment_miles = max(0.0, right_mi - left_mi)

        if idx == 0:
            label = "Origin"
        elif idx == n_targets - 1:
            label = "Destination"
        else:
            label = f"Mile {int(round(dist_mi))}"

        checkpoints.append(
            {
                "index": idx,
                "label": label,
                "mile": round(dist_mi, 1),
                "segment_miles": round(segment_miles, 3),
                "lat": round(lat, 5),
                "lng": round(lng, 5),
                "eta": eta_dt.isoformat(),
                "hours_from_departure": round(elapsed_sec / 3600.0, 2),
            }
        )

    return checkpoints


def build_corridor_weather_anchors(
    routes_decoded: List[List[Tuple[float, float]]],
    max_anchors: int = 36,
) -> Tuple[List[Tuple[float, float]], List[Dict[str, float]]]:
    """
    Build two sets of spatial points along the trip corridor:
      1. `weather_anchors`: Deduplicated weather query coordinates (~30-52 points)
         covering all 3 route spines + lateral corridor flanks for 1-call batch forecast.
      2. `heatmap_corridor_samples`: Denser corridor ribbon points (~180-240 points)
         along the routes and flanking +/-18 mile buffer so the 0-48h Weather Heatmap
         renders as a smooth, continuous corridor band.
    """
    anchor_candidates: List[Tuple[float, float]] = []
    ribbon_points: List[Dict[str, float]] = []

    for r_idx, coords in enumerate(routes_decoded):
        if not coords:
            continue
        n = len(coords)
        # Spine samples for dense heatmap ribbon (~45 per route)
        ribbon_count = min(n, 46)
        step_r = max(1, (n - 1) / float(max(1, ribbon_count - 1)))
        for k in range(ribbon_count):
            i = min(n - 1, int(round(k * step_r)))
            lat, lng = coords[i]
            ribbon_points.append({"lat": round(lat, 4), "lng": round(lng, 4), "weight_Decay": 1.0})

            # Compute perpendicular normal vector for corridor width (~0.24 deg ~ 16 mi)
            i_prev = max(0, i - 1)
            i_next = min(n - 1, i + 1)
            dlat = coords[i_next][0] - coords[i_prev][0]
            dlng = coords[i_next][1] - coords[i_prev][1]
            norm = math.hypot(dlat, dlng)
            if norm > 1e-6 and k % 2 == 0:
                clat = max(0.3, math.cos(math.radians(lat)))
                nx = -dlng / norm
                ny = (dlat / norm) / clat
                for offset_deg, decay in ((0.24, 0.72), (-0.24, 0.72)):
                    ribbon_points.append(
                        {
                            "lat": round(lat + nx * offset_deg, 4),
                            "lng": round(lng + ny * offset_deg, 4),
                            "weight_Decay": decay,
                        }
                    )

        # Coarser anchor candidates for weather API batching (~18 per route)
        anchor_count = min(n, 18)
        step_a = max(1, (n - 1) / float(max(1, anchor_count - 1)))
        for k in range(anchor_count):
            i = min(n - 1, int(round(k * step_a)))
            anchor_candidates.append(coords[i])

    # Deduplicate weather anchors using greedy spatial minimum separation
    deduped_anchors: List[Tuple[float, float]] = []
    min_sep_miles = 22.0
    for cand in anchor_candidates:
        if all(
            haversine_miles(cand[0], cand[1], ex[0], ex[1]) >= min_sep_miles
            for ex in deduped_anchors
        ):
            deduped_anchors.append((round(cand[0], 4), round(cand[1], 4)))

    if len(deduped_anchors) > max_anchors:
        stride = (len(deduped_anchors) - 1) / float(max_anchors - 1)
        deduped_anchors = [
            deduped_anchors[int(round(i * stride))] for i in range(max_anchors)
        ]

    # Deduplicate dense ribbon points on ~0.13 deg grid to avoid over-stacking where routes overlap
    seen_cells = set()
    clean_ribbon: List[Dict[str, float]] = []
    for pt in ribbon_points:
        cell = (round(pt["lat"] / 0.13), round(pt["lng"] / 0.13))
        if cell not in seen_cells:
            seen_cells.add(cell)
            clean_ribbon.append(
                {
                    "lat": pt["lat"],
                    "lng": pt["lng"],
                    "corridor_factor": pt["weight_Decay"],
                }
            )

    return deduped_anchors, clean_ribbon
