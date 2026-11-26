import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info } from 'lucide-react';
import { analyzeTruckRoutes } from './api/routingApi';
import { CheckpointTimeline } from './components/CheckpointTimeline';
import { CorridorMap } from './components/CorridorMap';
import { DispatchForm } from './components/DispatchForm';
import { ForecastSliderDock } from './components/ForecastSliderDock';
import { RiskRulesModal } from './components/RiskRulesModal';
import { RouteCardsPanel } from './components/RouteCardsPanel';
import { SpotterLogo } from './components/SpotterLogo';
import type {
  Checkpoint,
  RouteAnalysisResponse,
  SampleIntervalMiles,
  SimulationPreset,
} from './types/routing';

function getDefaultLocalDateTime(): string {
  const d = new Date(Date.now() + 15 * 60 * 1000);
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export const App: React.FC = () => {
  const [origin, setOrigin] = useState('Chicago, IL');
  const [destination, setDestination] = useState('Denver, CO');
  const [departureLocal, setDepartureLocal] = useState(getDefaultLocalDateTime);
  const [loadWeight, setLoadWeight] = useState<number>(42000);
  const [sampleInterval, setSampleInterval] = useState<SampleIntervalMiles>(25);
  const [simulationPreset, setSimulationPreset] = useState<SimulationPreset>('live');

  const [analysis, setAnalysis] = useState<RouteAnalysisResponse | null>(null);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [focusedCheckpoint, setFocusedCheckpoint] = useState<Checkpoint | null>(null);
  const [forecastHour, setForecastHour] = useState<number>(0);

  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [rulesModalOpen, setRulesModalOpen] = useState<boolean>(false);

  const abortRef = useRef<AbortController | null>(null);
  const hasLoadedOnceRef = useRef(false);

  const runAnalysis = useCallback(
    async (opts?: {
      orig?: string;
      dest?: string;
      depLocal?: string;
      weight?: number;
      interval?: SampleIntervalMiles;
      preset?: SimulationPreset;
      keepSelection?: boolean;
    }) => {
      const o = (opts?.orig ?? origin).trim();
      const d = (opts?.dest ?? destination).trim();
      const depStr = opts?.depLocal ?? departureLocal;
      const w = opts?.weight ?? loadWeight;
      const step = opts?.interval ?? sampleInterval;
      const preset = opts?.preset ?? simulationPreset;

      if (!o || !d) return;

      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      setLoading(true);
      setError(null);

      try {
        const parsedDate = new Date(depStr);
        const isoDep = Number.isNaN(parsedDate.getTime())
          ? new Date().toISOString()
          : parsedDate.toISOString();

        const res = await analyzeTruckRoutes(
          {
            origin: o,
            destination: d,
            departure_time: isoDep,
            load_weight: w,
            sample_interval_miles: step,
            simulation_preset: preset,
          },
          ctrl.signal
        );

        setAnalysis(res);
        setFocusedCheckpoint(null);
        setSelectedRouteId((prev) => {
          if (opts?.keepSelection && prev && res.routes.some((r) => r.route_id === prev)) {
            return prev;
          }
          return res.recommended_route_id || res.routes[0]?.route_id || null;
        });
        hasLoadedOnceRef.current = true;
      } catch (err: unknown) {
        if ((err as Error)?.name === 'AbortError') return;
        setError((err as Error)?.message || 'Unable to analyze routes.');
      } finally {
        if (abortRef.current === ctrl) {
          setLoading(false);
        }
      }
    },
    [origin, destination, departureLocal, loadWeight, sampleInterval, simulationPreset]
  );

  // Initial corridor load on mount
  useEffect(() => {
    runAnalysis();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reactive re-evaluation when checkpoint step, load weight, or scenario changes after initial load
  useEffect(() => {
    if (!hasLoadedOnceRef.current) return;
    const timer = window.setTimeout(() => {
      runAnalysis({ keepSelection: false });
    }, 280);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sampleInterval, simulationPreset, loadWeight]);

  const selectedRoute = useMemo(() => {
    if (!analysis) return null;
    return (
      analysis.routes.find((r) => r.route_id === selectedRouteId) ||
      analysis.routes[0] ||
      null
    );
  }, [analysis, selectedRouteId]);

  const handleSelectRoute = useCallback((routeId: string) => {
    setSelectedRouteId(routeId);
    setFocusedCheckpoint(null);
  }, []);

  const handleSwapLocations = () => {
    const prevOrig = origin;
    setOrigin(destination);
    setDestination(prevOrig);
  };

  const handleCorridorPreset = (orig: string, dest: string) => {
    setOrigin(orig);
    setDestination(dest);
    setForecastHour(0);
    runAnalysis({ orig, dest, keepSelection: false });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setForecastHour(0);
    runAnalysis({ keepSelection: false });
  };

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col lg:flex-row bg-[#051016]">
      {/* Left Dispatch & Route Intelligence Panel */}
      <aside className="w-full lg:w-[420px] xl:w-[440px] h-[48vh] lg:h-full shrink-0 atmospheric-panel radar-grid-bg border-b lg:border-b-0 lg:border-r border-slate-800/90 flex flex-col z-20">
        {/* Sticky Brand Header */}
        <header className="px-4 py-3 border-b border-slate-800/80 flex items-center justify-between bg-[#06141D]/90 backdrop-blur-md">
          <SpotterLogo />
          {analysis && (
            <div className="text-right">
              <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                <CheckCircle2 className="w-2.5 h-2.5" />
                {Math.round(analysis.meta.compute_ms)}ms
              </span>
              <span className="block text-[9px] font-mono text-slate-500 mt-0.5 truncate max-w-[135px]">
                {analysis.meta.weather_provider}
              </span>
            </div>
          )}
        </header>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4">
          <DispatchForm
            origin={origin}
            destination={destination}
            departureLocal={departureLocal}
            loadWeight={loadWeight}
            sampleInterval={sampleInterval}
            simulationPreset={simulationPreset}
            loading={loading}
            onOriginChange={setOrigin}
            onDestinationChange={setDestination}
            onSwapLocations={handleSwapLocations}
            onDepartureChange={setDepartureLocal}
            onLoadWeightChange={setLoadWeight}
            onSampleIntervalChange={setSampleInterval}
            onSimulationPresetChange={setSimulationPreset}
            onSelectCorridorPreset={handleCorridorPreset}
            onSubmit={handleSubmit}
          />

          {error && (
            <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/40 text-red-200 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Route Analysis Error</p>
                <p className="text-red-300/90 mt-0.5">{error}</p>
              </div>
            </div>
          )}

          {analysis?.meta.is_simulated && (
            <div className="px-3 py-2 rounded-lg bg-indigo-500/15 border border-indigo-400/35 text-indigo-200 text-[11px] flex items-center gap-2">
              <Info className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
              <span>
                Stress-test weather overlay active for Load/Risk rule verification. Switch to{' '}
                <b>Live Forecast</b> anytime.
              </span>
            </div>
          )}

          {analysis && (
            <>
              <RouteCardsPanel
                routes={analysis.routes}
                selectedRouteId={selectedRoute?.route_id || null}
                onSelectRoute={handleSelectRoute}
              />

              <CheckpointTimeline
                route={selectedRoute}
                activeCheckpointIdx={focusedCheckpoint?.index ?? null}
                onFocusCheckpoint={setFocusedCheckpoint}
              />
            </>
          )}
        </div>
      </aside>

      {/* Right Interactive Map & 0-48h Forecast Corridor Scrubber */}
      <main className="relative flex-1 h-[52vh] lg:h-full">
        <CorridorMap
          routes={analysis?.routes || []}
          selectedRouteId={selectedRoute?.route_id || null}
          heatmap={analysis?.corridor_heatmap || null}
          bounds={analysis?.meta.bounds || null}
          forecastHour={forecastHour}
          focusedCheckpoint={focusedCheckpoint}
          onSelectRoute={handleSelectRoute}
          onSelectCheckpoint={setFocusedCheckpoint}
          onOpenRulesModal={() => setRulesModalOpen(true)}
        />

        {/* Floating Bottom 0-48h Forecast Slider Dock */}
        <div className="pointer-events-none absolute bottom-4 left-3 right-12 z-10">
          <ForecastSliderDock
            heatmap={analysis?.corridor_heatmap || null}
            departureIso={analysis?.meta.departure_time || null}
            selectedRoute={selectedRoute}
            forecastHour={forecastHour}
            onForecastHourChange={setForecastHour}
          />
        </div>
      </main>

      <RiskRulesModal open={rulesModalOpen} onClose={() => setRulesModalOpen(false)} />
    </div>
  );
};

export default App;
