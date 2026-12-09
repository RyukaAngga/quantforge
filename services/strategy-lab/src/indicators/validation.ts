/**
 * QuantForge Phase 6.5 — Strict Input Validation & Deterministic Ring-Buffer Utilities.
 * Zero silent clamping, zero -0 leakage, zero floating-point drift on sliding windows.
 */

import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import type { OhlcvBar } from '../types.js';

export function normalizeZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

export function assertPositivePeriod(value: unknown, name: string, min = 1): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) {
    throw new Error(
      `INVALID_INDICATOR_PERIOD: ${name} must be an integer >= ${min} (received: ${String(value)})`,
    );
  }
  return value;
}

export function assertPositiveFiniteNumber(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(
      `INVALID_INDICATOR_PARAM: ${name} must be a positive finite number (received: ${String(value)})`,
    );
  }
  return value;
}

export function assertFiniteNumber(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(
      `INVALID_INDICATOR_INPUT: ${name} must be a finite number (received: ${String(value)})`,
    );
  }
  return value;
}

export function assertPositivePrice(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(
      `INVALID_CANDLE_PRICE: ${name} must be a positive finite number (received: ${String(value)})`,
    );
  }
  return value;
}

export function assertNonNegativeVolume(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(
      `INVALID_CANDLE_VOLUME: ${name} must be a non-negative finite number (received: ${String(value)})`,
    );
  }
  return value;
}

/**
 * Validates and converts a CanonicalCandleEvent into a strictly checked numeric OhlcvBar.
 * Enforces: open/high/low/close > 0 finite, low <= min(open, close) <= max(open, close) <= high,
 * volume >= 0 finite, end_time safe non-negative integer.
 */
export function parseAndValidateCandle(candle: CanonicalCandleEvent): OhlcvBar {
  const open = assertPositivePrice(Number(candle.open), 'candle.open');
  const high = assertPositivePrice(Number(candle.high), 'candle.high');
  const low = assertPositivePrice(Number(candle.low), 'candle.low');
  const close = assertPositivePrice(Number(candle.close), 'candle.close');
  const volRaw = typeof candle.volume === 'string' ? candle.volume.trim() : candle.volume;
  if (volRaw === '') {
    throw new Error('INVALID_CANDLE_VOLUME: candle.volume must not be empty or whitespace');
  }
  const volume = assertNonNegativeVolume(Number(volRaw), 'candle.volume');

  if (low > high || open < low || open > high || close < low || close > high) {
    throw new Error(
      `INVALID_CANDLE_OHLC_BOUNDS: inconsistent OHLC bounds (O=${open}, H=${high}, L=${low}, C=${close})`,
    );
  }

  const ts = candle.end_time;
  if (!Number.isSafeInteger(ts) || ts < 0) {
    throw new Error(
      `INVALID_CANDLE_TIMESTAMP: candle.end_time must be a non-negative safe integer (received: ${String(ts)})`,
    );
  }

  const startTs =
    Number.isSafeInteger(candle.start_time) && candle.start_time >= 0 && candle.start_time < ts
      ? candle.start_time
      : undefined;

  return { open, high, low, close, volume, timestamp_us: ts, start_time_us: startTs };
}

/**
 * Fixed-capacity numeric ring buffer with exact chronological iteration (oldest -> newest).
 * Recomputing sums over the small window eliminates floating-point cancellation drift
 * that occurs with naive running `sum += x - old` subtraction over 1M+ bars.
 */
export class NumericRingBuffer {
  private readonly buf: Float64Array;
  private head = 0;
  private count = 0;

  constructor(public readonly capacity: number) {
    assertPositivePeriod(capacity, 'capacity', 1);
    this.buf = new Float64Array(capacity);
  }

  public push(value: number): void {
    this.buf[this.head] = value;
    this.head = (this.head + 1) % this.capacity;
    if (this.count < this.capacity) {
      this.count++;
    }
  }

  public get length(): number {
    return this.count;
  }

  public get isFull(): boolean {
    return this.count === this.capacity;
  }

  /** Returns item at chronological offset `index` where 0 is oldest and length - 1 is newest. */
  public at(index: number): number {
    if (index < 0 || index >= this.count) {
      throw new RangeError(`NumericRingBuffer index ${index} out of bounds [0, ${this.count})`);
    }
    const start = this.count < this.capacity ? 0 : this.head;
    return this.buf[(start + index) % this.capacity];
  }

  public newest(): number {
    return this.at(this.count - 1);
  }

  public oldest(): number {
    return this.at(0);
  }

  public sum(): number {
    let s = 0;
    const start = this.count < this.capacity ? 0 : this.head;
    for (let i = 0; i < this.count; i++) {
      s += this.buf[(start + i) % this.capacity];
    }
    return s;
  }

  public max(): number {
    let m = -Infinity;
    const start = this.count < this.capacity ? 0 : this.head;
    for (let i = 0; i < this.count; i++) {
      const v = this.buf[(start + i) % this.capacity];
      if (v > m) m = v;
    }
    return m;
  }

  public min(): number {
    let m = Infinity;
    const start = this.count < this.capacity ? 0 : this.head;
    for (let i = 0; i < this.count; i++) {
      const v = this.buf[(start + i) % this.capacity];
      if (v < m) m = v;
    }
    return m;
  }

  public reset(): void {
    this.head = 0;
    this.count = 0;
  }
}
