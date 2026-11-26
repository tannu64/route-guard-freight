export type RiskLevel = 'Low' | 'Moderate' | 'High' | 'Severe' | 'No Travel';

export type SampleIntervalMiles = 10 | 25 | 50;

export type SimulationPreset =
  | 'live'
  | 'high_wind_jet'
  | 'winter_blizzard'
  | 'severe_rain_squall';

export type HeatmapMetricMode = 'risk' | 'wind' | 'rain' | 'snow' | 'off';

export interface PlaceSuggestion {
  place_id: string;
  description: string;
  main_text: string;
  secondary_text: string;
}

export interface Checkpoint {
  index: number;
  label: string;
  mile: number;
  segment_miles: number;
  lat: number;
  lng: number;
  eta: string;
  hours_from_departure: number;
  temp_f: number;
  wind_mph: number;
  wind_gust_mph: number;
  rain_in_hr: number;
  snow_in_hr: number;
  visibility_mi: number;
  condition: string;
  risk_level: RiskLevel;
  risk_score: number;
  wind_risk: RiskLevel;
  rain_risk: RiskLevel;
  snow_risk: RiskLevel;
  load_rule_triggered: string | null;
  primary_hazard: string;
  reasons: string[];
}

export interface RouteSummary {
  total_miles: number;
  duration_seconds: number;
  duration_minutes: number;
  low_miles: number;
  moderate_miles: number;
  high_miles: number;
  severe_miles: number;
  no_travel_miles: number;
  average_risk: number;
  peak_risk_level: RiskLevel;
  peak_risk_score: number;
  peak_wind_mph: number;
  peak_rain_in_hr: number;
  peak_snow_in_hr: number;
  load_rule_alerts: number;
  has_no_travel: boolean;
}

export interface RiskSegment {
  checkpoint_index: number;
  risk_level: RiskLevel;
  risk_score: number;
  coordinates: [number, number][];
}

export interface RouteOption {
  route_id: string;
  option_label: string;
  description: string;
  rank: number;
  is_recommended: boolean;
  recommendation_reason: string;
  origin_coords: { lat: number; lng: number };
  destination_coords: { lat: number; lng: number };
  departure_time: string;
  estimated_arrival: string;
  duration_seconds: number;
  distance_miles: number;
  geometry: {
    type: 'LineString';
    coordinates: [number, number][];
  };
  risk_segments: RiskSegment[];
  checkpoints: Checkpoint[];
  summary: RouteSummary;
}

export interface HourlyPeak {
  hour: number;
  timestamp: string;
  peak_wind_mph: number;
  peak_rain_in_hr: number;
  peak_snow_in_hr: number;
  peak_risk_score: number;
}

export interface CorridorHeatmap {
  points: [number, number, number][]; // [lng, lat, corridor_factor]
  frames: [number, number, number, number][][]; // 49 frames of [risk_intensity, wind_mph, rain_in, snow_in]
  hourly_peaks: HourlyPeak[];
}

export interface RouteAnalysisResponse {
  meta: {
    origin: string;
    destination: string;
    departure_time: string;
    load_weight_lbs: number;
    sample_interval_miles: SampleIntervalMiles;
    weather_provider: string;
    simulation_preset: SimulationPreset;
    is_simulated: boolean;
    compute_ms: number;
    bounds: [[number, number], [number, number]];
  };
  recommended_route_id: string | null;
  routes: RouteOption[];
  corridor_heatmap: CorridorHeatmap;
}

export interface RouteAnalysisRequest {
  origin: string;
  destination: string;
  departure_time: string;
  load_weight: number;
  sample_interval_miles: SampleIntervalMiles;
  simulation_preset?: SimulationPreset;
}
