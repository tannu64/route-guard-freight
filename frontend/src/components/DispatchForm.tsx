import React from 'react';
import {
  ArrowUpDown,
  CalendarClock,
  CloudLightning,
  Loader2,
  Navigation,
  Scale,
  ShieldAlert,
} from 'lucide-react';
import { PlaceAutocompleteInput } from './PlaceAutocompleteInput';
import type { SampleIntervalMiles, SimulationPreset } from '../types/routing';

interface Props {
  origin: string;
  destination: string;
  departureLocal: string;
  loadWeight: number;
  sampleInterval: SampleIntervalMiles;
  simulationPreset: SimulationPreset;
  loading: boolean;
  onOriginChange: (v: string) => void;
  onDestinationChange: (v: string) => void;
  onSwapLocations: () => void;
  onDepartureChange: (v: string) => void;
  onLoadWeightChange: (v: number) => void;
  onSampleIntervalChange: (v: SampleIntervalMiles) => void;
  onSimulationPresetChange: (v: SimulationPreset) => void;
  onSelectCorridorPreset: (orig: string, dest: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}

const CORRIDOR_PRESETS = [
  { label: 'Chicago -> Denver', origin: 'Chicago, IL', destination: 'Denver, CO' },
  { label: 'Seattle -> Minneapolis', origin: 'Seattle, WA', destination: 'Minneapolis, MN' },
  { label: 'Dallas -> Atlanta', origin: 'Dallas, TX', destination: 'Atlanta, GA' },
  { label: 'Buffalo -> Detroit', origin: 'Buffalo, NY', destination: 'Detroit, MI' },
];

export const DispatchForm: React.FC<Props> = ({
  origin,
  destination,
  departureLocal,
  loadWeight,
  sampleInterval,
  simulationPreset,
  loading,
  onOriginChange,
  onDestinationChange,
  onSwapLocations,
  onDepartureChange,
  onLoadWeightChange,
  onSampleIntervalChange,
  onSimulationPresetChange,
  onSelectCorridorPreset,
  onSubmit,
}) => {
  const activeLoadRuleText =
    loadWeight > 40000
      ? 'Active rules: 35-44 mph -> Severe | 45-54 mph -> No Travel'
      : loadWeight > 30000
      ? 'Active rule: 45-54 mph wind -> No Travel (>30,000 lb)'
      : 'Standard load profile: >=55 mph wind -> No Travel';

  return (
    <form onSubmit={onSubmit} className="space-y-3.5">
      {/* Quick lane chips */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
          Lanes:
        </span>
        {CORRIDOR_PRESETS.map((lane) => (
          <button
            key={lane.label}
            type="button"
            onClick={() => onSelectCorridorPreset(lane.origin, lane.destination)}
            className="text-[11px] px-2 py-0.5 rounded-md bg-slate-800/70 hover:bg-teal-500/20 text-slate-300 hover:text-teal-200 border border-slate-700/60 hover:border-teal-500/40 transition"
          >
            {lane.label}
          </button>
        ))}
      </div>

      {/* Origin & Destination with Swap */}
      <div className="relative space-y-2.5">
        <PlaceAutocompleteInput
          label="Origin Terminal"
          placeholder="e.g. Chicago, IL"
          value={origin}
          onChange={onOriginChange}
          accentColor="teal"
        />

        <button
          type="button"
          onClick={onSwapLocations}
          title="Swap Origin and Destination"
          className="absolute right-2.5 top-[46px] z-20 p-1.5 rounded-full bg-[#102B3A] border border-slate-600/80 text-slate-300 hover:text-teal-300 hover:border-teal-400/60 shadow-md transition"
        >
          <ArrowUpDown className="w-3.5 h-3.5" />
        </button>

        <PlaceAutocompleteInput
          label="Destination Terminal"
          placeholder="e.g. Denver, CO"
          value={destination}
          onChange={onDestinationChange}
          accentColor="coral"
        />
      </div>

      {/* Departure Date/Time + Sampling Interval */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
        <div className="sm:col-span-7">
          <label className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
            <CalendarClock className="w-3 h-3 text-teal-400" />
            Departure Time
          </label>
          <input
            type="datetime-local"
            value={departureLocal}
            onChange={(e) => onDepartureChange(e.target.value)}
            required
            className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg bg-[#0C212E] border border-slate-700/80 text-white focus:outline-none focus:border-teal-400/80 transition [color-scheme:dark]"
          />
        </div>

        <div className="sm:col-span-5">
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
            Checkpoint Step
          </label>
          <div className="grid grid-cols-3 rounded-lg bg-[#0C212E] p-0.5 border border-slate-700/80">
            {([10, 25, 50] as SampleIntervalMiles[]).map((mi) => {
              const active = sampleInterval === mi;
              return (
                <button
                  key={mi}
                  type="button"
                  onClick={() => onSampleIntervalChange(mi)}
                  className={`py-1 text-xs font-mono font-semibold rounded-md transition ${
                    active
                      ? 'bg-teal-500 text-slate-950 shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {mi}mi
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Load Weight Control */}
      <div className="p-2.5 rounded-xl bg-[#0C212E]/90 border border-slate-700/70 space-y-2">
        <div className="flex items-center justify-between">
          <label className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-300">
            <Scale className="w-3.5 h-3.5 text-teal-400" />
            Load Weight (lb)
          </label>
          <div className="flex items-center gap-1">
            <input
              type="number"
              min={0}
              max={100000}
              step={500}
              value={loadWeight}
              onChange={(e) =>
                onLoadWeightChange(Math.max(0, Math.min(100000, Number(e.target.value) || 0)))
              }
              className="w-24 px-2 py-0.5 text-right font-mono text-xs font-bold rounded bg-[#07151E] border border-slate-700 text-teal-300 focus:outline-none focus:border-teal-400"
            />
            <span className="text-[11px] font-mono text-slate-400">lb</span>
          </div>
        </div>

        <input
          type="range"
          min={5000}
          max={80000}
          step={1000}
          value={Math.min(80000, Math.max(5000, loadWeight))}
          onChange={(e) => onLoadWeightChange(Number(e.target.value))}
          className="w-full spotter-slider"
        />

        <div className="flex items-center justify-between gap-1">
          {[
            { label: '20k Light', val: 20000 },
            { label: '35k (>30k)', val: 35000 },
            { label: '44k (>40k)', val: 44000 },
          ].map((preset) => (
            <button
              key={preset.val}
              type="button"
              onClick={() => onLoadWeightChange(preset.val)}
              className={`flex-1 py-0.5 text-[10px] font-mono rounded border transition ${
                Math.abs(loadWeight - preset.val) < 500
                  ? 'bg-teal-500/20 text-teal-200 border-teal-400/50'
                  : 'bg-slate-900/60 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-amber-300/90 bg-amber-500/10 border border-amber-500/20 rounded-md px-2 py-1">
          <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-amber-400" />
          <span className="truncate">{activeLoadRuleText}</span>
        </div>
      </div>

      {/* Weather Feed / Stress-Test Scenario Selector */}
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#081822] border border-slate-800/90">
        <span className="flex items-center gap-1.5 text-[11px] text-slate-400 shrink-0">
          <CloudLightning className="w-3.5 h-3.5 text-teal-400" />
          Weather Feed:
        </span>
        <select
          value={simulationPreset}
          onChange={(e) => onSimulationPresetChange(e.target.value as SimulationPreset)}
          className="bg-transparent text-xs font-medium text-slate-200 focus:outline-none cursor-pointer truncate"
        >
          <option value="live" className="bg-[#081822]">
            Live Forecast (NOAA / Google)
          </option>
          <option value="high_wind_jet" className="bg-[#081822]">
            Sim: High Crosswind Jet (Load Rules)
          </option>
          <option value="winter_blizzard" className="bg-[#081822]">
            Sim: Winter Blizzard Squall
          </option>
          <option value="severe_rain_squall" className="bg-[#081822]">
            Sim: Severe Rain Corridor
          </option>
        </select>
      </div>

      <button
        type="submit"
        disabled={loading || !origin.trim() || !destination.trim()}
        className="w-full py-2.5 px-4 rounded-xl font-display font-bold text-sm tracking-wide text-slate-950 bg-gradient-to-r from-teal-400 via-emerald-400 to-cyan-400 hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed shadow-[0_6px_24px_rgba(20,184,166,0.32)] flex items-center justify-center gap-2 transition"
      >
        {loading ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            Analyzing 3 Corridors &amp; 48h Weather...
          </>
        ) : (
          <>
            <Navigation className="w-4 h-4" />
            Analyze Safe Truck Routes
          </>
        )}
      </button>
    </form>
  );
};
