from django.conf import settings
from django.http import FileResponse, JsonResponse
from django.urls import include, path, re_path


def spa_index_view(request):
    index_file = settings.BASE_DIR.parent / "frontend" / "dist" / "index.html"
    if index_file.exists():
        return FileResponse(open(index_file, "rb"), content_type="text/html")
    return JsonResponse(
        {
            "service": "Spotter Weather-Aware Truck Routing API",
            "endpoints": ["/api/health/", "/api/places/autocomplete/", "/api/routes/analyze/"],
        }
    )


urlpatterns = [
    path("api/", include("routing.urls")),
    re_path(r"^(?!api/|static/).*$", spa_index_view),
]
