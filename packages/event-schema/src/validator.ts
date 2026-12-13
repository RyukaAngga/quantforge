import { z } from 'zod';
import { EventTimestamps } from './base.js';
import { CanonicalTradeEvent } from './trade.js';
import { CanonicalCandleEvent } from './candle.js';
import { PipelineLatencyLog } from './telemetry.js';

const decimalStringSchema = z.string().regex(
  /^(0|[1-9]\d*)(\.\d+)?$/,
  'Must be a valid positive or non-negative decimal string'
);

const positiveDecimalStringSchema = z.string().regex(
  /^(0|[1-9]\d*)(\.\d+)?$/,
  'Must be a valid positive decimal string'
).refine((val) => parseFloat(val) > 0, {
  message: 'Must be strictly greater than zero',
});

export const EventTimestampsSchema = z.object({
  event_time: z.number().int().nonnegative(),
  receive_time: z.number().int().nonnegative(),
  process_time: z.number().int().nonnegative(),
}).refine(
  (t) => t.event_time <= t.receive_time && t.receive_time <= t.process_time,
  {
    message: 'Timestamp invariant violated: required event_time <= receive_time <= process_time',
  }
);

export const BaseMarketEventSchema = z.object({
  event_id: z.string().min(1),
  provider: z.string().min(1),
  instrument: z.string().min(1),
  event_type: z.enum(['TRADE', 'CANDLE']),
  timestamps: EventTimestampsSchema,
  is_synthetic: z.boolean(),
  metadata: z.record(z.unknown()).optional(),
});

export const CanonicalTradeEventSchema = BaseMarketEventSchema.extend({
  event_type: z.literal('TRADE'),
  trade_id: z.string().min(1),
  price: positiveDecimalStringSchema,
  quantity: positiveDecimalStringSchema,
  quote_quantity: decimalStringSchema.optional(),
  side: z.enum(['BUY', 'SELL', 'UNKNOWN']),
  is_buyer_maker: z.boolean(),
});

export const CanonicalCandleEventSchema = BaseMarketEventSchema.extend({
  event_type: z.literal('CANDLE'),
  interval: z.string().min(1),
  start_time: z.number().int().nonnegative(),
  end_time: z.number().int().nonnegative(),
  open: positiveDecimalStringSchema,
  high: positiveDecimalStringSchema,
  low: positiveDecimalStringSchema,
  close: positiveDecimalStringSchema,
  volume: decimalStringSchema,
  quote_volume: decimalStringSchema,
  trade_count: z.number().int().nonnegative(),
  is_closed: z.boolean(),
  taker_buy_base_volume: decimalStringSchema.optional(),
  taker_buy_quote_volume: decimalStringSchema.optional(),
}).refine((c) => c.start_time < c.end_time, {
  message: 'Candle start_time must be strictly less than end_time',
});

export function validateTradeEvent(data: unknown): CanonicalTradeEvent {
  return CanonicalTradeEventSchema.parse(data) as CanonicalTradeEvent;
}

export function validateCandleEvent(data: unknown): CanonicalCandleEvent {
  return CanonicalCandleEventSchema.parse(data) as CanonicalCandleEvent;
}

export function safeValidateTradeEvent(data: unknown): { success: true; data: CanonicalTradeEvent } | { success: false; error: z.ZodError } {
  const result = CanonicalTradeEventSchema.safeParse(data);
  if (result.success) {
    return { success: true, data: result.data as CanonicalTradeEvent };
  }
  return { success: false, error: result.error };
}

export function safeValidateCandleEvent(data: unknown): { success: true; data: CanonicalCandleEvent } | { success: false; error: z.ZodError } {
  const result = CanonicalCandleEventSchema.safeParse(data);
  if (result.success) {
    return { success: true, data: result.data as CanonicalCandleEvent };
  }
  return { success: false, error: result.error };
}

export function calculateLatency(
  eventId: string,
  component: string,
  eventType: string,
  timestamps: EventTimestamps
): PipelineLatencyLog {
  const ingestion_latency_us = timestamps.receive_time - timestamps.event_time;
  const normalization_latency_us = timestamps.process_time - timestamps.receive_time;
  const total_latency_us = timestamps.process_time - timestamps.event_time;

  return {
    event_id: eventId,
    component,
    event_type: eventType,
    ingestion_latency_us,
    normalization_latency_us,
    total_latency_us,
    recorded_at: timestamps.process_time,
  };
}
