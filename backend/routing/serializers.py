from datetime import datetime, timedelta, timezone
from rest_framework import serializers


class RouteAnalysisRequestSerializer(serializers.Serializer):
    origin = serializers.CharField(max_length=240, trim_whitespace=True)
    destination = serializers.CharField(max_length=240, trim_whitespace=True)
    departure_time = serializers.DateTimeField()
    load_weight = serializers.FloatField(min_value=0.0, max_value=120000.0)
    sample_interval_miles = serializers.ChoiceField(
        choices=[10, 25, 50], default=25, required=False
    )
    simulation_preset = serializers.ChoiceField(
        choices=["live", "high_wind_jet", "winter_blizzard", "severe_rain_squall"],
        default="live",
        required=False,
    )

    def validate(self, attrs):
        orig = attrs["origin"].strip()
        dest = attrs["destination"].strip()
        if len(orig) < 2 or len(dest) < 2:
            raise serializers.ValidationError(
                "Please enter valid origin and destination locations."
            )
        if orig.lower() == dest.lower():
            raise serializers.ValidationError(
                "Origin and destination must be two different locations."
            )

        dep: datetime = attrs["departure_time"]
        if dep.tzinfo is None:
            dep = dep.replace(tzinfo=timezone.utc)
        now = datetime.now(timezone.utc)
        if dep < now - timedelta(hours=6):
            raise serializers.ValidationError(
                "Departure time cannot be more than 6 hours in the past."
            )
        if dep > now + timedelta(days=14):
            raise serializers.ValidationError(
                "Forecast horizon supports departures up to 14 days in advance."
            )
        attrs["departure_time"] = dep
        return attrs
