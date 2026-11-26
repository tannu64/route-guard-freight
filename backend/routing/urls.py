from django.urls import path
from . import views

urlpatterns = [
    path("health/", views.health_check, name="health-check"),
    path("places/autocomplete/", views.places_autocomplete_view, name="places-autocomplete"),
    path("routes/analyze/", views.analyze_routes_view, name="routes-analyze"),
]
