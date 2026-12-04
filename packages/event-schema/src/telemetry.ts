/**
 * QuantForge Infrastructure Telemetry Events
 * 
 * Separated from MarketDomain events (Trade, Candle).
 */

export interface HeartbeatEvent {
  event_id: string;
  provider: string;
  heartbeat_time: number; // UTC microseconds
  status: 'CONNECTED' | 'DISCONNECTED' | 'RECONNECTING' | 'HEALTHY';
  metadata?: Record<string, unknown>;
}

export interface PipelineLatencyLog {
  id?: string;
  event_id: string;
  component: string;
  event_type: string;
  /** Ingestion latency in microseconds: receive_time - event_time */
  ingestion_latency_us: number;
  /** Normalization latency in microseconds: process_time - receive_time */
  normalization_latency_us: number;
  /** Total pipeline latency in microseconds: process_time - event_time */
  total_latency_us: number;
  /** Record timestamp in UTC microseconds */
  recorded_at: number;
}

export interface SystemMetricEvent {
  metric_name: string;
  value: number;
  unit: string;
  tags?: Record<string, string>;
  timestamp: number; // UTC microseconds
}
