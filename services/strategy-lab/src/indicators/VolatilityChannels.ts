/**
 * QuantForge Phase 6.5 — Causal Volatility & Squeeze Indicators:
 *  - Bollinger Bands (middle, upper, lower, bandwidth BBW, %B)
 *  - ATR (Wilder's Average True Range)
 *  - Keltner Channels (EMA middle ± multiplier * ATR) + TTM Squeeze detection
 *  - Donchian Channels (N-bar highest high / lowest low breakout envelope)
 */

import type {
  BollingerBandsValue,
  DonchianChannelValue,
  KeltnerChannelValue,
  OhlcvBar,
} from '../types.js';
import { EmaCalculator } from './MovingAverages.js';
import {
  NumericRingBuffer,
  assertPositiveFiniteNumber,
  assertPositivePeriod,
  assertPositivePrice,
  normalizeZero,
} from './validation.js';

/** Bollinger Bands (SMA ± k * population standard deviation), BBW, and %B. */
export class BollingerBandsCalculator {
  private readonly closeWindow: NumericRingBuffer;

  constructor(
    public readonly period: number,
    public readonly stdMultiplier: number,
  ) {
    assertPositivePeriod(period, 'bollinger.period', 2);
    assertPositiveFiniteNumber(stdMultiplier, 'bollinger.stdMultiplier');
    this.closeWindow = new NumericRingBuffer(period);
  }

  public update(close: number): BollingerBandsValue | null {
    assertPositivePrice(close, 'bollinger.close');
    this.closeWindow.push(close);
    if (!this.closeWindow.isFull) return null;

    const middle = this.closeWindow.sum() / this.period;
    let sqDiffSum = 0;
    for (let i = 0; i < this.period; i++) {
      const diff = this.closeWindow.at(i) - middle;
      sqDiffSum += diff * diff;
    }
    const std = Math.sqrt(Math.max(0, sqDiffSum / this.period));
    const upper = normalizeZero(middle + this.stdMultiplier * std);
    const lower = normalizeZero(middle - this.stdMultiplier * std);
    const width = upper - lower;
    const bandwidth = normalizeZero(width / middle);
    const percentB = width > 0 ? normalizeZero((close - lower) / width) : null;

    return {
      middle: normalizeZero(middle),
      upper,
      lower,
      bandwidth,
      percent_b: percentB,
    };
  }

  public reset(): void {
    this.closeWindow.reset();
  }
}

/** Wilder's Average True Range (ATR). Ready once `period` candles have been observed. */
export class AtrCalculator {
  private prevClose: number | null = null;
  private count = 0;
  private seedTrSum = 0;
  private atr: number | null = null;

  constructor(public readonly period: number) {
    assertPositivePeriod(period, 'atr.period', 1);
  }

  public update(bar: OhlcvBar): number | null {
    const tr =
      this.prevClose === null
        ? bar.high - bar.low
        : Math.max(
            bar.high - bar.low,
            Math.abs(bar.high - this.prevClose),
            Math.abs(bar.low - this.prevClose),
          );
    this.prevClose = bar.close;

    if (this.atr === null) {
      this.seedTrSum += tr;
      this.count++;
      if (this.count < this.period) {
        return null;
      }
      this.atr = normalizeZero(this.seedTrSum / this.period);
      return this.atr;
    }

    this.atr = normalizeZero((this.atr * (this.period - 1) + tr) / this.period);
    return this.atr;
  }

  public get current(): number | null {
    return this.atr;
  }

  public reset(): void {
    this.prevClose = null;
    this.count = 0;
    this.seedTrSum = 0;
    this.atr = null;
  }
}

/** Keltner Channels: EMA(close, emaPeriod) ± atrMultiplier * ATR(atrPeriod). */
export class KeltnerChannelCalculator {
  private readonly ema: EmaCalculator;
  private readonly atr: AtrCalculator;

  constructor(
    public readonly emaPeriod: number,
    public readonly atrPeriod: number,
    public readonly atrMultiplier: number,
  ) {
    assertPositivePeriod(emaPeriod, 'keltner.emaPeriod', 1);
    assertPositivePeriod(atrPeriod, 'keltner.atrPeriod', 1);
    assertPositiveFiniteNumber(atrMultiplier, 'keltner.atrMultiplier');
    this.ema = new EmaCalculator(emaPeriod);
    this.atr = new AtrCalculator(atrPeriod);
  }

  public update(bar: OhlcvBar): KeltnerChannelValue | null {
    const mid = this.ema.update(bar.close);
    const atrVal = this.atr.update(bar);
    if (mid === null || atrVal === null) return null;

    const offset = this.atrMultiplier * atrVal;
    return {
      middle: normalizeZero(mid),
      upper: normalizeZero(mid + offset),
      lower: normalizeZero(mid - offset),
    };
  }

  public reset(): void {
    this.ema.reset();
    this.atr.reset();
  }
}

/**
 * TTM Squeeze regime detector: returns `true` when Bollinger Bands lie strictly inside
 * Keltner Channels (volatility compression), `false` otherwise, or `null` during warm-up.
 */
export function detectTtmSqueeze(
  bb: BollingerBandsValue | null,
  kc: KeltnerChannelValue | null,
): boolean | null {
  if (bb === null || kc === null) return null;
  return bb.upper < kc.upper && bb.lower > kc.lower;
}

/** Donchian Channels (N-bar highest high, lowest low, midpoint, and relative width). */
export class DonchianChannelCalculator {
  private readonly highWindow: NumericRingBuffer;
  private readonly lowWindow: NumericRingBuffer;

  constructor(public readonly period: number) {
    assertPositivePeriod(period, 'donchian.period', 1);
    this.highWindow = new NumericRingBuffer(period);
    this.lowWindow = new NumericRingBuffer(period);
  }

  public update(bar: OhlcvBar): DonchianChannelValue | null {
    this.highWindow.push(bar.high);
    this.lowWindow.push(bar.low);
    if (!this.highWindow.isFull) return null;

    const upper = normalizeZero(this.highWindow.max());
    const lower = normalizeZero(this.lowWindow.min());
    const middle = normalizeZero((upper + lower) / 2);
    const widthPct = normalizeZero((upper - lower) / middle);
    return { upper, lower, middle, width_pct: widthPct };
  }

  public reset(): void {
    this.highWindow.reset();
    this.lowWindow.reset();
  }
}
