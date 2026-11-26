import React, { useEffect, useRef, useState } from 'react';
import {
  CloudRain,
  Pause,
  Play,
  RotateCcw,
  Snowflake,
  Truck,
  Wind,
} from 'lucide-react';
import type { CorridorHeatmap, RouteOption } from '../types/routing';

interface Props {
  heatmap: CorridorHeatmap | null;
  departureIso: string | null;
  selectedRoute: RouteOption | null;
  forecastHour: number;
  onForecastHourChange: (hr: number) => void;
}

export const ForecastSliderDock: React.FC<Props> = ({
  heatmap,
  departureIso,
  selectedRoute,
  forecastHour,
  onForecastHourChange,
}) => {
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2>(1);
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number | null>(null);
  const hourRef = useRef<number>(forecastHour);

  useEffect(() => {
    hourRef.current = forecastHour;
  }, [forecastHour]);

  useEffect(() => {
    if (!playing) {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      lastTsRef.current = null;
      return;
    }

    const stepFrame = (ts: number) => {
      if (lastTsRef.current === null) {
        lastTsRef.current = ts;
      }
      const dtSec = (ts - lastTsRef.current) / 1000;
      lastTsRef.current = ts;

      // Advance 4 forecast hours per real second at 1x
      let next = hourRef.current + dtSec * 4.0 * speed;
      if (next > 48) {
        next = 0;
      }
      hourRef.current = next;
      onForecastHourChange(Math.round(next * 4) / 4);
      rafRef.current = requestAnimationFrame(stepFrame);
    };

    rafRef.current = requestAnimationFrame(stepFrame);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [playing, speed, onForecastHourChange]);

  if (!heatmap || !departureIso) return null;

  const baseMs = new Date(departureIso).getTime();
  const currentDt = new Date(baseMs + forecastHour * 3600 * 1000);
  const formattedTime = Number.isNaN(currentDt.getTime())
    ? `+${forecastHour.toFixed(1)}h`
    : currentDt.toLocaleString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });

  const idx0 = Math.min(48, Math.max(0, Math.floor(forecastHour)));
  const peak = heatmap.hourly_peaks[idx0] || {
    peak_wind_mph: 0,
    peak_rain_in_hr: 0,
    peak_snow_in_hr: 0,
  };

  let truckStatus = '';
  if (selectedRoute) {
    const routeHours = selectedRoute.duration_seconds / 3600;
    if (forecastHour <= 0.01) {
      truckStatus = 'At Origin Terminal';
    } else if (forecastHour >= routeHours) {
      truckStatus = `Arrived (${selectedRoute.distance_miles} mi)`;
    } else {
      const estMile = Math.round((forecastHour / routeHours) * selectedRoute.distance_miles);
      truckStatus = `Truck ~Mile ${estMile} / ${Math.round(selectedRoute.distance_miles)}`;
    }
  }

  return (
    <div className="pointer-events-auto w-full max-w-3xl mx-auto rounded-2xl bg-[#071620]/95 backdrop-blur-xl border border-slate-700/75 shadow-[0_16px_48px_rgba(0,0,0,0.65)] px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            aria-label={playing ? 'Pause 48h forecast' : 'Play 48h forecast'}
            className="w-8 h-8 rounded-full bg-teal-400 hover:bg-teal-300 text-slate-950 flex items-center justify-center shadow-md transition"
          >
            {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
          </button>

          <button
            type="button"
            onClick={() => {
              setPlaying(false);
              onForecastHourChange(0);
            }}
            title="Reset to Departure (+0h)"
            className="p-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 transition"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setSpeed((s) => (s === 1 ? 2 : 1))}
            className="px-2 py-1 rounded-md bg-slate-800/80 hover:bg-slate-700 font-mono text-[11px] font-bold text-teal-300 border border-slate-700 transition"
          >
            {speed}x
          </button>

          <div className="ml-1">
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-xs font-bold text-teal-300">
                +{forecastHour.toFixed(1)}h Forecast
              </span>
              <span className="text-xs text-slate-300 font-medium">{formattedTime}</span>
            </div>
            <p className="text-[10px] text-slate-400">
              0-48h Trip Corridor Weather Heatmap Scrubber
            </p>
          </div>
        </div>

        {/* Corridor Peak Telemetry + Live Truck Position */}
        <div className="flex items-center gap-3 text-[11px] font-mono text-slate-300 bg-[#0B202D] px-2.5 py-1 rounded-lg border border-slate-800">
          {truckStatus && (
            <span className="inline-flex items-center gap-1 text-teal-300 pr-2 border-r border-slate-700">
              <Truck className="w-3.5 h-3.5" />
              {truckStatus}
            </span>
          )}
          <span className="inline-flex items-center gap-1" title="Corridor Peak Wind at Hour">
            <Wind className="w-3 h-3 text-sky-400" />
            {peak.peak_wind_mph}mph
          </span>
          <span className="inline-flex items-center gap-1" title="Corridor Peak Rain at Hour">
            <CloudRain className="w-3 h-3 text-blue-400" />
            {peak.peak_rain_in_hr}in
          </span>
          <span className="inline-flex items-center gap-1" title="Corridor Peak Snow at Hour">
            <Snowflake className="w-3 h-3 text-indigo-300" />
            {peak.peak_snow_in_hr}in
          </span>
        </div>
      </div>

      {/* Smooth 0-48h Range Slider */}
      <div className="space-y-1">
        <input
          type="range"
          min={0}
          max={48}
          step={0.25}
          value={forecastHour}
          onChange={(e) => {
            if (playing) setPlaying(false);
            onForecastHourChange(Number(e.target.value));
          }}
          aria-label="0 to 48 hour corridor weather forecast slider"
          className="w-full spotter-slider"
        />
        <div className="flex justify-between text-[10px] font-mono text-slate-500 select-none">
          {[0, 6, 12, 18, 24, 30, 36, 42, 48].map((tick) => (
            <button
              key={tick}
              type="button"
              onClick={() => {
                setPlaying(false);
                onForecastHourChange(tick);
              }}
              className={`hover:text-teal-300 transition ${
                Math.abs(forecastHour - tick) < 0.5 ? 'text-teal-300 font-bold' : ''
              }`}
            >
              +{tick}h
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
