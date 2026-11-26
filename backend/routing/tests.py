from datetime import datetime, timezone
from django.test import SimpleTestCase

from .services.checkpoints import decode_polyline, sample_route_checkpoints
from .services.risk_engine import (
    classify_rain_risk,
    classify_snow_risk,
    classify_wind_risk,
    evaluate_checkpoint_risk,
    rank_and_recommend_routes,
    summarize_route_risk,
)


class RiskRulesTestCase(SimpleTestCase):
    def test_wind_base_thresholds(self):
        self.assertEqual(classify_wind_risk(0, 20000)[0], "Low")
        self.assertEqual(classify_wind_risk(24.9, 20000)[0], "Low")
        self.assertEqual(classify_wind_risk(25.0, 20000)[0], "Moderate")
        self.assertEqual(classify_wind_risk(34.8, 20000)[0], "Moderate")
        self.assertEqual(classify_wind_risk(35.0, 20000)[0], "High")
        self.assertEqual(classify_wind_risk(44.9, 20000)[0], "High")
        self.assertEqual(classify_wind_risk(45.0, 20000)[0], "Severe")
        self.assertEqual(classify_wind_risk(54.9, 20000)[0], "Severe")
        self.assertEqual(classify_wind_risk(55.0, 10000)[0], "No Travel")

    def test_load_weight_escalation_rules(self):
        # 45-54 mph + >30,000 lb -> No Travel (30,000 exact stays Severe)
        self.assertEqual(classify_wind_risk(48.0, 30000)[0], "Severe")
        lvl, rule = classify_wind_risk(48.0, 30001)
        self.assertEqual(lvl, "No Travel")
        self.assertIsNotNone(rule)

        # 35-44 mph + >40,000 lb -> Severe (40,000 exact stays High)
        self.assertEqual(classify_wind_risk(38.0, 40000)[0], "High")
        lvl2, rule2 = classify_wind_risk(38.0, 40001)
        self.assertEqual(lvl2, "Severe")
        self.assertIsNotNone(rule2)

        # >=55 mph -> No Travel for any load
        self.assertEqual(classify_wind_risk(55.0, 0)[0], "No Travel")

    def test_rain_thresholds(self):
        self.assertEqual(classify_rain_risk(0.0), "Low")
        self.assertEqual(classify_rain_risk(0.09), "Low")
        self.assertEqual(classify_rain_risk(0.10), "Moderate")
        self.assertEqual(classify_rain_risk(0.24), "Moderate")
        self.assertEqual(classify_rain_risk(0.25), "High")
        self.assertEqual(classify_rain_risk(0.49), "High")
        self.assertEqual(classify_rain_risk(0.50), "Severe")
        self.assertEqual(classify_rain_risk(1.00), "Severe")
        self.assertEqual(classify_rain_risk(1.01), "No Travel")

    def test_snow_thresholds(self):
        self.assertEqual(classify_snow_risk(0.0), "Low")
        self.assertEqual(classify_snow_risk(0.49), "Low")
        self.assertEqual(classify_snow_risk(0.50), "Moderate")
        self.assertEqual(classify_snow_risk(0.99), "Moderate")
        self.assertEqual(classify_snow_risk(1.00), "High")
        self.assertEqual(classify_snow_risk(1.99), "High")
        self.assertEqual(classify_snow_risk(2.00), "Severe")
        self.assertEqual(classify_snow_risk(3.00), "Severe")
        self.assertEqual(classify_snow_risk(3.01), "No Travel")

    def test_combined_checkpoint_takes_worst_condition(self):
        res = evaluate_checkpoint_risk(
            wind_mph=20.0, rain_in_hr=0.30, snow_in_hr=2.4, load_weight_lbs=25000
        )
        self.assertEqual(res["risk_level"], "Severe")
        self.assertEqual(res["primary_hazard"], "Snow")


class CheckpointAndRecommendationTestCase(SimpleTestCase):
    def test_voronoi_segment_miles_sum_to_total(self):
        coords = [(41.8781, -87.6298), (41.5, -90.5), (41.25, -95.9), (39.7392, -104.9903)]
        dep = datetime(2026, 11, 26, 12, 0, tzinfo=timezone.utc)
        for step in (10, 25, 50):
            cps = sample_route_checkpoints(
                coords=coords,
                official_miles=1003.4,
                duration_seconds=54000,
                departure_dt=dep,
                interval_miles=step,
            )
            self.assertGreater(len(cps), 2)
            total_seg = sum(cp["segment_miles"] for cp in cps)
            self.assertAlmostEqual(total_seg, 1003.4, places=1)
            self.assertEqual(cps[0]["mile"], 0.0)
            self.assertEqual(cps[-1]["mile"], 1003.4)

    def test_recommendation_hierarchy_all_tiebreakers(self):
        # 1. Fewest Severe miles beats faster route
        r_safe_slower = {
            "route_id": "r1",
            "duration_seconds": 40000,
            "summary": {
                "no_travel_miles": 0,
                "severe_miles": 0,
                "high_miles": 50,
                "average_risk": 1.2,
                "duration_seconds": 40000,
            },
        }
        r_severe_faster = {
            "route_id": "r2",
            "duration_seconds": 30000,
            "summary": {
                "no_travel_miles": 0,
                "severe_miles": 25,
                "high_miles": 0,
                "average_risk": 0.8,
                "duration_seconds": 30000,
            },
        }
        ranked = rank_and_recommend_routes([r_severe_faster, r_safe_slower])
        self.assertEqual(ranked[0]["route_id"], "r1")
        self.assertTrue(ranked[0]["is_recommended"])

        # 2. Tie on Severe -> Fewest High miles wins
        r_low_high = {
            "route_id": "r3",
            "duration_seconds": 42000,
            "summary": {
                "no_travel_miles": 0,
                "severe_miles": 0,
                "high_miles": 10,
                "average_risk": 0.9,
                "duration_seconds": 42000,
            },
        }
        ranked2 = rank_and_recommend_routes([r_safe_slower, r_low_high])
        self.assertEqual(ranked2[0]["route_id"], "r3")

        # 3. Tie on Severe & High -> Lowest average risk wins
        r_lower_avg = {
            "route_id": "r4",
            "duration_seconds": 45000,
            "summary": {
                "no_travel_miles": 0,
                "severe_miles": 0,
                "high_miles": 10,
                "average_risk": 0.45,
                "duration_seconds": 45000,
            },
        }
        ranked3 = rank_and_recommend_routes([r_low_high, r_lower_avg])
        self.assertEqual(ranked3[0]["route_id"], "r4")

        # 4. Tie on all risk -> Shortest travel time wins
        r_faster_equal_risk = {
            "route_id": "r5",
            "duration_seconds": 38000,
            "summary": {
                "no_travel_miles": 0,
                "severe_miles": 0,
                "high_miles": 10,
                "average_risk": 0.45,
                "duration_seconds": 38000,
            },
        }
        ranked4 = rank_and_recommend_routes([r_lower_avg, r_faster_equal_risk])
        self.assertEqual(ranked4[0]["route_id"], "r5")

    def test_polyline_decoder(self):
        pts = decode_polyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@")
        self.assertEqual(len(pts), 3)
        self.assertAlmostEqual(pts[0][0], 38.5, places=1)
        self.assertAlmostEqual(pts[0][1], -120.2, places=1)
