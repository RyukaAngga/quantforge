/**
 * QuantForge Phase 6.5 — Causal Momentum Indicators:
 *  - RSI (Wilder's RMA smoothing)
 *  - Stochastic RSI (%K and %D)
 *  - MACD (EMA fast - EMA slow, EMA signal, histogram)
 *  - ROC (Rate of Change %)
 *  - CCI (Commodity Channel Index)
 *  - Williams %R
 */

import type { MacdValue, OhlcvBar, StochRsiValue } from '../types.js';
import { EmaCalculator, SmaCalculator } from './MovingAverages.js';
import {
  NumericRingBuffer,
  assertPositivePeriod,
  assertPositivePrice,
  normalizeZero,
} from './validation.js';

/** Wilder's Relative Strength Index (range [0, 100]). */
export class RsiCalculator {
  private prevClose: number | null = null;
  private gainCount = 0;
  private seedGainSum = 0;
  private seedLossSum = 0;
  private avgGain: number | null = null;
  private avgLoss: number | null = null;

  constructor(public readonly period: number) {
    assertPositivePeriod(period, 'rsi.period', 1);
  }

  public update(close: number): number | null {
    assertPositivePrice(close, 'rsi.close');
    if (this.prevClose === null) {
      this.prevClose = close;
      return null;
    }

    const delta = close - this.prevClose;
    this.prevClose = close;
    const gain = delta > 0 ? delta : 0;
    const loss = delta < 0 ? -delta : 0;

    if (this.avgGain === null || this.avgLoss === null) {
      this.seedGainSum += gain;
      this.seedLossSum += loss;
      this.gainCount++;
      if (this.gainCount < this.period) {
        return null;
      }
      this.avgGain = this.seedGainSum / this.period;
      this.avgLoss = this.seedLossSum / this.period;
    } else {
      this.avgGain = (this.avgGain * (this.period - 1) + gain) / this.period;
      this.avgLoss = (this.avgLoss * (this.period - 1) + loss) / this.period;
    }

    if (this.avgLoss === 0) {
      return this.avgGain === 0 ? 50 : 100;
    }
    const rs = this.avgGain / this.avgLoss;
    return normalizeZero(100 - 100 / (1 + rs));
  }

  public reset(): void {
    this.prevClose = null;
    this.gainCount = 0;
    this.seedGainSum = 0;
    this.seedLossSum = 0;
    this.avgGain = null;
    this.avgLoss = null;
  }
}

/**
 * Stochastic RSI (%K and %D in [0, 100]).
 * When RSI range in the lookback window is 0 (max === min), raw StochRSI is undefined (`null`)
 * rather than fabricating 0 or 100, and smoothing buffers wait cleanly.
 */
export class StochRsiCalculator {
  private readonly rsiWindow: NumericRingBuffer;
  private readonly kSma: SmaCalculator;
  private readonly dSma: SmaCalculator;

  constructor(
    public readonly stochPeriod: number,
    public readonly kSmooth: number,
    public readonly dSmooth: number,
  ) {
    assertPositivePeriod(stochPeriod, 'stochRsi.stochPeriod', 1);
    assertPositivePeriod(kSmooth, 'stochRsi.kSmooth', 1);
    assertPositivePeriod(dSmooth, 'stochRsi.dSmooth', 1);
    this.rsiWindow = new NumericRingBuffer(stochPeriod);
    this.kSma = new SmaCalculator(kSmooth);
    this.dSma = new SmaCalculator(dSmooth);
  }

  public updateFromRsi(rsi: number | null): StochRsiValue {
    if (rsi === null) {
      return { k: null, d: null };
    }
    this.rsiWindow.push(rsi);
    if (!this.rsiWindow.isFull) {
      return { k: null, d: null };
    }

    const minRsi = this.rsiWindow.min();
    const maxRsi = this.rsiWindow.max();
    const range = maxRsi - minRsi;
    if (range <= 0) {
      this.kSma.reset();
      this.dSma.reset();
      return { k: null, d: null };
    }

    const rawK = normalizeZero(((rsi - minRsi) / range) * 100);
    const k = this.kSma.update(rawK);
    const d = k !== null ? this.dSma.update(k) : null;
    return { k, d };
  }

  public reset(): void {
    this.rsiWindow.reset();
    this.kSma.reset();
    this.dSma.reset();
  }
}

/** Moving Average Convergence Divergence (MACD). */
export class MacdCalculator {
  private readonly fastEma: EmaCalculator;
  private readonly slowEma: EmaCalculator;
  private readonly signalEma: EmaCalculator;

  constructor(
    public readonly fastPeriod: number,
    public readonly slowPeriod: number,
    public readonly signalPeriod: number,
  ) {
    assertPositivePeriod(fastPeriod, 'macd.fastPeriod', 1);
    assertPositivePeriod(slowPeriod, 'macd.slowPeriod', 2);
    assertPositivePeriod(signalPeriod, 'macd.signalPeriod', 1);
    if (fastPeriod >= slowPeriod) {
      throw new Error(
        `INVALID_INDICATOR_PARAM: macd.fastPeriod (${fastPeriod}) must be < macd.slowPeriod (${slowPeriod})`,
      );
    }
    this.fastEma = new EmaCalculator(fastPeriod);
    this.slowEma = new EmaCalculator(slowPeriod);
    this.signalEma = new EmaCalculator(signalPeriod);
  }

  public update(close: number): MacdValue {
    assertPositivePrice(close, 'macd.close');
    const fast = this.fastEma.update(close);
    const slow = this.slowEma.update(close);
    if (fast === null || slow === null) {
      return { macd_line: null, signal_line: null, histogram: null };
    }

    const macdLine = normalizeZero(fast - slow);
    const signalLine = this.signalEma.update(macdLine);
    const histogram = signalLine !== null ? normalizeZero(macdLine - signalLine) : null;
    return { macd_line: macdLine, signal_line: signalLine, histogram };
  }

  public reset(): void {
    this.fastEma.reset();
    this.slowEma.reset();
    this.signalEma.reset();
  }
}

/** Rate of Change (%) over `period` bars: ((close_t - close_{t-N}) / close_{t-N}) * 100. */
export class RocCalculator {
  private readonly history: NumericRingBuffer;

  constructor(public readonly period: number) {
    assertPositivePeriod(period, 'roc.period', 1);
    this.history = new NumericRingBuffer(period + 1);
  }

  public update(close: number): number | null {
    assertPositivePrice(close, 'roc.close');
    this.history.push(close);
    if (!this.history.isFull) return null;
    const pastClose = this.history.oldest();
    return normalizeZero(((close - pastClose) / pastClose) * 100);
  }

  public reset(): void {
    this.history.reset();
  }
}

/** Commodity Channel Index (CCI) using typical price (H+L+C)/3 and Lambert's 0.015 constant. */
export class CciCalculator {
  private readonly tpWindow: NumericRingBuffer;

  constructor(public readonly period: number) {
    assertPositivePeriod(period, 'cci.period', 1);
    this.tpWindow = new NumericRingBuffer(period);
  }

  public update(bar: OhlcvBar): number | null {
    const tp = (bar.high + bar.low + bar.close) / 3;
    this.tpWindow.push(tp);
    if (!this.tpWindow.isFull) return null;

    const meanTp = this.tpWindow.sum() / this.period;
    let absDevSum = 0;
    for (let i = 0; i < this.period; i++) {
      absDevSum += Math.abs(this.tpWindow.at(i) - meanTp);
    }
    const meanDeviation = absDevSum / this.period;
    if (meanDeviation === 0) return 0;
    return normalizeZero((tp - meanTp) / (0.015 * meanDeviation));
  }

  public reset(): void {
    this.tpWindow.reset();
  }
}

/** Williams %R oscillator (range [-100, 0]). Returns `null` if highestHigh === lowestLow. */
export class WilliamsRCalculator {
  private readonly highWindow: NumericRingBuffer;
  private readonly lowWindow: NumericRingBuffer;

  constructor(public readonly period: number) {
    assertPositivePeriod(period, 'williamsR.period', 1);
    this.highWindow = new NumericRingBuffer(period);
    this.lowWindow = new NumericRingBuffer(period);
  }

  public update(bar: OhlcvBar): number | null {
    this.highWindow.push(bar.high);
    this.lowWindow.push(bar.low);
    if (!this.highWindow.isFull) return null;

    const hh = this.highWindow.max();
    const ll = this.lowWindow.min();
    const range = hh - ll;
    if (range <= 0) return null;
    return normalizeZero(((hh - bar.close) / range) * -100);
  }

  public reset(): void {
    this.highWindow.reset();
    this.lowWindow.reset();
  }
}
