/**
 * QuantForge Phase 6.5 — Causal Moving Averages: SMA, EMA, WMA, VWMA.
 * All calculators return `null` strictly during warm-up and never look ahead.
 */

import {
  NumericRingBuffer,
  assertFiniteNumber,
  assertNonNegativeVolume,
  assertPositivePeriod,
  normalizeZero,
} from './validation.js';

/** Simple Moving Average over the last `period` values. */
export class SmaCalculator {
  private readonly window: NumericRingBuffer;

  constructor(public readonly period: number) {
    assertPositivePeriod(period, 'sma.period', 1);
    this.window = new NumericRingBuffer(period);
  }

  public update(value: number): number | null {
    assertFiniteNumber(value, 'sma.value');
    this.window.push(value);
    if (!this.window.isFull) return null;
    return normalizeZero(this.window.sum() / this.period);
  }

  public reset(): void {
    this.window.reset();
  }
}

/**
 * Standard Exponential Moving Average (alpha = 2 / (period + 1)),
 * seeded deterministically with the exact SMA of the first `period` observations.
 */
export class EmaCalculator {
  private readonly alpha: number;
  private readonly seedBuf: NumericRingBuffer;
  private ema: number | null = null;

  constructor(public readonly period: number) {
    assertPositivePeriod(period, 'ema.period', 1);
    this.alpha = 2 / (period + 1);
    this.seedBuf = new NumericRingBuffer(period);
  }

  public update(value: number): number | null {
    assertFiniteNumber(value, 'ema.value');
    if (this.ema === null) {
      this.seedBuf.push(value);
      if (!this.seedBuf.isFull) return null;
      this.ema = normalizeZero(this.seedBuf.sum() / this.period);
      return this.ema;
    }
    this.ema = normalizeZero(value * this.alpha + this.ema * (1 - this.alpha));
    return this.ema;
  }

  public get current(): number | null {
    return this.ema;
  }

  public reset(): void {
    this.seedBuf.reset();
    this.ema = null;
  }
}

/**
 * Linearly Weighted Moving Average (WMA): weights 1, 2, ..., period (newest gets highest weight).
 */
export class WmaCalculator {
  private readonly window: NumericRingBuffer;
  private readonly weightSum: number;

  constructor(public readonly period: number) {
    assertPositivePeriod(period, 'wma.period', 1);
    this.window = new NumericRingBuffer(period);
    this.weightSum = (period * (period + 1)) / 2;
  }

  public update(value: number): number | null {
    assertFiniteNumber(value, 'wma.value');
    this.window.push(value);
    if (!this.window.isFull) return null;

    let weightedSum = 0;
    for (let i = 0; i < this.period; i++) {
      weightedSum += this.window.at(i) * (i + 1);
    }
    return normalizeZero(weightedSum / this.weightSum);
  }

  public reset(): void {
    this.window.reset();
  }
}

/**
 * Volume-Weighted Moving Average (VWMA): sum(close_i * vol_i) / sum(vol_i).
 * Returns `null` during warm-up or when total volume over the window is 0.
 */
export class VwmaCalculator {
  private readonly pvWindow: NumericRingBuffer;
  private readonly volWindow: NumericRingBuffer;

  constructor(public readonly period: number) {
    assertPositivePeriod(period, 'vwma.period', 1);
    this.pvWindow = new NumericRingBuffer(period);
    this.volWindow = new NumericRingBuffer(period);
  }

  public update(close: number, volume: number): number | null {
    assertFiniteNumber(close, 'vwma.close');
    assertNonNegativeVolume(volume, 'vwma.volume');
    this.pvWindow.push(close * volume);
    this.volWindow.push(volume);
    if (!this.volWindow.isFull) return null;

    const totalVol = this.volWindow.sum();
    if (totalVol <= 0) return null;
    return normalizeZero(this.pvWindow.sum() / totalVol);
  }

  public reset(): void {
    this.pvWindow.reset();
    this.volWindow.reset();
  }
}
