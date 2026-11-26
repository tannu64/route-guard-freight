import React, { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Eye, HelpCircle, Layers, Maximize2, SunMoon } from 'lucide-react';
import { formatDateTimeShort, RISK_COLORS } from '../api/routingApi';
import type {
  Checkpoint,
  CorridorHeatmap,
  HeatmapMetricMode,
  RiskLevel,
  RouteOption,
} from '../types/routing';

interface Props {
  routes: RouteOption[];
  selectedRouteId: string | null;
  heatmap: CorridorHeatmap | null;
  bounds: [[number, number], [number, number]] | null;
  forecastHour: number;
  focusedCheckpoint: Checkpoint | null;
  onSelectRoute: (routeId: string) => void;
  onSelectCheckpoint: (cp: Checkpoint | null) => void;
  onOpenRulesModal: () => void;
}

const DARK_STYLE = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
const LIGHT_STYLE = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function interpolateAlongLine(
  coords: [number, number][],
  progress: number
): [number, number] | null {
  if (!coords || coords.length === 0) return null;
  if (progress <= 0) return coords[0];
  if (progress >= 1) return coords[coords.length - 1];
  const exact = progress * (coords.length - 1);
  const i0 = Math.floor(exact);
  const i1 = Math.min(coords.length - 1, i0 + 1);
  const t = exact - i0;
  return [
    coords[i0][0] + t * (coords[i1][0] - coords[i0][0]),
    coords[i0][1] + t * (coords[i1][1] - coords[i0][1]),
  ];
}

export const CorridorMap: React.FC<Props> = ({
  routes,
  selectedRouteId,
  heatmap,
  bounds,
  forecastHour,
  focusedCheckpoint,
  onSelectRoute,
  onSelectCheckpoint,
  onOpenRulesModal,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const originMarkerRef = useRef<maplibregl.Marker | null>(null);
  const destMarkerRef = useRef<maplibregl.Marker | null>(null);
  const truckMarkerRef = useRef<maplibregl.Marker | null>(null);

  const [styleReady, setStyleReady] = useState(false);
  const [darkTheme, setDarkTheme] = useState(true);
  const [heatmapMode, setHeatmapMode] = useState<HeatmapMetricMode>('risk');
  const [showCheckpoints, setShowCheckpoints] = useState(true);

  const selectedRoute = useMemo(
    () => routes.find((r) => r.route_id === selectedRouteId) || routes[0] || null,
    [routes, selectedRouteId]
  );

  // Initialize MapLibre WebGL2 instance
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: DARK_STYLE,
      center: [-96.5, 39.8],
      zoom: 4,
      attributionControl: false,
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');

    const setupCustomLayers = () => {
      if (!map.getSource('corridor-heatmap')) {
        map.addSource('corridor-heatmap', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] },
        });
      }

      if (!map.getLayer('corridor-heatmap-layer')) {
        map.addLayer({
          id: 'corridor-heatmap-layer',
          type: 'heatmap',
          source: 'corridor-heatmap',
          maxzoom: 12,
          paint: {
            'heatmap-weight': ['coalesce', ['get', 'intensity'], 0],
            'heatmap-intensity': [
              'interpolate',
              ['linear'],
              ['zoom'],
              3,
              0.85,
              6,
              1.25,
              9,
              1.65,
            ],
            'heatmap-radius': [
              'interpolate',
              ['linear'],
              ['zoom'],
              3,
              28,
              5,
              46,
              7,
              68,
              10,
              98,
            ],
            'heatmap-opacity': 0.72,
            'heatmap-color': [
              'interpolate',
              ['linear'],
              ['heatmap-density'],
              0,
              'rgba(0, 0, 0, 0)',
              0.12,
              'rgba(20, 184, 166, 0.28)',
              0.3,
              'rgba(16, 185, 129, 0.52)',
              0.5,
              'rgba(234, 179, 8, 0.72)',
              0.7,
              'rgba(249, 115, 22, 0.84)',
              0.86,
              'rgba(239, 68, 68, 0.92)',
              1.0,
              'rgba(236, 72, 153, 0.98)',
            ],
          },
        });
      }

      // Alternate / unselected routes source + layers
      if (!map.getSource('inactive-routes')) {
        map.addSource('inactive-routes', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] },
        });
      }
      if (!map.getLayer('inactive-routes-casing')) {
        map.addLayer({
          id: 'inactive-routes-casing',
          type: 'line',
          source: 'inactive-routes',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': '#041017',
            'line-width': 8,
            'line-opacity': 0.75,
          },
        });
      }
      if (!map.getLayer('inactive-routes-line')) {
        map.addLayer({
          id: 'inactive-routes-line',
          type: 'line',
          source: 'inactive-routes',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': '#64748b',
            'line-width': 4.5,
            'line-opacity': 0.75,
            'line-dasharray': [2, 1.5],
          },
        });
      }

      // Active / selected route risk-colored segments
      if (!map.getSource('active-route-segments')) {
        map.addSource('active-route-segments', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] },
        });
      }
      if (!map.getLayer('active-route-casing')) {
        map.addLayer({
          id: 'active-route-casing',
          type: 'line',
          source: 'active-route-segments',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': '#02080d',
            'line-width': 10,
            'line-opacity': 0.92,
          },
        });
      }
      if (!map.getLayer('active-route-line')) {
        map.addLayer({
          id: 'active-route-line',
          type: 'line',
          source: 'active-route-segments',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': ['get', 'color'],
            'line-width': 5.5,
            'line-opacity': 0.98,
          },
        });
      }

      // GPU Checkpoints source + halo + circle layers
      if (!map.getSource('route-checkpoints')) {
        map.addSource('route-checkpoints', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] },
        });
      }
      if (!map.getLayer('checkpoints-halo')) {
        map.addLayer({
          id: 'checkpoints-halo',
          type: 'circle',
          source: 'route-checkpoints',
          filter: ['>=', ['get', 'risk_score'], 2],
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 9, 8, 14],
            'circle-color': ['get', 'color'],
            'circle-opacity': 0.28,
            'circle-blur': 0.4,
          },
        });
      }
      if (!map.getLayer('checkpoints-circle')) {
        map.addLayer({
          id: 'checkpoints-circle',
          type: 'circle',
          source: 'route-checkpoints',
          paint: {
            'circle-radius': [
              'interpolate',
              ['linear'],
              ['zoom'],
              3,
              ['case', ['>=', ['get', 'risk_score'], 3], 5.5, 3.8],
              7,
              ['case', ['>=', ['get', 'risk_score'], 3], 8, 5.5],
              10,
              10,
            ],
            'circle-color': ['get', 'color'],
            'circle-stroke-color': '#041017',
            'circle-stroke-width': 1.8,
          },
        });
      }

      setStyleReady(true);
    };

    map.on('load', setupCustomLayers);
    map.on('style.load', setupCustomLayers);

    // Click an inactive route on the map to switch to it
    map.on('click', 'inactive-routes-line', (e) => {
      const feat = e.features?.[0];
      const rId = feat?.properties?.route_id;
      if (rId) onSelectRoute(String(rId));
    });
    map.on('mouseenter', 'inactive-routes-line', () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', 'inactive-routes-line', () => {
      map.getCanvas().style.cursor = '';
    });

    // Click a checkpoint circle to inspect detailed weather + risk telemetry
    map.on('click', 'checkpoints-circle', (e) => {
      const feat = e.features?.[0];
      if (!feat || feat.geometry.type !== 'Point') return;
      const props = feat.properties || {};
      try {
        const parsed = JSON.parse(props.raw_json) as Checkpoint;
        onSelectCheckpoint(parsed);
      } catch {
        // ignore malformed json
      }
    });
    map.on('mouseenter', 'checkpoints-circle', () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', 'checkpoints-circle', () => {
      map.getCanvas().style.cursor = '';
    });

    mapRef.current = map;

    return () => {
      popupRef.current?.remove();
      originMarkerRef.current?.remove();
      destMarkerRef.current?.remove();
      truckMarkerRef.current?.remove();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Basemap dark/light toggle
  const handleToggleBasemap = () => {
    const map = mapRef.current;
    if (!map) return;
    const nextDark = !darkTheme;
    setDarkTheme(nextDark);
    setStyleReady(false);
    map.setStyle(nextDark ? DARK_STYLE : LIGHT_STYLE);
  };

  // Fit bounds when new route analysis arrives
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !bounds) return;
    map.fitBounds(bounds, {
      padding: { top: 80, bottom: 150, left: 60, right: 60 },
      duration: 900,
      maxZoom: 9,
    });
  }, [bounds]);

  // Update Route Polylines, Checkpoints, and Origin/Destination Pins
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady) return;

    const inactiveSrc = map.getSource('inactive-routes') as maplibregl.GeoJSONSource | undefined;
    const activeSrc = map.getSource('active-route-segments') as maplibregl.GeoJSONSource | undefined;
    const cpSrc = map.getSource('route-checkpoints') as maplibregl.GeoJSONSource | undefined;

    if (inactiveSrc) {
      const inactiveFeatures = routes
        .filter((r) => r.route_id !== selectedRoute?.route_id)
        .map((r) => ({
          type: 'Feature' as const,
          properties: {
            route_id: r.route_id,
            label: r.option_label,
          },
          geometry: r.geometry,
        }));
      inactiveSrc.setData({ type: 'FeatureCollection', features: inactiveFeatures });
    }

    if (activeSrc) {
      const segFeatures = (selectedRoute?.risk_segments || []).map((seg) => ({
        type: 'Feature' as const,
        properties: {
          risk_level: seg.risk_level,
          risk_score: seg.risk_score,
          color: RISK_COLORS[seg.risk_level] || '#10b981',
        },
        geometry: {
          type: 'LineString' as const,
          coordinates: seg.coordinates,
        },
      }));
      activeSrc.setData({ type: 'FeatureCollection', features: segFeatures });
    }

    if (cpSrc) {
      const cpFeatures =
        showCheckpoints && selectedRoute
          ? selectedRoute.checkpoints.map((cp) => ({
              type: 'Feature' as const,
              properties: {
                index: cp.index,
                risk_score: cp.risk_score,
                color: RISK_COLORS[cp.risk_level] || '#10b981',
                raw_json: JSON.stringify(cp),
              },
              geometry: {
                type: 'Point' as const,
                coordinates: [cp.lng, cp.lat],
              },
            }))
          : [];
      cpSrc.setData({ type: 'FeatureCollection', features: cpFeatures });
    }

    // Update Origin & Destination custom pins
    originMarkerRef.current?.remove();
    destMarkerRef.current?.remove();

    if (selectedRoute) {
      const origEl = document.createElement('div');
      origEl.className =
        'px-2 py-0.5 rounded-full bg-teal-400 text-slate-950 font-mono text-[10px] font-bold border-2 border-[#051016] shadow-lg';
      origEl.textContent = 'ORIGIN';
      originMarkerRef.current = new maplibregl.Marker({ element: origEl, anchor: 'bottom' })
        .setLngLat([selectedRoute.origin_coords.lng, selectedRoute.origin_coords.lat])
        .addTo(map);

      const destEl = document.createElement('div');
      destEl.className =
        'px-2 py-0.5 rounded-full bg-[#FA4659] text-white font-mono text-[10px] font-bold border-2 border-[#051016] shadow-lg';
      destEl.textContent = 'DEST';
      destMarkerRef.current = new maplibregl.Marker({ element: destEl, anchor: 'bottom' })
        .setLngLat([
          selectedRoute.destination_coords.lng,
          selectedRoute.destination_coords.lat,
        ])
        .addTo(map);
    }
  }, [routes, selectedRoute, styleReady, showCheckpoints]);

  // Smooth 60 FPS GPU Heatmap Frame Update + Live Moving Truck Marker on 0-48h Slider Scrub
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady) return;

    const heatLayer = map.getLayer('corridor-heatmap-layer');
    if (heatLayer) {
      map.setLayoutProperty(
        'corridor-heatmap-layer',
        'visibility',
        heatmapMode === 'off' ? 'none' : 'visible'
      );
    }

    const heatSrc = map.getSource('corridor-heatmap') as maplibregl.GeoJSONSource | undefined;
    if (heatSrc && heatmap && heatmapMode !== 'off') {
      const f0 = Math.min(48, Math.max(0, Math.floor(forecastHour)));
      const f1 = Math.min(48, f0 + 1);
      const frac = forecastHour - f0;
      const frameA = heatmap.frames[f0] || [];
      const frameB = heatmap.frames[f1] || frameA;

      const features = heatmap.points.map((pt, idx) => {
        const a = frameA[idx] || [0, 0, 0, 0];
        const b = frameB[idx] || a;
        const factor = pt[2] || 1;

        let val = 0;
        if (heatmapMode === 'risk') {
          val = a[0] + frac * (b[0] - a[0]);
        } else if (heatmapMode === 'wind') {
          const w = a[1] + frac * (b[1] - a[1]);
          val = Math.min(1, (w / 55.0) * factor);
        } else if (heatmapMode === 'rain') {
          const r = a[2] + frac * (b[2] - a[2]);
          val = Math.min(1, (r / 0.85) * factor);
        } else if (heatmapMode === 'snow') {
          const s = a[3] + frac * (b[3] - a[3]);
          val = Math.min(1, (s / 2.5) * factor);
        }

        return {
          type: 'Feature' as const,
          properties: { intensity: Math.max(0, Math.min(1, val)) },
          geometry: {
            type: 'Point' as const,
            coordinates: [pt[0], pt[1]],
          },
        };
      });

      heatSrc.setData({ type: 'FeatureCollection', features });
    }

    // Update Synchronized Truck Marker position along selected route
    if (selectedRoute) {
      const totalHours = Math.max(0.1, selectedRoute.duration_seconds / 3600);
      const progress = Math.max(0, Math.min(1, forecastHour / totalHours));
      const pos = interpolateAlongLine(selectedRoute.geometry.coordinates, progress);
      if (pos) {
        if (!truckMarkerRef.current) {
          const el = document.createElement('div');
          el.className = 'relative flex items-center justify-center w-7 h-7 pointer-events-none';
          el.innerHTML = `
            <span class="absolute inset-0 rounded-full bg-teal-400/50 truck-pulse-ring"></span>
            <span class="relative w-5 h-5 rounded-full bg-teal-400 border-2 border-[#051016] shadow-lg flex items-center justify-center text-[10px] font-bold text-slate-950">T</span>
          `;
          truckMarkerRef.current = new maplibregl.Marker({ element: el })
            .setLngLat(pos)
            .addTo(map);
        } else {
          truckMarkerRef.current.setLngLat(pos);
        }
      }
    } else {
      truckMarkerRef.current?.remove();
      truckMarkerRef.current = null;
    }
  }, [heatmap, forecastHour, heatmapMode, selectedRoute, styleReady]);

  // Open telemetry popup & fly camera when user clicks a checkpoint from list or map
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    popupRef.current?.remove();
    if (!focusedCheckpoint) return;

    map.easeTo({
      center: [focusedCheckpoint.lng, focusedCheckpoint.lat],
      zoom: Math.max(map.getZoom(), 6.2),
      duration: 600,
    });

    const badgeColor = RISK_COLORS[focusedCheckpoint.risk_level] || '#10b981';
    const loadHtml = focusedCheckpoint.load_rule_triggered
      ? `<div style="margin-top:6px;padding:4px 6px;border-radius:6px;background:rgba(245,158,11,0.16);border:1px solid rgba(245,158,11,0.35);color:#fde68a;font-size:10px;font-family:'JetBrains Mono',monospace;">
           ${escapeHtml(focusedCheckpoint.load_rule_triggered)}
         </div>`
      : '';

    const html = `
      <div style="min-width:225px;padding:10px 12px;font-family:'DM Sans',sans-serif;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-right:14px;">
          <strong style="font-size:13px;color:#fff;">${escapeHtml(focusedCheckpoint.label)}</strong>
          <span style="font-size:10px;font-family:'JetBrains Mono',monospace;font-weight:700;padding:2px 6px;border-radius:5px;background:${badgeColor}26;color:${badgeColor};border:1px solid ${badgeColor}66;">
            ${escapeHtml(focusedCheckpoint.risk_level)}
          </span>
        </div>
        <div style="font-size:11px;color:#94a3b8;font-family:'JetBrains Mono',monospace;margin-top:3px;">
          Mile ${focusedCheckpoint.mile} &middot; ETA ${escapeHtml(formatDateTimeShort(focusedCheckpoint.eta))}
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:8px;padding:6px 8px;border-radius:8px;background:#051016;font-size:11px;font-family:'JetBrains Mono',monospace;">
          <div><span style="color:#64748b;">Wind:</span> <b style="color:#e2e8f0;">${focusedCheckpoint.wind_mph} mph</b></div>
          <div><span style="color:#64748b;">Gust:</span> <b style="color:#e2e8f0;">${focusedCheckpoint.wind_gust_mph} mph</b></div>
          <div><span style="color:#64748b;">Rain:</span> <b style="color:#e2e8f0;">${focusedCheckpoint.rain_in_hr} in/h</b></div>
          <div><span style="color:#64748b;">Snow:</span> <b style="color:#e2e8f0;">${focusedCheckpoint.snow_in_hr} in/h</b></div>
          <div><span style="color:#64748b;">Temp:</span> <b style="color:#e2e8f0;">${focusedCheckpoint.temp_f}&deg;F</b></div>
          <div><span style="color:#64748b;">Vis:</span> <b style="color:#e2e8f0;">${focusedCheckpoint.visibility_mi} mi</b></div>
        </div>
        <div style="margin-top:6px;font-size:11px;color:#cbd5e1;">
          ${escapeHtml(focusedCheckpoint.condition)} &middot; Hazard: <b>${escapeHtml(focusedCheckpoint.primary_hazard)}</b>
        </div>
        ${loadHtml}
      </div>
    `;

    const popup = new maplibregl.Popup({ offset: 12, closeOnClick: false })
      .setLngLat([focusedCheckpoint.lng, focusedCheckpoint.lat])
      .setHTML(html)
      .addTo(map);

    popup.on('close', () => onSelectCheckpoint(null));
    popupRef.current = popup;
  }, [focusedCheckpoint]);

  return (
    <div className="relative w-full h-full">
      <div ref={containerRef} className="w-full h-full" />

      {/* Top Floating Layer Controls & Risk Legend */}
      <div className="pointer-events-none absolute top-3 left-3 right-3 flex flex-wrap items-start justify-between gap-2 z-10">
        {/* Heatmap Metric Mode Bar */}
        <div className="pointer-events-auto flex items-center gap-1 p-1 rounded-xl bg-[#071620]/92 backdrop-blur-md border border-slate-700/80 shadow-xl">
          <span className="hidden sm:inline-flex items-center gap-1 px-2 text-[11px] font-semibold text-slate-400">
            <Layers className="w-3.5 h-3.5 text-teal-400" />
            Heatmap:
          </span>
          {(
            [
              { id: 'risk', label: 'Risk' },
              { id: 'wind', label: 'Wind' },
              { id: 'rain', label: 'Rain' },
              { id: 'snow', label: 'Snow' },
              { id: 'off', label: 'Off' },
            ] as { id: HeatmapMetricMode; label: string }[]
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setHeatmapMode(m.id)}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                heatmapMode === m.id
                  ? 'bg-teal-500 text-slate-950 font-bold shadow'
                  : 'text-slate-300 hover:bg-slate-800/80'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {/* Right Utility Controls + Risk Legend */}
        <div className="pointer-events-auto flex items-center gap-1.5 flex-wrap">
          <div className="hidden xl:flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-[#071620]/92 backdrop-blur-md border border-slate-700/80 text-[11px] font-mono shadow-xl">
            {(['Low', 'Moderate', 'High', 'Severe', 'No Travel'] as RiskLevel[]).map((lvl) => (
              <span key={lvl} className="inline-flex items-center gap-1.5 text-slate-200">
                <i
                  style={{ backgroundColor: RISK_COLORS[lvl] }}
                  className="w-2.5 h-2.5 rounded-full inline-block"
                />
                {lvl}
              </span>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowCheckpoints((v) => !v)}
            title="Toggle Checkpoint Markers"
            className={`p-2 rounded-xl backdrop-blur-md border shadow-xl transition ${
              showCheckpoints
                ? 'bg-[#071620]/92 border-teal-500/50 text-teal-300'
                : 'bg-[#071620]/92 border-slate-700/80 text-slate-400'
            }`}
          >
            <Eye className="w-4 h-4" />
          </button>

          {bounds && (
            <button
              type="button"
              onClick={() =>
                mapRef.current?.fitBounds(bounds, {
                  padding: { top: 80, bottom: 150, left: 60, right: 60 },
                  duration: 700,
                })
              }
              title="Re-center Corridor Bounds"
              className="p-2 rounded-xl bg-[#071620]/92 backdrop-blur-md border border-slate-700/80 text-slate-300 hover:text-white shadow-xl transition"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={handleToggleBasemap}
            title="Toggle Dark / Light Basemap"
            className="p-2 rounded-xl bg-[#071620]/92 backdrop-blur-md border border-slate-700/80 text-slate-300 hover:text-white shadow-xl transition"
          >
            <SunMoon className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onOpenRulesModal}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#071620]/92 backdrop-blur-md border border-slate-700/80 text-xs font-medium text-teal-300 hover:border-teal-400/60 shadow-xl transition"
          >
            <HelpCircle className="w-3.5 h-3.5" />
            Rules
          </button>
        </div>
      </div>
    </div>
  );
};
