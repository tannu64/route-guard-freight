"""
Spatio-Temporal Corridor Weather Forecast Engine.

Architecture:
  - Queries multi-coordinate hourly forecasts (Wind mph, Wind Gusts mph, Rain in/hr,
    Snow in/hr, Temp F, Visibility mi, Weather Condition) across all deduplicated
    corridor anchor nodes in a single batched Open-Meteo NOAA HRRR/GFS HTTP request,
    with automatic concurrent fallback to Google Maps Platform Weather API v1.
  - Interpolates exact checkpoint weather at each checkpoint's Truck Estimated Arrival
    Time (ETA) using Inverse-Distance Weighting (IDW) in space and linear interpolation
    in time.
  - Builds a compact 0-48 hour corridor forecast matrix (49 hourly frames) for smooth
    60 FPS GPU weather heatmap scrubbing on the frontend with zero slider network latency.
"""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import hashlib
import math
from typing import Any, Dict, List, Optional, Tuple

import requests
from django.conf import settings
from django.core.cache import cache

from .checkpoints import haversine_miles
from .risk_engine import evaluate_checkpoint_risk

OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"
GOOGLE_WEATHER_URL = "https://weather.googleapis.com/v1/forecast/hours:lookup"

WMO_DESCRIPTIONS: Dict[int, str] = {
    0: "Clear Sky",
    1: "Mainly Clear",
    2: "Partly Cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Freezing Fog",
    51: "Light Drizzle",
    53: "Moderate Drizzle",
    55: "Dense Drizzle",
    56: "Freezing Drizzle",
    57: "Heavy Freezing Drizzle",
    61: "Light Rain",
    63: "Moderate Rain",
    65: "Heavy Rain",
    66: "Freezing Rain",
    67: "Heavy Freezing Rain",
    71: "Light Snow",
    73: "Moderate Snow",
    75: "Heavy Snow",
    77: "Snow Grains",
    80: "Rain Showers",
    81: "Moderate Showers",
    82: "Violent Showers",
    85: "Snow Showers",
    86: "Heavy Snow Showers",
    95: "Thunderstorm",
    96: "Thunderstorm & Hail",
    99: "Severe Thunderstorm",
}


class WeatherServiceError(Exception):
    """Raised when weather forecast providers are unavailable."""


def _parse_utc_hour(iso_str: str) -> datetime:
    s = iso_str.strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    dt = datetime.fromisoformat(s)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _fetch_open_meteo_anchors(
    anchors: List[Tuple[float, float]], forecast_days: int
) -> List[Dict[str, Any]]:
    """
    Fetch hourly forecast series for up to ~55 coordinates in a single HTTP request.
    """
    lats = ",".join(f"{lat:.4f}" for lat, _ in anchors)
    lngs = ",".join(f"{lng:.4f}" for _, lng in anchors)
    params = {
        "latitude": lats,
        "longitude": lngs,
        "hourly": ",".join(
            [
                "temperature_2m",
                "precipitation",
                "rain",
                "snowfall",
                "wind_speed_10m",
                "wind_gusts_10m",
                "visibility",
                "weather_code",
            ]
        ),
        "temperature_unit": "fahrenheit",
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch",
        "timezone": "UTC",
        "forecast_days": min(16, max(4, forecast_days)),
    }

    resp = requests.get(OPEN_METEO_URL, params=params, timeout=14)
    if resp.status_code >= 400:
        raise WeatherServiceError(f"Open-Meteo HTTP {resp.status_code}")

    payload = resp.json()
    items = payload if isinstance(payload, list) else [payload]
    if len(items) != len(anchors):
        raise WeatherServiceError("Open-Meteo anchor count mismatch")

    parsed_nodes: List[Dict[str, Any]] = []
    for (lat, lng), item in zip(anchors, items):
        hourly = item.get("hourly") or {}
        times = hourly.get("time") or []
        if not times:
            raise WeatherServiceError("Empty hourly forecast series")

        t0 = _parse_utc_hour(times[0]).timestamp()
        temps = hourly.get("temperature_2m") or []
        rains = hourly.get("rain") or []
        precip = hourly.get("precipitation") or []
        snows = hourly.get("snowfall") or []
        winds = hourly.get("wind_speed_10m") or []
        gusts = hourly.get("wind_gusts_10m") or []
        vis_ft = hourly.get("visibility") or []
        codes = hourly.get("weather_code") or []

        n = len(times)
        series: List[Dict[str, Any]] = []
        for i in range(n):
            snow_val = float(snows[i] or 0.0) if i < len(snows) else 0.0
            rain_raw = float(rains[i] or 0.0) if i < len(rains) else 0.0
            precip_raw = float(precip[i] or 0.0) if i < len(precip) else 0.0
            # Include convective shower liquid precip when not snow
            rain_val = max(rain_raw, precip_raw if snow_val < 0.05 else 0.0)
            w_code = int(codes[i] or 0) if i < len(codes) else 0
            v_miles = (
                round(float(vis_ft[i]) / 5280.0, 1)
                if i < len(vis_ft) and vis_ft[i] is not None
                else 10.0
            )
            series.append(
                {
                    "temp_f": float(temps[i] if i < len(temps) and temps[i] is not None else 55.0),
                    "wind_mph": max(0.0, float(winds[i] or 0.0) if i < len(winds) else 0.0),
                    "gust_mph": max(0.0, float(gusts[i] or 0.0) if i < len(gusts) else 0.0),
                    "rain_in_hr": max(0.0, rain_val),
                    "snow_in_hr": max(0.0, snow_val),
                    "visibility_mi": min(10.0, max(0.1, v_miles)),
                    "condition": WMO_DESCRIPTIONS.get(w_code, "Cloudy"),
                }
            )

        parsed_nodes.append(
            {
                "lat": lat,
                "lng": lng,
                "start_epoch": t0,
                "series": series,
            }
        )

    return parsed_nodes


def _fetch_google_weather_anchors(
    anchors: List[Tuple[float, float]], total_hours_needed: int
) -> List[Dict[str, Any]]:
    """
    Concurrent fallback provider using Google Maps Platform Weather API v1 (`hours:lookup`).
    """
    api_key = settings.GOOGLE_MAPS_API_KEY
    if not api_key:
        raise WeatherServiceError("No GOOGLE_MAPS_API_KEY for fallback weather.")

    # Subsample up to 20 anchors so fallback completes quickly within rate limits
    if len(anchors) > 20:
        stride = (len(anchors) - 1) / 19.0
        query_anchors = [anchors[int(round(i * stride))] for i in range(20)]
    else:
        query_anchors = anchors

    hours_req = min(120, max(49, total_hours_needed))

    def fetch_one(coord: Tuple[float, float]) -> Optional[Dict[str, Any]]:
        lat, lng = coord
        all_hours: List[Dict[str, Any]] = []
        page_token: Optional[str] = None

        while len(all_hours) < hours_req:
            params: Dict[str, Any] = {
                "key": api_key,
                "location.latitude": lat,
                "location.longitude": lng,
                "hours": hours_req,
                "pageSize": 24,
                "unitsSystem": "IMPERIAL",
            }
            if page_token:
                params["pageToken"] = page_token
            r = requests.get(GOOGLE_WEATHER_URL, params=params, timeout=10)
            if r.status_code >= 400:
                break
            body = r.json()
            all_hours.extend(body.get("forecastHours", []))
            page_token = body.get("nextPageToken")
            if not page_token:
                break

        if not all_hours:
            return None

        t0 = _parse_utc_hour(all_hours[0]["interval"]["startTime"]).timestamp()
        series: List[Dict[str, Any]] = []
        for h in all_hours:
            precip_obj = h.get("precipitation") or {}
            prob_type = (precip_obj.get("probability") or {}).get("type", "RAIN")
            qpf = float((precip_obj.get("qpf") or {}).get("quantity", 0.0) or 0.0)
            snow_qpf = float((precip_obj.get("snowQpf") or {}).get("quantity", 0.0) or 0.0)
            rain_val = 0.0 if prob_type == "SNOW" and snow_qpf > 0 else qpf
            wind_obj = h.get("wind") or {}
            series.append(
                {
                    "temp_f": float((h.get("temperature") or {}).get("degrees", 55.0)),
                    "wind_mph": float((wind_obj.get("speed") or {}).get("value", 0.0)),
                    "gust_mph": float((wind_obj.get("gust") or {}).get("value", 0.0)),
                    "rain_in_hr": max(0.0, rain_val),
                    "snow_in_hr": max(0.0, snow_qpf),
                    "visibility_mi": float((h.get("visibility") or {}).get("distance", 10.0)),
                    "condition": ((h.get("weatherCondition") or {}).get("description") or {}).get(
                        "text", "Clear"
                    ),
                }
            )
        return {"lat": lat, "lng": lng, "start_epoch": t0, "series": series}

    with ThreadPoolExecutor(max_workers=10) as pool:
        results = [n for n in pool.map(fetch_one, query_anchors) if n is not None]

    if not results:
        raise WeatherServiceError("Both Open-Meteo and Google Weather API failed.")
    return results


def fetch_corridor_weather_field(
    anchors: List[Tuple[float, float]],
    departure_dt: datetime,
    max_duration_hours: float,
) -> Tuple[List[Dict[str, Any]], str]:
    """
    Fetch and cache the spatio-temporal weather field for all corridor anchors.
    Returns `(anchor_nodes, provider_name)`.
    """
    now_utc = datetime.now(timezone.utc)
    hours_ahead_departure = max(
        0.0, (departure_dt.astimezone(timezone.utc) - now_utc).total_seconds() / 3600.0
    )
    total_hours_needed = int(math.ceil(hours_ahead_departure + max(50.0, max_duration_hours + 4.0)))
    forecast_days = max(4, int(math.ceil(total_hours_needed / 24.0)) + 1)

    sig_raw = "|".join(f"{a[0]:.2f},{a[1]:.2f}" for a in anchors) + f"|d={forecast_days}"
    cache_key = "wx_field:" + hashlib.md5(sig_raw.encode("utf-8")).hexdigest()
    cached = cache.get(cache_key)
    if cached:
        return cached

    try:
        nodes = _fetch_open_meteo_anchors(anchors, forecast_days=forecast_days)
        provider = "NOAA HRRR/GFS (Open-Meteo)"
    except Exception:
        nodes = _fetch_google_weather_anchors(anchors, total_hours_needed=total_hours_needed)
        provider = "Google Maps Weather API"

    result = (nodes, provider)
    cache.set(cache_key, result, timeout=1800)
    return result


def _sample_node_at_epoch(node: Dict[str, Any], target_epoch: float) -> Dict[str, Any]:
    """Linearly interpolate a single anchor's hourly series at `target_epoch`."""
    series = node["series"]
    n = len(series)
    pos = (target_epoch - node["start_epoch"]) / 3600.0
    if pos <= 0.0:
        return series[0]
    if pos >= n - 1:
        return series[-1]

    i0 = int(math.floor(pos))
    i1 = min(n - 1, i0 + 1)
    frac = pos - i0
    s0 = series[i0]
    s1 = series[i1]

    return {
        "temp_f": s0["temp_f"] + frac * (s1["temp_f"] - s0["temp_f"]),
        "wind_mph": s0["wind_mph"] + frac * (s1["wind_mph"] - s0["wind_mph"]),
        "gust_mph": s0["gust_mph"] + frac * (s1["gust_mph"] - s0["gust_mph"]),
        "rain_in_hr": s0["rain_in_hr"] + frac * (s1["rain_in_hr"] - s0["rain_in_hr"]),
        "snow_in_hr": s0["snow_in_hr"] + frac * (s1["snow_in_hr"] - s0["snow_in_hr"]),
        "visibility_mi": s0["visibility_mi"] + frac * (s1["visibility_mi"] - s0["visibility_mi"]),
        "condition": s0["condition"] if frac < 0.5 else s1["condition"],
    }


def interpolate_weather_at(
    lat: float,
    lng: float,
    target_epoch: float,
    anchor_nodes: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """
    Inverse-Distance Weighted (IDW, k=3 nearest anchors) + temporal linear interpolation.
    """
    dists: List[Tuple[float, Dict[str, Any]]] = []
    for node in anchor_nodes:
        d = haversine_miles(lat, lng, node["lat"], node["lng"])
        dists.append((d, node))
    dists.sort(key=lambda x: x[0])
    nearest = dists[:3]

    if nearest[0][0] < 1.0:
        return _sample_node_at_epoch(nearest[0][1], target_epoch)

    w_sum = 0.0
    acc = {
        "temp_f": 0.0,
        "wind_mph": 0.0,
        "gust_mph": 0.0,
        "rain_in_hr": 0.0,
        "snow_in_hr": 0.0,
        "visibility_mi": 0.0,
    }
    primary_cond = _sample_node_at_epoch(nearest[0][1], target_epoch)["condition"]

    for dist_mi, node in nearest:
        w = 1.0 / ((dist_mi + 4.0) ** 2)
        sample = _sample_node_at_epoch(node, target_epoch)
        w_sum += w
        for k in acc:
            acc[k] += w * sample[k]

    for k in acc:
        acc[k] /= w_sum
    acc["condition"] = primary_cond
    return acc


def apply_simulation_overlay(
    wx: Dict[str, Any],
    lat: float,
    lng: float,
    hours_offset: float,
    center_lat: float,
    center_lng: float,
    preset: str,
) -> Dict[str, Any]:
    """
    Optional deterministic stress-test weather system overlay (OFF by default; live
    meteorological data is always used when `preset == 'live'`).
    Allows evaluators to verify Severe & No-Travel Load Rules even on calm-weather days.
    """
    if not preset or preset == "live":
        return wx

    out = dict(wx)
    # Moving storm core drifts eastward across the corridor over 0-48 hours
    drift_lng = center_lng - 1.6 + (hours_offset / 48.0) * 3.2
    drift_lat = center_lat + 0.55

    dist_storm = haversine_miles(lat, lng, drift_lat, drift_lng)

    if preset == "high_wind_jet":
        # Calibrated jet streak: northern corridor ~46-52 mph (triggers >30k lb No Travel),
        # central corridor ~36-42 mph (triggers >40k lb Severe), southern detour ~20-28 mph
        lat_delta = lat - (center_lat - 0.55)
        north_factor = max(0.0, min(1.35, lat_delta / 1.45))
        envelope = math.exp(-((dist_storm / 230.0) ** 2))
        target_wind = 18.0 + (33.5 * north_factor) * envelope
        out["wind_mph"] = max(out["wind_mph"], round(target_wind, 1))
        out["gust_mph"] = max(out["gust_mph"], round(out["wind_mph"] * 1.24, 1))
        if out["wind_mph"] >= 45:
            out["condition"] = "Severe Crosswinds"
        elif out["wind_mph"] >= 35:
            out["condition"] = "Strong Crosswinds"

    elif preset == "winter_blizzard":
        envelope = math.exp(-((dist_storm / 165.0) ** 2))
        snow_rate = 2.85 * envelope
        wind_boost = 41.0 * envelope
        if snow_rate >= 0.25:
            out["snow_in_hr"] = round(out["snow_in_hr"] + snow_rate, 2)
            out["wind_mph"] = max(out["wind_mph"], round(14.0 + wind_boost, 1))
            out["gust_mph"] = max(out["gust_mph"], round(out["wind_mph"] * 1.3, 1))
            out["temp_f"] = min(out["temp_f"], round(28.0 - 10.0 * envelope, 1))
            out["visibility_mi"] = round(max(0.25, 8.0 * (1.0 - 0.9 * envelope)), 1)
            out["condition"] = "Heavy Snow Squall" if snow_rate > 1.5 else "Light Snow"

    elif preset == "severe_rain_squall":
        south_center_lat = center_lat - 0.5
        d_rain = haversine_miles(lat, lng, south_center_lat, drift_lng)
        envelope = math.exp(-((d_rain / 155.0) ** 2))
        rain_rate = 0.92 * envelope
        if rain_rate >= 0.06:
            out["rain_in_hr"] = round(out["rain_in_hr"] + rain_rate, 2)
            out["wind_mph"] = max(out["wind_mph"], round(15.0 + 28.0 * envelope, 1))
            out["gust_mph"] = max(out["gust_mph"], round(out["wind_mph"] * 1.25, 1))
            out["condition"] = "Torrential Rain" if rain_rate >= 0.5 else "Rain Showers"

    return out


def build_corridor_heatmap_frames(
    ribbon_points: List[Dict[str, float]],
    anchor_nodes: List[Dict[str, Any]],
    departure_dt: datetime,
    load_weight_lbs: float,
    corridor_center: Tuple[float, float],
    simulation_preset: str = "live",
) -> Dict[str, Any]:
    """
    Generate compact 0-48 hour corridor weather matrix across `ribbon_points`:
      - `points`: `[ [lng, lat, corridor_factor], ... ]`
      - `frames`: 49 arrays (hour 0..48), each entry `[risk_intensity, wind_mph, rain_in, snow_in]`
        enabling zero-latency 60 FPS GPU heatmap rendering & continuous slider interpolation.
      - `hourly_peaks`: summary telemetry per hour (0..48) for the slider dock.
    """
    dep_epoch = departure_dt.astimezone(timezone.utc).timestamp()
    c_lat, c_lng = corridor_center

    # Precompute k=3 IDW weights per ribbon point once (massive speedup: 49x fewer haversines)
    pre_weights: List[List[Tuple[float, Dict[str, Any]]]] = []
    compact_points: List[List[float]] = []

    for pt in ribbon_points:
        lat, lng, factor = pt["lat"], pt["lng"], pt["corridor_factor"]
        compact_points.append([round(lng, 4), round(lat, 4), round(factor, 2)])
        dists = sorted(
            ((haversine_miles(lat, lng, n["lat"], n["lng"]), n) for n in anchor_nodes),
            key=lambda x: x[0],
        )[:3]
        if dists[0][0] < 1.0:
            pre_weights.append([(1.0, dists[0][1])])
        else:
            raw_w = [(1.0 / ((d + 4.0) ** 2), n) for d, n in dists]
            s_w = sum(w for w, _ in raw_w)
            pre_weights.append([(w / s_w, n) for w, n in raw_w])

    frames: List[List[List[float]]] = []
    hourly_peaks: List[Dict[str, Any]] = []

    for hr in range(49):
        epoch = dep_epoch + hr * 3600.0
        frame_dt = departure_dt + timedelta(hours=hr)
        # Sample each anchor once for this hour
        node_samples = {id(n): _sample_node_at_epoch(n, epoch) for n in anchor_nodes}

        hour_cells: List[List[float]] = []
        max_wind = 0.0
        max_rain = 0.0
        max_snow = 0.0
        max_risk_score = 0

        for idx, weights in enumerate(pre_weights):
            wind = sum(w * node_samples[id(n)]["wind_mph"] for w, n in weights)
            rain = sum(w * node_samples[id(n)]["rain_in_hr"] for w, n in weights)
            snow = sum(w * node_samples[id(n)]["snow_in_hr"] for w, n in weights)
            temp = sum(w * node_samples[id(n)]["temp_f"] for w, n in weights)

            if simulation_preset and simulation_preset != "live":
                lng_p, lat_p, _ = compact_points[idx]
                sim = apply_simulation_overlay(
                    {
                        "wind_mph": wind,
                        "gust_mph": wind * 1.2,
                        "rain_in_hr": rain,
                        "snow_in_hr": snow,
                        "temp_f": temp,
                        "visibility_mi": 10.0,
                        "condition": "Clear",
                    },
                    lat_p,
                    lng_p,
                    float(hr),
                    c_lat,
                    c_lng,
                    simulation_preset,
                )
                wind = sim["wind_mph"]
                rain = sim["rain_in_hr"]
                snow = sim["snow_in_hr"]

            risk_eval = evaluate_checkpoint_risk(wind, rain, snow, load_weight_lbs)
            r_score = risk_eval["risk_score"]

            # Continuous normalized weather intensity [0.05 .. 1.0] so even light weather
            # shows subtle atmospheric texture while Severe/No-Travel glows intensely
            wind_norm = min(1.0, wind / 55.0)
            rain_norm = min(1.0, rain / 1.0)
            snow_norm = min(1.0, snow / 3.0)
            continuous_intensity = max(
                r_score / 4.0,
                0.75 * max(wind_norm, rain_norm, snow_norm),
                0.08 if (wind >= 12 or rain >= 0.02 or snow >= 0.05) else 0.03,
            )

            factor = compact_points[idx][2]
            hour_cells.append(
                [
                    round(min(1.0, continuous_intensity * factor), 3),
                    round(wind, 1),
                    round(rain, 2),
                    round(snow, 2),
                ]
            )

            max_wind = max(max_wind, wind)
            max_rain = max(max_rain, rain)
            max_snow = max(max_snow, snow)
            max_risk_score = max(max_risk_score, r_score)

        frames.append(hour_cells)
        hourly_peaks.append(
            {
                "hour": hr,
                "timestamp": frame_dt.isoformat(),
                "peak_wind_mph": round(max_wind, 1),
                "peak_rain_in_hr": round(max_rain, 2),
                "peak_snow_in_hr": round(max_snow, 2),
                "peak_risk_score": max_risk_score,
            }
        )

    return {
        "points": compact_points,
        "frames": frames,
        "hourly_peaks": hourly_peaks,
    }
