/**
 * QuantForge Phase 6.5 — Causal Trend Strength & Market Structure Indicators:
 *  - DMI / ADX (Wilder's Directional Movement Index & Average Directional Index)
 *  - Supertrend (ATR-based dynamic trailing trend flip)
 *  - Ichimoku Cloud (STRICTLY CAUSAL: exposes the active cloud at bar t computed from
 *    bars <= t - displacement; NEVER projects or peeks into future bars)
 */

import type {
  CloudPosition,
  DmiAdxValue,
  IchimokuValue,
  OhlcvBar,
  SupertrendValue,
} from '../types.js';
import { AtrCalculator } from './VolatilityChannels.js';
import {
  NumericRingBuffer,
  assertPositiveFiniteNumber,
  assertPositivePeriod,
  normalizeZero,
} from './validation.js';

/** Wilder's Directional Movement Index (+DI, -DI, DX, ADX). */
export class DmiAdxCalculator {
  private prevHigh: number | null = null;
  private prevLow: number | null = null;
  private prevClose: number | null = null;

  private deltaCount = 0;
  private seedTrSum = 0;
  private seedPlusDmSum = 0;
  private seedMinusDmSum = 0;

  private smoothTr: number | null = null;
  private smoothPlusDm: number | null = null;
  private smoothMinusDm: number | null = null;

  private dxCount = 0;
  private seedDxSum = 0;
  private adx: number | null = null;

  constructor(public readonly period: number) {
    assertPositivePeriod(period, 'adx.period', 2);
  }

  public update(bar: OhlcvBar): DmiAdxValue {
    if (this.prevHigh === null || this.prevLow === null || this.prevClose === null) {
      this.prevHigh = bar.high;
      this.prevLow = bar.low;
      this.prevClose = bar.close;
      return { plus_di: null, minus_di: null, dx: null, adx: null };
    }

    const upMove = bar.high - this.prevHigh;
    const downMove = this.prevLow - bar.low;
    const plusDm = upMove > downMove && upMove > 0 ? upMove : 0;
    const minusDm = downMove > upMove && downMove > 0 ? downMove : 0;
    const tr = Math.max(
      bar.high - bar.low,
      Math.abs(bar.high - this.prevClose),
      Math.abs(bar.low - this.prevClose),
    );

    this.prevHigh = bar.high;
    this.prevLow = bar.low;
    this.prevClose = bar.close;

    if (
      this.smoothTr === null ||
      this.smoothPlusDm === null ||
      this.smoothMinusDm === null
    ) {
      this.seedTrSum += tr;
      this.seedPlusDmSum += plusDm;
      this.seedMinusDmSum += minusDm;
      this.deltaCount++;
      if (this.deltaCount < this.period) {
        return { plus_di: null, minus_di: null, dx: null, adx: null };
      }
      this.smoothTr = this.seedTrSum;
      this.smoothPlusDm = this.seedPlusDmSum;
      this.smoothMinusDm = this.seedMinusDmSum;
    } else {
      this.smoothTr = this.smoothTr - this.smoothTr / this.period + tr;
      this.smoothPlusDm = this.smoothPlusDm - this.smoothPlusDm / this.period + plusDm;
      this.smoothMinusDm = this.smoothMinusDm - this.smoothMinusDm / this.period + minusDm;
    }

    const plusDi =
      this.smoothTr > 0 ? normalizeZero((100 * this.smoothPlusDm) / this.smoothTr) : 0;
    const minusDi =
      this.smoothTr > 0 ? normalizeZero((100 * this.smoothMinusDm) / this.smoothTr) : 0;
    const diSum = plusDi + minusDi;
    const dx = diSum > 0 ? normalizeZero((100 * Math.abs(plusDi - minusDi)) / diSum) : 0;

    if (this.adx === null) {
      this.seedDxSum += dx;
      this.dxCount++;
      if (this.dxCount === this.period) {
        this.adx = normalizeZero(this.seedDxSum / this.period);
      }
    } else {
      this.adx = normalizeZero((this.adx * (this.period - 1) + dx) / this.period);
    }

    return {
      plus_di: plusDi,
      minus_di: minusDi,
      dx,
      adx: this.adx,
    };
  }

  public reset(): void {
    this.prevHigh = null;
    this.prevLow = null;
    this.prevClose = null;
    this.deltaCount = 0;
    this.seedTrSum = 0;
    this.seedPlusDmSum = 0;
    this.seedMinusDmSum = 0;
    this.smoothTr = null;
    this.smoothPlusDm = null;
    this.smoothMinusDm = null;
    this.dxCount = 0;
    this.seedDxSum = 0;
    this.adx = null;
  }
}

/** ATR-based Supertrend trailing trend-following band. */
export class SupertrendCalculator {
  private readonly atr: AtrCalculator;
  private prevFinalUpper: number | null = null;
  private prevFinalLower: number | null = null;
  private prevClose: number | null = null;
  private prevDirection: 1 | -1 | null = null;

  constructor(
    public readonly atrPeriod: number,
    public readonly multiplier: number,
  ) {
    assertPositivePeriod(atrPeriod, 'supertrend.atrPeriod', 1);
    assertPositiveFiniteNumber(multiplier, 'supertrend.multiplier');
    this.atr = new AtrCalculator(atrPeriod);
  }

  public update(bar: OhlcvBar): SupertrendValue | null {
    const atrVal = this.atr.update(bar);
    if (atrVal === null) {
      this.prevClose = bar.close;
      return null;
    }

    const hl2 = (bar.high + bar.low) / 2;
    const basicUpper = hl2 + this.multiplier * atrVal;
    const basicLower = hl2 - this.multiplier * atrVal;

    let finalUpper: number;
    let finalLower: number;
    let direction: 1 | -1;

    if (
      this.prevFinalUpper === null ||
      this.prevFinalLower === null ||
      this.prevDirection === null ||
      this.prevClose === null
    ) {
      finalUpper = basicUpper;
      finalLower = basicLower;
      direction = bar.close >= hl2 ? 1 : -1;
    } else {
      finalUpper =
        basicUpper < this.prevFinalUpper || this.prevClose > this.prevFinalUpper
          ? basicUpper
          : this.prevFinalUpper;
      finalLower =
        basicLower > this.prevFinalLower || this.prevClose < this.prevFinalLower
          ? basicLower
          : this.prevFinalLower;

      if (this.prevDirection === 1) {
        direction = bar.close < finalLower ? -1 : 1;
      } else {
        direction = bar.close > finalUpper ? 1 : -1;
      }
    }

    this.prevFinalUpper = finalUpper;
    this.prevFinalLower = finalLower;
    this.prevDirection = direction;
    this.prevClose = bar.close;

    const value = direction === 1 ? finalLower : finalUpper;
    return {
      value: normalizeZero(value),
      direction,
      upper_band: normalizeZero(finalUpper),
      lower_band: normalizeZero(finalLower),
    };
  }

  public reset(): void {
    this.atr.reset();
    this.prevFinalUpper = null;
    this.prevFinalLower = null;
    this.prevClose = null;
    this.prevDirection = null;
  }
}

/**
 * Strictly Causal Ichimoku Cloud Calculator.
 * Senkou Span A & B at bar t are read from the delayed ring buffer (computed `displacement`
 * bars earlier) so they represent the exact active Kumo cloud at bar t with ZERO look-ahead.
 */
export class IchimokuCalculator {
  private readonly tenkanHigh: NumericRingBuffer;
  private readonly tenkanLow: NumericRingBuffer;
  private readonly kijunHigh: NumericRingBuffer;
  private readonly kijunLow: NumericRingBuffer;
  private readonly senkouBHigh: NumericRingBuffer;
  private readonly senkouBLow: NumericRingBuffer;

  private readonly spanAHistory: (number | null)[] = [];
  private readonly spanBHistory: (number | null)[] = [];

  constructor(
    public readonly tenkanPeriod: number,
    public readonly kijunPeriod: number,
    public readonly senkouBPeriod: number,
    public readonly displacement: number,
  ) {
    assertPositivePeriod(tenkanPeriod, 'ichimoku.tenkanPeriod', 1);
    assertPositivePeriod(kijunPeriod, 'ichimoku.kijunPeriod', 1);
    assertPositivePeriod(senkouBPeriod, 'ichimoku.senkouBPeriod', 1);
    assertPositivePeriod(displacement, 'ichimoku.displacement', 1);

    this.tenkanHigh = new NumericRingBuffer(tenkanPeriod);
    this.tenkanLow = new NumericRingBuffer(tenkanPeriod);
    this.kijunHigh = new NumericRingBuffer(kijunPeriod);
    this.kijunLow = new NumericRingBuffer(kijunPeriod);
    this.senkouBHigh = new NumericRingBuffer(senkouBPeriod);
    this.senkouBLow = new NumericRingBuffer(senkouBPeriod);
  }

  public update(bar: OhlcvBar): IchimokuValue {
    this.tenkanHigh.push(bar.high);
    this.tenkanLow.push(bar.low);
    this.kijunHigh.push(bar.high);
    this.kijunLow.push(bar.low);
    this.senkouBHigh.push(bar.high);
    this.senkouBLow.push(bar.low);

    const tenkan = this.tenkanHigh.isFull
      ? normalizeZero((this.tenkanHigh.max() + this.tenkanLow.min()) / 2)
      : null;
    const kijun = this.kijunHigh.isFull
      ? normalizeZero((this.kijunHigh.max() + this.kijunLow.min()) / 2)
      : null;

    const rawSpanA =
      tenkan !== null && kijun !== null ? normalizeZero((tenkan + kijun) / 2) : null;
    const rawSpanB = this.senkouBHigh.isFull
      ? normalizeZero((this.senkouBHigh.max() + this.senkouBLow.min()) / 2)
      : null;

    this.spanAHistory.push(rawSpanA);
    this.spanBHistory.push(rawSpanB);

    const maxLen = this.displacement + 1;
    if (this.spanAHistory.length > maxLen) {
      this.spanAHistory.shift();
      this.spanBHistory.shift();
    }

    const activeSpanA =
      this.spanAHistory.length === maxLen ? this.spanAHistory[0] : null;
    const activeSpanB =
      this.spanBHistory.length === maxLen ? this.spanBHistory[0] : null;

    let cloudBullish: boolean | null = null;
    let priceVsCloud: CloudPosition | null = null;
    if (activeSpanA !== null && activeSpanB !== null) {
      cloudBullish = activeSpanA > activeSpanB;
      const cloudTop = Math.max(activeSpanA, activeSpanB);
      const cloudBottom = Math.min(activeSpanA, activeSpanB);
      if (bar.close > cloudTop) {
        priceVsCloud = 'ABOVE';
      } else if (bar.close < cloudBottom) {
        priceVsCloud = 'BELOW';
      } else {
        priceVsCloud = 'INSIDE';
      }
    }

    return {
      tenkan_sen: tenkan,
      kijun_sen: kijun,
      senkou_span_a_current: activeSpanA,
      senkou_span_b_current: activeSpanB,
      cloud_bullish: cloudBullish,
      price_vs_cloud: priceVsCloud,
    };
  }

  public reset(): void {
    this.tenkanHigh.reset();
    this.tenkanLow.reset();
    this.kijunHigh.reset();
    this.kijunLow.reset();
    this.senkouBHigh.reset();
    this.senkouBLow.reset();
    this.spanAHistory.length = 0;
    this.spanBHistory.length = 0;
  }
}
