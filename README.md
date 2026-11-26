# RouteGuard Freight (Spotter WeatherSeek)

Full-stack **React + TypeScript + Django** web application for weather-aware commercial truck routing. RouteGuard evaluates 3 highway corridors between any origin and destination, samples weather conditions along each route at the truck's estimated arrival time (ETA), applies commercial load-weight wind escalation rules, recommends the safest efficient route, and renders an interactive WebGL2 corridor weather heatmap with a smooth 0-48 hour forecast slider.

---

## Core Capabilities

- **3 Highway Route Options**: Queries Google Routes API v2 (`directions/v2:computeRoutes`) with automatic lateral via-corridor and toll-free diversification so 3 distinct drivable highway routes are consistently evaluated.
- **ETA-Synchronized Checkpoint Sampling (10 / 25 / 50 miles)**: Walks geodesic polyline geometry at exact 10, 25, or 50 mile intervals, calculates the truck's arrival timestamp at each milepost, and attributes exact Voronoi segment mileage (`sum(segment_miles) == total_miles`).
- **Spatio-Temporal Corridor Weather Engine**: Batches multi-coordinate hourly forecasts from NOAA HRRR/GFS (via Open-Meteo) with automatic concurrent fallback to Google Maps Platform Weather API v1, interpolating wind speed, wind gusts, rainfall rate, snowfall rate, temperature, and visibility in space (k=3 Inverse-Distance Weighting) and time (linear hourly interpolation).
- **Deterministic Weather & Load Risk Rules**: Implements exact Spotter threshold classifications and heavy-load rollover protection rules (`>30,000 lb` and `>40,000 lb`).
- **60 FPS WebGL2 Map & 0-48h Forecast Heatmap**: Powered by MapLibre GL JS GPU shaders. All 49 hourly corridor forecast frames (`+0h` to `+48h`) are delivered in a single gzipped payload, allowing zero-latency slider scrubbing, animated storm playback, metric switching (`Risk`, `Wind`, `Rain`, `Snow`), and synchronized live truck position tracking.

---

## Weather Risk, Load Rules & Recommendation Logic

### 1. Checkpoint Weather Thresholds

| Condition | Low | Moderate | High | Severe | No Travel |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Wind** | `<25 mph` | `25-34 mph` | `35-44 mph` | `45-54 mph` | `>=55 mph` |
| **Rain** | `<0.10 in/hr` | `0.10-0.25 in/hr` | `0.25-0.50 in/hr` | `0.50-1.00 in/hr` | `>1.00 in/hr` |
| **Snow** | `<0.5 in/hr` | `0.5-1.0 in/hr` | `1.0-2.0 in/hr` | `2.0-3.0 in/hr` | `>3.0 in/hr` |

### 2. Commercial Load Weight Rules

- **`>=55 mph` wind** -> **No Travel** for any load weight
- **`45-54 mph` wind + `>30,000 lb` load** -> Escalated from Severe to **No Travel**
- **`35-44 mph` wind + `>40,000 lb` load** -> Escalated from High to **Severe**

### 3. Lexicographic Route Recommendation Priority

Routes are sorted deterministically by:
1. **Fewest No Travel & Severe miles** (`no_travel_miles` safety gate first, then `severe_miles`)
2. **Fewest High-risk miles** (`high_miles`)
3. **Lowest distance-weighted average risk** (`average_risk` on a `0.0 - 4.0` scale)
4. **Shortest total travel time** (`duration_seconds`)

---

## Tech Stack

- **Backend (`backend/`)**: Python 3.12, Django 5.2, Django REST Framework, `django-cors-headers`, Gunicorn, WhiteNoise, `LocMemCache` (30-min spatial route & weather grid caching), `GZipMiddleware`.
- **Frontend (`frontend/`)**: React 18, TypeScript 5, Vite 5, Tailwind CSS 3, MapLibre GL JS 4 (WebGL2 vector tiles & GPU heatmap shader), Lucide Icons.
- **External APIs**: Google Routes API v2, Google Places API (New) v1, NOAA HRRR/GFS via Open-Meteo Forecast API, Google Maps Weather API v1 fallback.

---

## Quickstart (Local Development)

### Prerequisites
- Python 3.11+
- Node.js 18+ & npm
- A Google Maps Platform API key with **Routes API** and **Places API (New)** enabled

### 1. Backend Setup (Django API)

```bash
cd backend
cp .env.example .env
# Set GOOGLE_MAPS_API_KEY in backend/.env

pip install -r requirements.txt
python manage.py test routing
python manage.py runserver 8000
```

The API runs at `http://127.0.0.1:8000/api/`.

### 2. Frontend Setup (React + Vite)

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Vite proxies `/api/*` requests to `http://127.0.0.1:8000`.

---

## API Reference

### `POST /api/routes/analyze/`

Request body:
```json
{
  "origin": "Chicago, IL",
  "destination": "Denver, CO",
  "departure_time": "2026-11-26T15:00:00Z",
  "load_weight": 42000,
  "sample_interval_miles": 25,
  "simulation_preset": "live"
}
```

Returns:
- `recommended_route_id`: ID of the top-ranked route option
- `routes`: 3 ranked route objects with GeoJSON polyline geometry, Voronoi `risk_segments`, ETA-sampled `checkpoints`, `summary` mileage breakdown, and human-readable `recommendation_reason`
- `corridor_heatmap`: Corridor coordinates + 49 hourly forecast frames (`0h` to `48h`) for instant client-side GPU rendering

### `GET /api/places/autocomplete/?q=Chic`
Proxies Google Places API (New) terminal/city autocomplete suggestions without exposing the server API key to the browser.

### `GET /api/health/`
Service readiness probe.

---

## Deployment

- **Unified Full-Stack Container (`Dockerfile`)**: Builds the React SPA (`frontend/dist`) and serves both static assets and `/api/*` from a single Django + Gunicorn + WhiteNoise container (compatible with Railway, Render Docker, Cloud Run, or Fly.io). Only `GOOGLE_MAPS_API_KEY` and `DJANGO_SECRET_KEY` environment variables are required.
- **Split Hosting (`render.yaml` + `netlify.toml` / `frontend/vercel.json`)**: Deploy `backend/` to Render/Railway and `frontend/` to Netlify/Vercel with `VITE_API_BASE_URL` pointing to the deployed backend URL.
