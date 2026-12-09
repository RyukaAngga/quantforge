/**
 * QuantForge Phase 6.5 — Causal Institutional Volume & Liquidity Flow Indicators:
 *  - UTC Daily Session VWAP (resets deterministically on UTC 00:00 boundary)
 *  - Rolling VWAP (N-bar sliding volume-weighted typical price)
 *  - OBV (On-Balance Volume) + OBV EMA
 *  - MFI (Money Flow Index, volume-weighted RSI in [0, 100])
 *  - CMF (Chaikin Money Flow, accumulation/distribution in [-1, +1])
 */

import type {
  ObvValue,
  OhlcvBar,
  RollingVwapValue,
  SessionVwapValue,
} from '../types.js';
import { EmaCalculator } from './MovingAverages.js';
import {
  NumericRingBuffer,
  assertPositivePeriod,
  normalizeZero,
} from './validation.js';

const UTC_DAY_US = 86_400_000_000;

/** UTC Daily Anchored Session VWAP (resets cleanly at UTC 00:00:00.000000). */
export class SessionVwapCalculator {
  private currentDay: number | null = null;
  private cumTpVol = 0;
  private cumVol = 0;

  public update(bar: OhlcvBar): SessionVwapValue {
    const anchorTs = bar.start_time_us ?? bar.timestamp_us;
    const sessionDay = Math.floor(anchorTs / UTC_DAY_US);
    if (this.currentDay !== sessionDay) {
      this.currentDay = sessionDay;
      this.cumTpVol = 0;
      this.cumVol = 0;
    }

    const tp = (bar.high + bar.low + bar.close) / 3;
    this.cumTpVol += tp * bar.volume;
    this.cumVol += bar.volume;

    if (this.cumVol <= 0) {
      return {
        vwap: null,
        deviation_pct: null,
        cumulative_volume: 0,
        session_day_utc: sessionDay,
      };
    }

    const vwap = normalizeZero(this.cumTpVol / this.cumVol);
    const deviationPct = normalizeZero(((bar.close - vwap) / vwap) * 100);
    return {
      vwap,
      deviation_pct: deviationPct,
      cumulative_volume: normalizeZero(this.cumVol),
      session_day_utc: sessionDay,
    };
  }

  public reset(): void {
    this.currentDay = null;
    this.cumTpVol = 0;
    this.cumVol = 0;
  }
}

/** Rolling N-bar Volume-Weighted Average Price using typical price (H+L+C)/3. */
export class RollingVwapCalculator {
  private readonly tpVolWindow: NumericRingBuffer;
  private readonly volWindow: NumericRingBuffer;

  constructor(public readonly period: number) {
    assertPositivePeriod(period, 'rollingVwap.period', 1);
    this.tpVolWindow = new NumericRingBuffer(period);
    this.volWindow = new NumericRingBuffer(period);
  }

  public update(bar: OhlcvBar): RollingVwapValue {
    const tp = (bar.high + bar.low + bar.close) / 3;
    this.tpVolWindow.push(tp * bar.volume);
    this.volWindow.push(bar.volume);

    if (!this.volWindow.isFull) {
      return { vwap: null, deviation_pct: null };
    }

    const totalVol = this.volWindow.sum();
    if (totalVol <= 0) {
      return { vwap: null, deviation_pct: null };
    }

    const vwap = normalizeZero(this.tpVolWindow.sum() / totalVol);
    const deviationPct = normalizeZero(((bar.close - vwap) / vwap) * 100);
    return { vwap, deviation_pct: deviationPct };
  }

  public reset(): void {
    this.tpVolWindow.reset();
    this.volWindow.reset();
  }
}

/** On-Balance Volume (OBV) with smoothed EMA trend line. */
export class ObvCalculator {
  private prevClose: number | null = null;
  private obv = 0;
  private readonly obvEma: EmaCalculator;

  constructor(public readonly emaPeriod: number) {
    assertPositivePeriod(emaPeriod, 'obv.emaPeriod', 1);
    this.obvEma = new EmaCalculator(emaPeriod);
  }

  public update(bar: OhlcvBar): ObvValue {
    if (this.prevClose !== null) {
      if (bar.close > this.prevClose) {
        this.obv += bar.volume;
      } else if (bar.close < this.prevClose) {
        this.obv -= bar.volume;
      }
    }
    this.prevClose = bar.close;

    const currentObv = normalizeZero(this.obv);
    const ema = this.obvEma.update(currentObv);
    return { obv: currentObv, obv_ema: ema };
  }

  public reset(): void {
    this.prevClose = null;
    this.obv = 0;
    this.obvEma.reset();
  }
}

/** Money Flow Index (MFI, volume-weighted RSI in [0, 100]). */
export class MfiCalculator {
  private prevTp: number | null = null;
  private readonly posMfWindow: NumericRingBuffer;
  private readonly negMfWindow: NumericRingBuffer;

  constructor(public readonly period: number) {
    assertPositivePeriod(period, 'mfi.period', 1);
    this.posMfWindow = new NumericRingBuffer(period);
    this.negMfWindow = new NumericRingBuffer(period);
  }

  public update(bar: OhlcvBar): number | null {
    const tp = (bar.high + bar.low + bar.close) / 3;
    const rawMf = tp * bar.volume;

    if (this.prevTp === null) {
      this.prevTp = tp;
      return null;
    }

    if (tp > this.prevTp) {
      this.posMfWindow.push(rawMf);
      this.negMfWindow.push(0);
    } else if (tp < this.prevTp) {
      this.posMfWindow.push(0);
      this.negMfWindow.push(rawMf);
    } else {
      this.posMfWindow.push(0);
      this.negMfWindow.push(0);
    }
    this.prevTp = tp;

    if (!this.posMfWindow.isFull) return null;

    const posSum = this.posMfWindow.sum();
    const negSum = this.negMfWindow.sum();
    if (negSum === 0) {
      return posSum === 0 ? 50 : 100;
    }
    const moneyRatio = posSum / negSum;
    return normalizeZero(100 - 100 / (1 + moneyRatio));
  }

  public reset(): void {
    this.prevTp = null;
    this.posMfWindow.reset();
    this.negMfWindow.reset();
  }
}

/** Chaikin Money Flow (CMF, range [-1, +1]): sum(CLV * volume) / sum(volume). */
export class CmfCalculator {
  private readonly mfvWindow: NumericRingBuffer;
  private readonly volWindow: NumericRingBuffer;

  constructor(public readonly period: number) {
    assertPositivePeriod(period, 'cmf.period', 1);
    this.mfvWindow = new NumericRingBuffer(period);
    this.volWindow = new NumericRingBuffer(period);
  }

  public update(bar: OhlcvBar): number | null {
    const range = bar.high - bar.low;
    const mfm =
      range > 0 ? ((bar.close - bar.low) - (bar.high - bar.close)) / range : 0;
    const mfv = mfm * bar.volume;

    this.mfvWindow.push(mfv);
    this.volWindow.push(bar.volume);

    if (!this.volWindow.isFull) return null;

    const totalVol = this.volWindow.sum();
    if (totalVol <= 0) return null;
    return normalizeZero(this.mfvWindow.sum() / totalVol);
  }

  public reset(): void {
    this.mfvWindow.reset();
    this.volWindow.reset();
  }
}
