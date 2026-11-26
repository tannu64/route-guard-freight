import React, { useState } from 'react';
import { CloudRain, Crosshair, ShieldAlert, Snowflake, Wind } from 'lucide-react';
import {
  formatDateTimeShort,
  RISK_BADGE_CLASSES,
  RISK_COLORS,
} from '../api/routingApi';
import type { Checkpoint, RouteOption } from '../types/routing';

interface Props {
  route: RouteOption | null;
  activeCheckpointIdx: number | null;
  onFocusCheckpoint: (cp: Checkpoint) => void;
}

export const CheckpointTimeline: React.FC<Props> = ({
  route,
  activeCheckpointIdx,
  onFocusCheckpoint,
}) => {
  const [filterElevated, setFilterElevated] = useState(false);

  if (!route) return null;

  const displayed = filterElevated
    ? route.checkpoints.filter((c) => c.risk_score > 0)
    : route.checkpoints;

  return (
    <div className="space-y-2.5 pt-2 border-t border-slate-800/90">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-display text-xs font-bold uppercase tracking-wider text-slate-300">
            {route.option_label} Checkpoints ({route.checkpoints.length})
          </h3>
          <p className="text-[10px] text-slate-500">
            Evaluated at truck ETA along {route.description}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setFilterElevated((v) => !v)}
          className={`text-[10px] font-mono px-2 py-1 rounded-md border transition ${
            filterElevated
              ? 'bg-amber-500/20 text-amber-200 border-amber-500/40'
              : 'bg-slate-800/70 text-slate-400 border-slate-700 hover:text-white'
          }`}
        >
          {filterElevated ? 'Showing Alerts' : 'Filter Alerts'}
        </button>
      </div>

      {/* Interactive Mile-by-Mile Risk Profile Strip */}
      <div className="p-2 rounded-lg bg-[#07151E] border border-slate-800/80">
        <div className="flex items-end gap-[2px] h-8 w-full">
          {route.checkpoints.map((cp) => {
            const heightPct = 25 + cp.risk_score * 18.75;
            const isSelected = cp.index === activeCheckpointIdx;
            return (
              <button
                key={cp.index}
                type="button"
                onClick={() => onFocusCheckpoint(cp)}
                title={`${cp.label} (${cp.mile} mi) - ${cp.risk_level} | ETA ${formatDateTimeShort(cp.eta)}`}
                style={{
                  height: `${heightPct}%`,
                  backgroundColor: RISK_COLORS[cp.risk_level],
                }}
                className={`flex-1 min-w-[3px] rounded-t-sm transition-opacity ${
                  isSelected ? 'ring-1 ring-white opacity-100' : 'opacity-80 hover:opacity-100'
                }`}
              />
            );
          })}
        </div>
        <div className="flex justify-between text-[9px] font-mono text-slate-500 mt-1">
          <span>Mile 0 (Origin)</span>
          <span>Click bar to inspect checkpoint</span>
          <span>Mile {route.distance_miles}</span>
        </div>
      </div>

      {/* Scrollable Checkpoint List */}
      <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
        {displayed.length === 0 ? (
          <div className="text-center py-4 text-xs text-slate-500 bg-[#07151E]/60 rounded-lg border border-slate-800/60">
            All checkpoints on this route report Low weather risk.
          </div>
        ) : (
          displayed.map((cp) => {
            const active = cp.index === activeCheckpointIdx;
            return (
              <button
                key={cp.index}
                type="button"
                onClick={() => onFocusCheckpoint(cp)}
                className={`w-full text-left p-2 rounded-lg border transition flex flex-col gap-1 ${
                  active
                    ? 'bg-teal-500/15 border-teal-400/60'
                    : 'bg-[#091A24]/90 border-slate-800/80 hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Crosshair className="w-3 h-3 text-teal-400 shrink-0" />
                    <span className="font-mono text-xs font-bold text-white">
                      {cp.label}
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">
                      ({cp.mile} mi)
                    </span>
                  </div>
                  <span
                    className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded border ${
                      RISK_BADGE_CLASSES[cp.risk_level]
                    }`}
                  >
                    {cp.risk_level}
                  </span>
                </div>

                <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                  <span>ETA: {formatDateTimeShort(cp.eta)}</span>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-0.5">
                      <Wind className="w-2.5 h-2.5 text-sky-400" />
                      {cp.wind_mph}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <CloudRain className="w-2.5 h-2.5 text-blue-400" />
                      {cp.rain_in_hr}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <Snowflake className="w-2.5 h-2.5 text-indigo-300" />
                      {cp.snow_in_hr}
                    </span>
                    <span>{cp.temp_f}&deg;F</span>
                  </div>
                </div>

                {cp.load_rule_triggered && (
                  <div className="flex items-center gap-1 text-[10px] text-amber-300 bg-amber-500/10 px-1.5 py-0.5 rounded">
                    <ShieldAlert className="w-3 h-3 shrink-0" />
                    <span className="truncate">{cp.load_rule_triggered}</span>
                  </div>
                )}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
};
