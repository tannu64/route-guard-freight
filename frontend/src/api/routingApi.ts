import type {
  PlaceSuggestion,
  RiskLevel,
  RouteAnalysisRequest,
  RouteAnalysisResponse,
} from '../types/routing';

const rawBase = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
const API_BASE = rawBase ? `${rawBase}/api` : '/api';

export async function analyzeTruckRoutes(
  payload: RouteAnalysisRequest,
  signal?: AbortSignal
): Promise<RouteAnalysisResponse> {
  const res = await fetch(`${API_BASE}/routes/analyze/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      (data && (data.error || data.detail)) ||
      `Route analysis failed with HTTP ${res.status}.`;
    throw new Error(message);
  }
  return data as RouteAnalysisResponse;
}

export async function fetchPlaceSuggestions(
  query: string,
  signal?: AbortSignal
): Promise<PlaceSuggestion[]> {
  if (query.trim().length < 2) return [];
  try {
    const res = await fetch(
      `${API_BASE}/places/autocomplete/?q=${encodeURIComponent(query.trim())}`,
      { signal }
    );
    if (!res.ok) return [];
    const data = await res.json();
    return (data.suggestions || []) as PlaceSuggestion[];
  } catch {
    return [];
  }
}

export const RISK_COLORS: Record<RiskLevel, string> = {
  Low: '#10b981',
  Moderate: '#eab308',
  High: '#f97316',
  Severe: '#ef4444',
  'No Travel': '#ec4899',
};

export const RISK_BADGE_CLASSES: Record<RiskLevel, string> = {
  Low: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
  Moderate: 'bg-yellow-500/15 text-yellow-300 border-yellow-500/35',
  High: 'bg-orange-500/15 text-orange-300 border-orange-500/35',
  Severe: 'bg-red-500/20 text-red-300 border-red-500/40',
  'No Travel': 'bg-pink-500/25 text-pink-200 border-pink-500/50 animate-pulse',
};

export function formatDuration(seconds: number): string {
  const totalMin = Math.round(seconds / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m}m`;
  return `${h}h ${m.toString().padStart(2, '0')}m`;
}

export function formatDateTimeShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}
