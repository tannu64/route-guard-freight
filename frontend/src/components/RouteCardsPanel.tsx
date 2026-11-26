import React from 'react';
import {
  AlertTriangle,
  Award,
  Clock,
  CloudRain,
  Snowflake,
  Wind,
} from 'lucide-react';
import {
  formatDateTimeShort,
  formatDuration,
  RISK_BADGE_CLASSES,
} from '../api/routingApi';
import type { RouteOption } from '../types/routing';

interface Props {
  routes: RouteOption[];
  selectedRouteId: string | null;
  onSelectRoute: (routeId: string) => void;
}

export const RouteCardsPanel: React.FC<Props> = ({
  routes,
  selectedRouteId,
  onSelectRoute,
}) => {
  if (routes.length === 0) return null;

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-xs font-bold uppercase tracking-wider text-slate-300">
          Corridor Options ({routes.length})
        </h2>
        <span className="text-[10px] font-mono text-slate-500">
          Ranked: Safety -&gt; Travel Time
        </span>
      </div>

      {routes.map((rt, i) => {
        const selected = rt.route_id === selectedRouteId;
        const s = rt.summary;
        const total = Math.max(1, s.total_miles);

        return (
          <div
            key={rt.route_id}
            onClick={() => onSelectRoute(rt.route_id)}
            style={{ animationDelay: `${i * 65}ms` }}
            className={`animate-reveal cursor-pointer rounded-xl p-3 border transition-all ${
              selected
                ? rt.is_recommended
                  ? 'bg-[#0F2C3C] border-teal-400/80 shadow-[0_0_24px_rgba(45,212,191,0.16)]'
                  : 'bg-[#102938] border-sky-400/70 shadow-lg'
                : 'bg-[#0A1D28]/85 border-slate-800 hover:border-slate-600/80'
            }`}
          >
            {/* Top header row */}
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-mono text-xs font-bold px-1.5 py-0.5 rounded bg-slate-800 text-slate-200">
                    #{rt.rank} {rt.option_label}
                  </span>
                  {rt.is_recommended && !s.has_no_travel && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-teal-400/20 text-teal-200 border border-teal-400/40">
                      <Award className="w-3 h-3 text-teal-300" />
                      Recommended
                    </span>
                  )}
                  {s.has_no_travel && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-pink-500/25 text-pink-200 border border-pink-500/50">
                      <AlertTriangle className="w-3 h-3" />
                      No Travel Zone
                    </span>
                  )}
                </div>
                <p className="font-display font-bold text-sm text-white truncate mt-1">
                  via {rt.description}
                </p>
              </div>

              <span
                className={`shrink-0 text-[11px] font-mono font-semibold px-2 py-0.5 rounded-md border ${
                  RISK_BADGE_CLASSES[s.peak_risk_level]
                }`}
              >
                Peak: {s.peak_risk_level}
              </span>
            </div>

            {/* Key stats row */}
            <div className="grid grid-cols-3 gap-2 mt-2.5 py-2 px-2.5 rounded-lg bg-[#07141D]/80 border border-slate-800/80 text-xs">
              <div>
                <span className="block text-[10px] text-slate-500 uppercase">Distance</span>
                <span className="font-mono font-bold text-slate-100">
                  {rt.distance_miles.toLocaleString()} mi
                </span>
              </div>
              <div>
                <span className="block text-[10px] text-slate-500 uppercase">Drive Time</span>
                <span className="font-mono font-bold text-slate-100 inline-flex items-center gap-1">
                  <Clock className="w-3 h-3 text-teal-400" />
                  {formatDuration(rt.duration_seconds)}
                </span>
              </div>
              <div>
                <span className="block text-[10px] text-slate-500 uppercase">Avg Risk</span>
                <span className="font-mono font-bold text-teal-300">
                  {s.average_risk.toFixed(2)} / 4.0
                </span>
              </div>
            </div>

            {/* Stacked Risk Mileage Bar */}
            <div className="mt-2.5">
              <div className="h-2 w-full rounded-full overflow-hidden flex bg-slate-900">
                {s.low_miles > 0 && (
                  <div
                    style={{ width: `${(s.low_miles / total) * 100}%` }}
                    className="bg-emerald-500"
                    title={`Low: ${s.low_miles} mi`}
                  />
                )}
                {s.moderate_miles > 0 && (
                  <div
                    style={{ width: `${(s.moderate_miles / total) * 100}%` }}
                    className="bg-yellow-500"
                    title={`Moderate: ${s.moderate_miles} mi`}
                  />
                )}
                {s.high_miles > 0 && (
                  <div
                    style={{ width: `${(s.high_miles / total) * 100}%` }}
                    className="bg-orange-500"
                    title={`High: ${s.high_miles} mi`}
                  />
                )}
                {s.severe_miles > 0 && (
                  <div
                    style={{ width: `${(s.severe_miles / total) * 100}%` }}
                    className="bg-red-500"
                    title={`Severe: ${s.severe_miles} mi`}
                  />
                )}
                {s.no_travel_miles > 0 && (
                  <div
                    style={{ width: `${(s.no_travel_miles / total) * 100}%` }}
                    className="bg-pink-500"
                    title={`No Travel: ${s.no_travel_miles} mi`}
                  />
                )}
              </div>

              <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 mt-1.5 flex-wrap gap-x-2">
                <span>
                  NoTrvl:{' '}
                  <b className={s.no_travel_miles > 0 ? 'text-pink-400' : 'text-slate-300'}>
                    {s.no_travel_miles}mi
                  </b>
                </span>
                <span>
                  Severe:{' '}
                  <b className={s.severe_miles > 0 ? 'text-red-400' : 'text-slate-300'}>
                    {s.severe_miles}mi
                  </b>
                </span>
                <span>
                  High:{' '}
                  <b className={s.high_miles > 0 ? 'text-orange-400' : 'text-slate-300'}>
                    {s.high_miles}mi
                  </b>
                </span>
                <span>ETA: {formatDateTimeShort(rt.estimated_arrival)}</span>
              </div>
            </div>

            {/* Peak Weather Telemetry Strip */}
            <div className="flex items-center gap-3 mt-2 pt-2 border-t border-slate-800/80 text-[11px] font-mono text-slate-400">
              <span className="inline-flex items-center gap-1" title="Peak Wind Speed">
                <Wind className="w-3 h-3 text-sky-400" />
                {s.peak_wind_mph} mph
              </span>
              <span className="inline-flex items-center gap-1" title="Peak Rain Rate">
                <CloudRain className="w-3 h-3 text-blue-400" />
                {s.peak_rain_in_hr} in/h
              </span>
              <span className="inline-flex items-center gap-1" title="Peak Snow Rate">
                <Snowflake className="w-3 h-3 text-indigo-300" />
                {s.peak_snow_in_hr} in/h
              </span>
              {s.load_rule_alerts > 0 && (
                <span className="ml-auto text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                  {s.load_rule_alerts} Load Escalation{s.load_rule_alerts > 1 ? 's' : ''}
                </span>
              )}
            </div>

            {/* Recommendation Explanation */}
            <p
              className={`mt-2 text-[11px] leading-relaxed ${
                rt.is_recommended ? 'text-teal-200/95 font-medium' : 'text-slate-400'
              }`}
            >
              {rt.recommendation_reason}
            </p>
          </div>
        );
      })}
    </div>
  );
};
