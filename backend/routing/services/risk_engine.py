"""
Deterministic Weather & Load Risk Engine + Route Recommendation Ranking.

Implements the exact Spotter Weather-Aware Truck Routing specification:
  Weather Thresholds:
    Wind (mph):  Low <25 | Moderate 25-34 | High 35-44 | Severe 45-54 | No Travel >=55
    Rain (in/h): Low <0.10 | Moderate 0.10-0.25 | High 0.25-0.50 | Severe 0.50-1.00 | No Travel >1.00
    Snow (in/h): Low <0.5 | Moderate 0.5-1.0 | High 1.0-2.0 | Severe 2.0-3.0 | No Travel >3.0

  Load Rules:
    - >=55 mph -> No Travel for any load
    - 45-54 mph + >30,000 lb -> No Travel
    - 35-44 mph + >40,000 lb -> Severe

  Route Recommendation Priority:
    0. Fewest No Travel miles (safety gate: avoid unpassable rollover/shutdown zones)
    1. Fewest Severe miles
    2. Fewest High miles
    3. Lowest average risk (distance-weighted across checkpoints)
    4. Shortest travel time
"""

from typing import Any, Dict, List, Optional, Tuple

RISK_LEVELS = ("Low", "Moderate", "High", "Severe", "No Travel")
RISK_SCORES: Dict[str, int] = {
    "Low": 0,
    "Moderate": 1,
    "High": 2,
    "Severe": 3,
    "No Travel": 4,
}


def classify_wind_risk(wind_mph: float, load_weight_lbs: float) -> Tuple[str, Optional[str]]:
    """
    Classify wind risk (in mph) incorporating commercial load weight escalation rules.
    Half-open intervals [25, 35), [35, 45), [45, 55), [55, inf) ensure zero float gaps.
    """
    w = max(0.0, float(wind_mph))
    weight = max(0.0, float(load_weight_lbs))

    if w >= 55.0:
        return "No Travel", ">=55 mph wind -> No Travel (all loads)"

    if w >= 45.0:
        if weight > 30000.0:
            return "No Travel", f"45-54 mph wind + {int(weight):,} lb (>30,000 lb) -> No Travel"
        return "Severe", None

    if w >= 35.0:
        if weight > 40000.0:
            return "Severe", f"35-44 mph wind + {int(weight):,} lb (>40,000 lb) -> Severe"
        return "High", None

    if w >= 25.0:
        return "Moderate", None

    return "Low", None


def classify_rain_risk(rain_in_hr: float) -> str:
    """
    Classify rainfall rate in inches/hour:
      Low: <0.10 | Moderate: 0.10-0.25 | High: 0.25-0.50 | Severe: 0.50-1.00 | No Travel: >1.00
    """
    r = max(0.0, float(rain_in_hr))
    if r > 1.00:
        return "No Travel"
    if r >= 0.50:
        return "Severe"
    if r >= 0.25:
        return "High"
    if r >= 0.10:
        return "Moderate"
    return "Low"


def classify_snow_risk(snow_in_hr: float) -> str:
    """
    Classify snowfall rate in inches/hour:
      Low: <0.5 | Moderate: 0.5-1.0 | High: 1.0-2.0 | Severe: 2.0-3.0 | No Travel: >3.0
    """
    s = max(0.0, float(snow_in_hr))
    if s > 3.0:
        return "No Travel"
    if s >= 2.0:
        return "Severe"
    if s >= 1.0:
        return "High"
    if s >= 0.5:
        return "Moderate"
    return "Low"


def evaluate_checkpoint_risk(
    wind_mph: float,
    rain_in_hr: float,
    snow_in_hr: float,
    load_weight_lbs: float,
) -> Dict[str, Any]:
    """
    Evaluate combined risk at a single checkpoint and explain triggered rules.
    """
    wind_level, load_rule = classify_wind_risk(wind_mph, load_weight_lbs)
    rain_level = classify_rain_risk(rain_in_hr)
    snow_level = classify_snow_risk(snow_in_hr)

    candidates = [
        ("Wind", wind_level, RISK_SCORES[wind_level]),
        ("Rain", rain_level, RISK_SCORES[rain_level]),
        ("Snow", snow_level, RISK_SCORES[snow_level]),
    ]
    max_score = max(c[2] for c in candidates)
    overall_level = RISK_LEVELS[max_score]

    drivers = [c[0] for c in candidates if c[2] == max_score and max_score > 0]
    primary_hazard = "/".join(drivers) if drivers else "Clear"

    reasons: List[str] = []
    if load_rule:
        reasons.append(load_rule)
    elif RISK_SCORES[wind_level] > 0:
        reasons.append(f"Wind {wind_mph:.1f} mph ({wind_level})")

    if RISK_SCORES[rain_level] > 0:
        reasons.append(f"Rain {rain_in_hr:.2f} in/hr ({rain_level})")
    if RISK_SCORES[snow_level] > 0:
        reasons.append(f"Snow {snow_in_hr:.2f} in/hr ({snow_level})")

    if not reasons:
        reasons.append("Nominal conditions across wind, rain, and snow")

    return {
        "risk_level": overall_level,
        "risk_score": max_score,
        "wind_risk": wind_level,
        "rain_risk": rain_level,
        "snow_risk": snow_level,
        "load_rule_triggered": load_rule,
        "primary_hazard": primary_hazard,
        "reasons": reasons,
    }


def summarize_route_risk(
    checkpoints: List[Dict[str, Any]],
    total_miles: float,
    duration_seconds: float,
) -> Dict[str, Any]:
    """
    Aggregate distance-weighted risk metrics across all sampled checkpoints on a route.
    Each checkpoint carries `segment_miles` whose sum equals `total_miles`.
    """
    miles_by_level: Dict[str, float] = {lvl: 0.0 for lvl in RISK_LEVELS}
    weighted_risk_sum = 0.0
    measured_miles = 0.0
    load_rules_hit = 0
    peak_wind = 0.0
    peak_rain = 0.0
    peak_snow = 0.0
    max_score = 0

    for cp in checkpoints:
        seg_mi = float(cp.get("segment_miles", 0.0))
        lvl = cp["risk_level"]
        score = int(cp["risk_score"])
        miles_by_level[lvl] = miles_by_level.get(lvl, 0.0) + seg_mi
        weighted_risk_sum += score * seg_mi
        measured_miles += seg_mi
        if cp.get("load_rule_triggered"):
            load_rules_hit += 1
        peak_wind = max(peak_wind, float(cp.get("wind_mph", 0.0)))
        peak_rain = max(peak_rain, float(cp.get("rain_in_hr", 0.0)))
        peak_snow = max(peak_snow, float(cp.get("snow_in_hr", 0.0)))
        max_score = max(max_score, score)

    denom = measured_miles if measured_miles > 0 else max(total_miles, 1.0)
    avg_risk = weighted_risk_sum / denom

    return {
        "total_miles": round(total_miles, 1),
        "duration_seconds": round(duration_seconds),
        "duration_minutes": round(duration_seconds / 60.0, 1),
        "low_miles": round(miles_by_level["Low"], 1),
        "moderate_miles": round(miles_by_level["Moderate"], 1),
        "high_miles": round(miles_by_level["High"], 1),
        "severe_miles": round(miles_by_level["Severe"], 1),
        "no_travel_miles": round(miles_by_level["No Travel"], 1),
        "average_risk": round(avg_risk, 3),
        "peak_risk_level": RISK_LEVELS[max_score],
        "peak_risk_score": max_score,
        "peak_wind_mph": round(peak_wind, 1),
        "peak_rain_in_hr": round(peak_rain, 2),
        "peak_snow_in_hr": round(peak_snow, 2),
        "load_rule_alerts": load_rules_hit,
        "has_no_travel": miles_by_level["No Travel"] > 0.01,
    }


def _format_duration_hm(seconds: float) -> str:
    mins = int(round(seconds / 60.0))
    h, m = divmod(mins, 60)
    return f"{h}h {m:02d}m" if h > 0 else f"{m}m"


def rank_and_recommend_routes(routes: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """
    Rank route options according to Spotter Recommendation Hierarchy:
      0. Fewest No Travel miles (safety gate)
      1. Fewest Severe miles
      2. Fewest High miles
      3. Lowest average risk
      4. Shortest travel time
    Annotates each route with `rank`, `is_recommended`, and `recommendation_reason`.
    """
    if not routes:
        return []

    def sort_key(rt: Dict[str, Any]) -> Tuple[float, float, float, float, float]:
        s = rt["summary"]
        return (
            round(s["no_travel_miles"], 2),
            round(s["severe_miles"], 2),
            round(s["high_miles"], 2),
            round(s["average_risk"], 4),
            round(s["duration_seconds"], 1),
        )

    ranked = sorted(routes, key=sort_key)
    best = ranked[0]
    best_s = best["summary"]

    for idx, rt in enumerate(ranked):
        rt["rank"] = idx + 1
        rt["is_recommended"] = idx == 0
        s = rt["summary"]

        if idx == 0:
            rt["recommendation_reason"] = _build_winner_reason(best, ranked[1:])
        else:
            rt["recommendation_reason"] = _build_runner_up_reason(rt, best_s)

    return ranked


def _build_winner_reason(winner: Dict[str, Any], others: List[Dict[str, Any]]) -> str:
    ws = winner["summary"]
    if ws["no_travel_miles"] > 0:
        return (
            f"Caution: All corridors encounter No Travel conditions. Selected for fewest "
            f"No Travel miles ({ws['no_travel_miles']} mi) and Severe miles ({ws['severe_miles']} mi). "
            f"Delay departure via forecast slider if possible."
        )

    if not others:
        return "Only available route corridor."

    runner = others[0]["summary"]
    reasons: List[str] = []

    if runner["no_travel_miles"] > 0:
        reasons.append(f"avoids {runner['no_travel_miles']} mi of No Travel hazard")
    if ws["severe_miles"] < runner["severe_miles"]:
        diff = round(runner["severe_miles"] - ws["severe_miles"], 1)
        reasons.append(f"{diff} fewer Severe miles ({ws['severe_miles']} vs {runner['severe_miles']} mi)")
    if ws["high_miles"] < runner["high_miles"]:
        diff = round(runner["high_miles"] - ws["high_miles"], 1)
        reasons.append(f"{diff} fewer High-risk miles ({ws['high_miles']} vs {runner['high_miles']} mi)")
    if ws["average_risk"] < runner["average_risk"]:
        reasons.append(f"lower average risk ({ws['average_risk']:.2f} vs {runner['average_risk']:.2f})")

    time_diff_min = round((runner["duration_seconds"] - ws["duration_seconds"]) / 60.0)
    if time_diff_min > 2:
        reasons.append(f"{time_diff_min} min faster travel time")
    elif time_diff_min < -2 and reasons:
        reasons.append(f"trades {abs(time_diff_min)} min extra drive time for safer weather")
    elif not reasons:
        reasons.append(
            f"tied on low weather risk ({ws['average_risk']:.2f} avg) with shortest travel time "
            f"({_format_duration_hm(ws['duration_seconds'])})"
        )

    joined = ", ".join(reasons[:3])
    return f"Recommended: {joined[0].upper() + joined[1:]}."


def _build_runner_up_reason(route: Dict[str, Any], best_s: Dict[str, Any]) -> str:
    s = route["summary"]
    if s["no_travel_miles"] > best_s["no_travel_miles"]:
        return f"Not recommended: Contains {s['no_travel_miles']} mi of No Travel conditions."
    if s["severe_miles"] > best_s["severe_miles"]:
        return (
            f"Higher severe exposure: {s['severe_miles']} Severe mi "
            f"(+{round(s['severe_miles'] - best_s['severe_miles'], 1)} mi vs recommended)."
        )
    if s["high_miles"] > best_s["high_miles"]:
        return (
            f"Higher wind/precip exposure: {s['high_miles']} High-risk mi "
            f"(+{round(s['high_miles'] - best_s['high_miles'], 1)} mi vs recommended)."
        )
    if s["average_risk"] > best_s["average_risk"]:
        return f"Higher corridor average risk ({s['average_risk']:.2f} vs {best_s['average_risk']:.2f})."
    extra_min = max(1, round((s["duration_seconds"] - best_s["duration_seconds"]) / 60.0))
    return f"Equal weather risk, but {extra_min} min slower than recommended route."
