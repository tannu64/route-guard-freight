from datetime import datetime, timedelta, timezone
import time
from typing import Any, Dict, List

from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .serializers import RouteAnalysisRequestSerializer
from .services.checkpoints import (
    build_corridor_weather_anchors,
    sample_route_checkpoints,
)
from .services.google_routes import (
    RoutingServiceError,
    autocomplete_places,
    fetch_three_truck_routes,
)
from .services.risk_engine import (
    evaluate_checkpoint_risk,
    rank_and_recommend_routes,
    summarize_route_risk,
)
from .services.weather import (
    WeatherServiceError,
    apply_simulation_overlay,
    build_corridor_heatmap_frames,
    fetch_corridor_weather_field,
    interpolate_weather_at,
)


def _build_risk_colored_segments(
    geojson_coords: List[List[float]],
    checkpoints: List[Dict[str, Any]],
    total_miles: float,
) -> List[Dict[str, Any]]:
    """
    Partition downsampled highway `[lng, lat]` polyline into contiguous Voronoi
    segments matching each checkpoint's risk classification for crisp map rendering.
    """
    m = len(geojson_coords)
    n = len(checkpoints)
    if m < 2 or n == 0 or total_miles <= 0:
        return []

    segments: List[Dict[str, Any]] = []
    cum_mi = 0.0
    for cp in checkpoints:
        left_mi = cum_mi
        right_mi = min(total_miles, cum_mi + float(cp["segment_miles"]))
        cum_mi = right_mi

        i0 = min(m - 2, max(0, int(round((left_mi / total_miles) * (m - 1)))))
        i1 = min(m - 1, max(i0 + 1, int(round((right_mi / total_miles) * (m - 1)))))
        seg_coords = geojson_coords[i0 : i1 + 1]
        if len(seg_coords) >= 2:
            segments.append(
                {
                    "checkpoint_index": cp["index"],
                    "risk_level": cp["risk_level"],
                    "risk_score": cp["risk_score"],
                    "coordinates": seg_coords,
                }
            )
    return segments


@api_view(["GET"])
def health_check(request):
    return Response(
        {
            "status": "ok",
            "service": "Spotter Weather-Aware Truck Routing API",
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
    )


@api_view(["GET"])
def places_autocomplete_view(request):
    q = request.query_params.get("q", "")
    suggestions = autocomplete_places(q)
    return Response({"suggestions": suggestions})


@api_view(["POST"])
def analyze_routes_view(request):
    t_start = time.perf_counter()
    serializer = RouteAnalysisRequestSerializer(data=request.data)
    if not serializer.is_valid():
        first_err = next(iter(serializer.errors.values()))
        msg = first_err[0] if isinstance(first_err, list) and first_err else str(serializer.errors)
        return Response({"error": str(msg), "details": serializer.errors}, status=status.HTTP_400_BAD_REQUEST)

    params = serializer.validated_data
    origin: str = params["origin"]
    destination: str = params["destination"]
    departure_dt: datetime = params["departure_time"]
    load_weight: float = float(params["load_weight"])
    interval_miles: int = int(params["sample_interval_miles"])
    sim_preset: str = params.get("simulation_preset", "live")

    try:
        raw_routes = fetch_three_truck_routes(origin, destination)
    except RoutingServiceError as exc:
        return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
    except Exception as exc:
        return Response(
            {"error": f"Routing service unavailable: {exc}"},
            status=status.HTTP_502_BAD_GATEWAY,
        )

    decoded_list = [r["decoded_coords"] for r in raw_routes]
    weather_anchors, ribbon_points = build_corridor_weather_anchors(decoded_list)
    max_dur_hours = max((r["duration_seconds"] / 3600.0 for r in raw_routes), default=12.0)

    try:
        anchor_nodes, wx_provider = fetch_corridor_weather_field(
            weather_anchors, departure_dt=departure_dt, max_duration_hours=max_dur_hours
        )
    except WeatherServiceError as exc:
        return Response({"error": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)

    # Corridor geographic center for optional storm simulation drift
    all_lats = [a[0] for a in weather_anchors] or [39.8]
    all_lngs = [a[1] for a in weather_anchors] or [-98.5]
    corridor_center = (
        0.5 * (min(all_lats) + max(all_lats)),
        0.5 * (min(all_lngs) + max(all_lngs)),
    )

    evaluated_routes: List[Dict[str, Any]] = []
    for rt in raw_routes:
        total_miles = float(rt["distance_miles"])
        dur_sec = float(rt["duration_seconds"])
        checkpoints = sample_route_checkpoints(
            coords=rt["decoded_coords"],
            official_miles=total_miles,
            duration_seconds=dur_sec,
            departure_dt=departure_dt,
            interval_miles=interval_miles,
        )

        for cp in checkpoints:
            eta_epoch = (
                departure_dt.astimezone(timezone.utc).timestamp()
                + float(cp["hours_from_departure"]) * 3600.0
            )
            wx = interpolate_weather_at(cp["lat"], cp["lng"], eta_epoch, anchor_nodes)
            if sim_preset and sim_preset != "live":
                wx = apply_simulation_overlay(
                    wx,
                    cp["lat"],
                    cp["lng"],
                    float(cp["hours_from_departure"]),
                    corridor_center[0],
                    corridor_center[1],
                    sim_preset,
                )

            wind_mph = round(float(wx["wind_mph"]), 1)
            gust_mph = round(float(wx["gust_mph"]), 1)
            rain_in = round(float(wx["rain_in_hr"]), 2)
            snow_in = round(float(wx["snow_in_hr"]), 2)
            temp_f = round(float(wx["temp_f"]), 1)
            vis_mi = round(float(wx["visibility_mi"]), 1)

            risk = evaluate_checkpoint_risk(
                wind_mph=wind_mph,
                rain_in_hr=rain_in,
                snow_in_hr=snow_in,
                load_weight_lbs=load_weight,
            )

            cp.update(
                {
                    "temp_f": temp_f,
                    "wind_mph": wind_mph,
                    "wind_gust_mph": gust_mph,
                    "rain_in_hr": rain_in,
                    "snow_in_hr": snow_in,
                    "visibility_mi": vis_mi,
                    "condition": wx["condition"],
                    **risk,
                }
            )

        summary = summarize_route_risk(
            checkpoints=checkpoints,
            total_miles=total_miles,
            duration_seconds=dur_sec,
        )
        eta_arrival = (departure_dt + timedelta(seconds=dur_sec)).isoformat()
        risk_segments = _build_risk_colored_segments(
            rt["geojson_coords"], checkpoints, total_miles
        )

        evaluated_routes.append(
            {
                "route_id": rt["route_id"],
                "option_label": rt["option_label"],
                "description": rt["description"],
                "origin_coords": rt["origin_coords"],
                "destination_coords": rt["destination_coords"],
                "departure_time": departure_dt.isoformat(),
                "estimated_arrival": eta_arrival,
                "duration_seconds": round(dur_sec),
                "distance_miles": round(total_miles, 1),
                "geometry": {
                    "type": "LineString",
                    "coordinates": rt["geojson_coords"],
                },
                "risk_segments": risk_segments,
                "checkpoints": checkpoints,
                "summary": summary,
            }
        )

    ranked_routes = rank_and_recommend_routes(evaluated_routes)

    heatmap_data = build_corridor_heatmap_frames(
        ribbon_points=ribbon_points,
        anchor_nodes=anchor_nodes,
        departure_dt=departure_dt,
        load_weight_lbs=load_weight,
        corridor_center=corridor_center,
        simulation_preset=sim_preset,
    )

    elapsed_ms = round((time.perf_counter() - t_start) * 1000.0, 1)

    # Bounding box across all routes for automatic map camera framing
    all_route_lngs = [pt[0] for r in raw_routes for pt in r["geojson_coords"]]
    all_route_lats = [pt[1] for r in raw_routes for pt in r["geojson_coords"]]
    bounds = [
        [round(min(all_route_lngs), 4), round(min(all_route_lats), 4)],
        [round(max(all_route_lngs), 4), round(max(all_route_lats), 4)],
    ]

    return Response(
        {
            "meta": {
                "origin": origin,
                "destination": destination,
                "departure_time": departure_dt.isoformat(),
                "load_weight_lbs": round(load_weight),
                "sample_interval_miles": interval_miles,
                "weather_provider": wx_provider,
                "simulation_preset": sim_preset,
                "is_simulated": sim_preset != "live",
                "compute_ms": elapsed_ms,
                "bounds": bounds,
            },
            "recommended_route_id": ranked_routes[0]["route_id"] if ranked_routes else None,
            "routes": ranked_routes,
            "corridor_heatmap": heatmap_data,
        }
    )
