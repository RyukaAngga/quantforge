import { describe, it, expect } from 'vitest';
import {
  EventTimestampsSchema,
  calculateLatency,
} from '../../packages/event-schema/src/index.js';

describe('Timestamp Vector & Latency Invariants', () => {
  it('accepts strictly ordered microsecond timestamps', () => {
    const timestamps = {
      event_time: 1700000000000000,
      receive_time: 1700000000000500, // +500 us
      process_time: 1700000000000750, // +250 us
    };

    const parsed = EventTimestampsSchema.parse(timestamps);
    expect(parsed.event_time).toBe(1700000000000000);
    expect(parsed.receive_time).toBeGreaterThanOrEqual(parsed.event_time);
    expect(parsed.process_time).toBeGreaterThanOrEqual(parsed.receive_time);
  });

  it('rejects timestamps where receive_time is before event_time (clock causality violation)', () => {
    const inverted = {
      event_time: 1700000000000500,
      receive_time: 1700000000000200, // Invalid: earlier than event
      process_time: 1700000000000600,
    };

    const result = EventTimestampsSchema.safeParse(inverted);
    expect(result.success).toBe(false);
  });

  it('rejects timestamps where process_time is before receive_time', () => {
    const inverted = {
      event_time: 1700000000000100,
      receive_time: 1700000000000500,
      process_time: 1700000000000400, // Invalid: earlier than receive
    };

    const result = EventTimestampsSchema.safeParse(inverted);
    expect(result.success).toBe(false);
  });

  it('correctly calculates ingestion and normalization latency in microseconds', () => {
    const timestamps = {
      event_time: 1700000000000000,
      receive_time: 1700000000000450,
      process_time: 1700000000000600,
    };

    const log = calculateLatency('evt_123', 'normalizer', 'TRADE', timestamps);
    expect(log.ingestion_latency_us).toBe(450);
    expect(log.normalization_latency_us).toBe(150);
    expect(log.total_latency_us).toBe(600);
    expect(log.recorded_at).toBe(1700000000000600);
  });
});
