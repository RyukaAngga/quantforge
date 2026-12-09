/**
 * QuantForge Phase 6.5 (Bagian 1 — 50% Pertama)
 * Causal Technical Indicator Engine Verification Suite (19 Indicators)
 *
 * Covers:
 *  1. Analytical known-value tests for all 19 indicators across 5 modules:
 *     - Moving Averages : SMA, EMA, WMA, VWMA
 *     - Momentum        : RSI, Stochastic RSI, MACD, ROC, CCI, Williams %R
 *     - Volatility      : Bollinger Bands (BB/BBW/%B), ATR (+ ATR%), Keltner + TTM Squeeze, Donchian
 *     - Trend Structure : DMI/ADX, Supertrend, Ichimoku Cloud (strictly causal)
 *     - Volume Flow     : UTC Session VWAP (day-reset), Rolling VWAP, OBV (+ OBV EMA), MFI, CMF
 *  2. Warm-up boundaries, flat-price/zero-volume guards, and strict input/config error throwing.
 *  3. Zero-leakage future-mutation invariance across all 19 indicators.
 *  4. Stream vs batch bit-identical SHA-256 parity, deep immutability, and partition switch reset.
 *  5. Static boundary audit (zero Date.now/new Date/Math.random/localeCompare/network/AI/exchange SDKs).
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import { canonicalSerialize, sha256Hex } from '@quantforge/signal-engine';
import {
  AtrCalculator,
  BollingerBandsCalculator,
  CciCalculator,
  CmfCalculator,
  DEFAULT_INDICATOR_CONFIG_PAYLOAD,
  DmiAdxCalculator,
  DonchianChannelCalculator,
  EmaCalculator,
  IchimokuCalculator,
  KeltnerChannelCalculator,
  MacdCalculator,
  MfiCalculator,
  ObvCalculator,
  RocCalculator,
  RollingVwapCalculator,
  RsiCalculator,
  SessionVwapCalculator,
  SmaCalculator,
  StochRsiCalculator,
  SupertrendCalculator,
  TechnicalIndicatorEngine,
  VwmaCalculator,
  WilliamsRCalculator,
  WmaCalculator,
  createIndicatorConfig,
  detectTtmSqueeze,
} from '@quantforge/strategy-lab';
import type { OhlcvBar } from '@quantforge/strategy-lab';

const MINUTE_US = 60_000_000;
const UTC_DAY_US = 86_400_000_000;
const BASE_TS_US = 1_704_067_200_000_000; // 2024-01-01T00:00:00Z exact

function makeCandle(
  idx: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number,
  opts?: {
    instrument?: string;
    interval?: string;
    is_closed?: boolean;
    end_time?: number;
  },
): CanonicalCandleEvent {
  const startTime = (opts?.end_time ?? BASE_TS_US + (idx + 1) * MINUTE_US) - MINUTE_US;
  const endTime = opts?.end_time ?? BASE_TS_US + (idx + 1) * MINUTE_US;
  return {
    event_id: `c-${idx}`,
    event_type: 'CANDLE',
    provider: 'mock',
    instrument: opts?.instrument ?? 'BTC-USDT',
    interval: opts?.interval ?? '1m',
    start_time: startTime,
    end_time: endTime,
    open: open.toFixed(6),
    high: high.toFixed(6),
    low: low.toFixed(6),
    close: close.toFixed(6),
    volume: volume.toFixed(6),
    quote_volume: (close * volume).toFixed(6),
    trade_count: 10,
    is_closed: opts?.is_closed ?? true,
    timestamps: {
      event_time: endTime,
      ingest_time: endTime,
      receive_time: endTime,
    },
  };
}

function makeBar(
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number,
  timestamp_us = BASE_TS_US + MINUTE_US,
): OhlcvBar {
  return { open, high, low, close, volume, timestamp_us };
}

/** Deterministic synthetic OHLCV series with trending, sideways, and reversing regimes. */
function generateDeterministicCandles(count: number): CanonicalCandleEvent[] {
  const candles: CanonicalCandleEvent[] = [];
  let price = 100.0;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.13) * 1.4 + Math.cos(i * 0.045) * 0.9;
    const regimeDrift = i < 90 ? 0.18 : i < 160 ? -0.22 : 0.14;
    const open = price;
    const close = Math.max(10, open + regimeDrift + wave * 0.35);
    const spread = 0.6 + (i % 5) * 0.25;
    const high = Math.max(open, close) + spread;
    const low = Math.max(1, Math.min(open, close) - spread * 0.85);
    const volume = 50 + ((i * 37) % 150) + Math.abs(close - open) * 20;
    candles.push(makeCandle(i, open, high, low, close, volume));
    price = close;
  }
  return candles;
}

describe('Phase 6.5 (Bagian 1) — Causal Technical Indicator Engine (19 Indicators)', () => {
  it('1. Moving Averages (SMA, EMA, WMA, VWMA): exact known values, warm-up, and zero-volume guard', () => {
    const sma = new SmaCalculator(3);
    expect(sma.update(10)).toBeNull();
    expect(sma.update(20)).toBeNull();
    expect(sma.update(30)).toBeCloseTo(20, 12);
    expect(sma.update(40)).toBeCloseTo(30, 12);

    const ema = new EmaCalculator(3); // alpha = 2/(3+1) = 0.5
    expect(ema.update(10)).toBeNull();
    expect(ema.update(20)).toBeNull();
    expect(ema.update(30)).toBeCloseTo(20, 12); // SMA seed
    expect(ema.update(40)).toBeCloseTo(30, 12); // 40*0.5 + 20*0.5 = 30
    expect(ema.update(50)).toBeCloseTo(40, 12); // 50*0.5 + 30*0.5 = 40

    const wma = new WmaCalculator(3); // weights 1, 2, 3 (sum=6)
    expect(wma.update(10)).toBeNull();
    expect(wma.update(20)).toBeNull();
    expect(wma.update(30)).toBeCloseTo((10 * 1 + 20 * 2 + 30 * 3) / 6, 12); // 140/6

    const vwma = new VwmaCalculator(3);
    expect(vwma.update(10, 1)).toBeNull();
    expect(vwma.update(20, 2)).toBeNull();
    expect(vwma.update(30, 7)).toBeCloseTo((10 * 1 + 20 * 2 + 30 * 7) / 10, 12); // 26.0

    const zeroVolVwma = new VwmaCalculator(2);
    expect(zeroVolVwma.update(100, 0)).toBeNull();
    expect(zeroVolVwma.update(105, 0)).toBeNull();
  });

  it('2. Momentum Indicators (RSI, StochRSI, MACD, ROC, CCI, Williams %R): analytical values & edge guards', () => {
    // RSI: strictly rising closes -> 100; strictly flat -> 50
    const rsiUp = new RsiCalculator(3);
    expect(rsiUp.update(10)).toBeNull();
    expect(rsiUp.update(11)).toBeNull();
    expect(rsiUp.update(12)).toBeNull();
    expect(rsiUp.update(13)).toBe(100);

    const rsiFlat = new RsiCalculator(2);
    expect(rsiFlat.update(50)).toBeNull();
    expect(rsiFlat.update(50)).toBeNull();
    expect(rsiFlat.update(50)).toBe(50);

    // RSI mixed exact Wilder seed: deltas +2, -1, +3 => avgGain = 5/3, avgLoss = 1/3, RS = 5 => RSI = 100 - 100/6 = 83.3333...
    const rsiMix = new RsiCalculator(3);
    rsiMix.update(100);
    rsiMix.update(102);
    rsiMix.update(101);
    const rsiSeed = rsiMix.update(104)!;
    expect(rsiSeed).toBeCloseTo(100 - 100 / 6, 10);

    // StochRSI: flat RSI window -> null; varying RSI window -> exact [0, 100]
    const stoch = new StochRsiCalculator(3, 2, 2);
    expect(stoch.updateFromRsi(50)).toEqual({ k: null, d: null });
    expect(stoch.updateFromRsi(50)).toEqual({ k: null, d: null });
    expect(stoch.updateFromRsi(50)).toEqual({ k: null, d: null }); // range = 0 -> null
    const st1 = stoch.updateFromRsi(80); // window [50, 50, 80] => rawK = 100 (1st K sample)
    expect(st1.k).toBeNull();
    const st2 = stoch.updateFromRsi(65); // window [50, 80, 65] => rawK = 50; k = mean(100,50)=75
    expect(st2.k).toBeCloseTo(75, 10);
    expect(st2.d).toBeNull();
    const st3 = stoch.updateFromRsi(50); // window [80, 65, 50] => rawK = 0; k = mean(50,0)=25; d = mean(75,25)=50
    expect(st3.k).toBeCloseTo(25, 10);
    expect(st3.d).toBeCloseTo(50, 10);

    // MACD(2, 4, 2) exact verification against standalone EMAs
    const macd = new MacdCalculator(2, 4, 2);
    const e2 = new EmaCalculator(2);
    const e4 = new EmaCalculator(4);
    const eSig = new EmaCalculator(2);
    for (const c of [10, 12, 14, 16, 18, 17, 19]) {
      const m = macd.update(c);
      const f = e2.update(c);
      const s = e4.update(c);
      if (f !== null && s !== null) {
        const expectedMacd = f - s;
        const expectedSig = eSig.update(expectedMacd);
        expect(m.macd_line).toBeCloseTo(expectedMacd, 12);
        if (expectedSig !== null) {
          expect(m.signal_line).toBeCloseTo(expectedSig, 12);
          expect(m.histogram).toBeCloseTo(expectedMacd - expectedSig, 12);
        } else {
          expect(m.signal_line).toBeNull();
          expect(m.histogram).toBeNull();
        }
      } else {
        expect(m.macd_line).toBeNull();
      }
    }

    // ROC(2): 100 -> 110 -> 125 => (125-100)/100 * 100 = 25%
    const roc = new RocCalculator(2);
    expect(roc.update(100)).toBeNull();
    expect(roc.update(110)).toBeNull();
    expect(roc.update(125)).toBeCloseTo(25, 12);

    // CCI(3): flat -> 0; known varying bars -> exact Lambert formula
    const cci = new CciCalculator(3);
    cci.update(makeBar(10, 10, 10, 10, 1));
    cci.update(makeBar(10, 10, 10, 10, 1));
    expect(cci.update(makeBar(10, 10, 10, 10, 1))).toBe(0);
    // Push tp=13 => window [10, 10, 13], mean=11, meanDev=(1+1+2)/3=4/3 => (13-11)/(0.015*4/3)=100
    expect(cci.update(makeBar(13, 13, 13, 13, 1))).toBeCloseTo(100, 10);

    // Williams %R(3): HH=20, LL=10, close=17.5 => (20-17.5)/10 * -100 = -25
    const wr = new WilliamsRCalculator(3);
    expect(wr.update(makeBar(12, 15, 10, 12, 1))).toBeNull();
    expect(wr.update(makeBar(14, 20, 13, 16, 1))).toBeNull();
    expect(wr.update(makeBar(16, 19, 15, 17.5, 1))).toBeCloseTo(-25, 12);
    // Flat range -> null
    const wrFlat = new WilliamsRCalculator(2);
    wrFlat.update(makeBar(10, 10, 10, 10, 1));
    expect(wrFlat.update(makeBar(10, 10, 10, 10, 1))).toBeNull();
  });

  it('3. Volatility & Squeeze (Bollinger BB/BBW/%B, ATR, Keltner + TTM Squeeze, Donchian)', () => {
    // Bollinger(3, 2): [10, 20, 30] => mean=20, popStd=sqrt(200/3)
    const bb = new BollingerBandsCalculator(3, 2);
    expect(bb.update(10)).toBeNull();
    expect(bb.update(20)).toBeNull();
    const bbVal = bb.update(30)!;
    const expectedStd = Math.sqrt(200 / 3);
    expect(bbVal.middle).toBeCloseTo(20, 12);
    expect(bbVal.upper).toBeCloseTo(20 + 2 * expectedStd, 12);
    expect(bbVal.lower).toBeCloseTo(20 - 2 * expectedStd, 12);
    expect(bbVal.bandwidth).toBeCloseTo((4 * expectedStd) / 20, 12);
    expect(bbVal.percent_b).toBeCloseTo((30 - bbVal.lower) / (bbVal.upper - bbVal.lower), 12);

    // Flat Bollinger: bandwidth = 0, percent_b = null
    const bbFlat = new BollingerBandsCalculator(2, 2);
    bbFlat.update(100);
    const flatVal = bbFlat.update(100)!;
    expect(flatVal.bandwidth).toBe(0);
    expect(flatVal.percent_b).toBeNull();

    // ATR(2): bar0 TR=4, bar1 gap up high=18, low=15, prevClose=12 => TR=max(3,6,3)=6 => seed ATR=5
    const atr = new AtrCalculator(2);
    expect(atr.update(makeBar(10, 14, 10, 12, 10))).toBeNull();
    expect(atr.update(makeBar(16, 18, 15, 17, 10))).toBeCloseTo(5, 12);
    // bar2 TR=2 => Wilder (5*1 + 2)/2 = 3.5
    expect(atr.update(makeBar(17, 18, 16, 17, 10))).toBeCloseTo(3.5, 12);

    // Keltner + TTM Squeeze: tight close range with wide intrabar wicks => BB inside KC => squeeze ON
    const bbSq = new BollingerBandsCalculator(3, 2);
    const kcSq = new KeltnerChannelCalculator(3, 3, 2.0);
    let lastBb = null;
    let lastKc = null;
    for (let i = 0; i < 4; i++) {
      const bar = makeBar(100, 110, 90, 100 + (i % 2) * 0.1, 10);
      lastBb = bbSq.update(bar.close);
      lastKc = kcSq.update(bar);
    }
    expect(detectTtmSqueeze(lastBb, lastKc)).toBe(true);
    // Expansion: sharp close jump makes BB wider than KC (with tight multiplier 0.5)
    const kcTight = new KeltnerChannelCalculator(3, 3, 0.2);
    const bbExp = new BollingerBandsCalculator(3, 2);
    let expBb = null;
    let expKc = null;
    for (const c of [100, 100, 130]) {
      const bar = makeBar(c, c + 0.5, c - 0.5, c, 10);
      expBb = bbExp.update(bar.close);
      expKc = kcTight.update(bar);
    }
    expect(detectTtmSqueeze(expBb, expKc)).toBe(false);

    // Donchian(3)
    const don = new DonchianChannelCalculator(3);
    expect(don.update(makeBar(10, 12, 9, 11, 1))).toBeNull();
    expect(don.update(makeBar(11, 15, 10, 14, 1))).toBeNull();
    const dVal = don.update(makeBar(14, 14, 8, 10, 1))!;
    expect(dVal.upper).toBe(15);
    expect(dVal.lower).toBe(8);
    expect(dVal.middle).toBe(11.5);
    expect(dVal.width_pct).toBeCloseTo(7 / 11.5, 12);
  });

  it('4. Trend Structure (DMI/ADX, Supertrend, Strictly Causal Ichimoku Cloud)', () => {
    // DMI/ADX: steady uptrend => +DI = 100, -DI = 0, DX = 100, ADX = 100
    const adx = new DmiAdxCalculator(3);
    let lastDmi = adx.update(makeBar(100, 102, 99, 101, 10));
    expect(lastDmi.plus_di).toBeNull();
    for (let i = 1; i <= 6; i++) {
      const p = 100 + i * 5;
      lastDmi = adx.update(makeBar(p - 2, p + 2, p - 3, p + 1, 10));
    }
    expect(lastDmi.plus_di!).toBeGreaterThan(80);
    expect(lastDmi.minus_di!).toBe(0);
    expect(lastDmi.dx!).toBeCloseTo(100, 10);
    expect(lastDmi.adx!).toBeCloseTo(100, 10);

    // Supertrend: uptrend (+1) then sharp crash flips to downtrend (-1), then recovery flips to +1
    const st = new SupertrendCalculator(3, 1.5);
    const dirs: number[] = [];
    const prices = [100, 102, 105, 109, 114, 120, 95, 85, 78, 105, 125, 140];
    for (const p of prices) {
      const val = st.update(makeBar(p, p + 2, p - 2, p, 10));
      if (val !== null) dirs.push(val.direction);
    }
    expect(dirs[0]).toBe(1);
    expect(dirs).toContain(-1);
    expect(dirs[dirs.length - 1]).toBe(1);

    // Strictly Causal Ichimoku (tenkan=2, kijun=4, senkouB=6, displacement=3)
    // Active cloud at bar t must equal raw Span A/B computed at bar t - 3 (ZERO future look-ahead!)
    const ichi = new IchimokuCalculator(2, 4, 6, 3);
    const bars = Array.from({ length: 12 }, (_, i) =>
      makeBar(100 + i * 2, 102 + i * 2, 99 + i * 2, 101 + i * 2, 10),
    );
    const out = bars.map((b) => ichi.update(b));

    // At bar 5 (0-indexed), tenkan & kijun are ready, rawSpanB is ready for first time (6 bars),
    // but active cloud is displaced by 3 => senkou_span_b_current stays null until bar 5 + 3 = 8!
    expect(out[5].tenkan_sen).not.toBeNull();
    expect(out[5].kijun_sen).not.toBeNull();
    expect(out[5].senkou_span_b_current).toBeNull();
    expect(out[7].senkou_span_b_current).toBeNull();

    // At bar 8, active cloud comes from bar 5 (t - 3)
    const rawSpanAAt5 = (out[5].tenkan_sen! + out[5].kijun_sen!) / 2;
    const high0to5 = Math.max(...bars.slice(0, 6).map((b) => b.high));
    const low0to5 = Math.min(...bars.slice(0, 6).map((b) => b.low));
    const rawSpanBAt5 = (high0to5 + low0to5) / 2;

    expect(out[8].senkou_span_a_current).toBeCloseTo(rawSpanAAt5, 12);
    expect(out[8].senkou_span_b_current).toBeCloseTo(rawSpanBAt5, 12);
    expect(out[8].cloud_bullish).toBe(rawSpanAAt5 > rawSpanBAt5);
    expect(out[8].price_vs_cloud).toBe('ABOVE');
  });

  it('5. Institutional Volume Flow (UTC Session VWAP with day reset, Rolling VWAP, OBV, MFI, CMF)', () => {
    // UTC Session VWAP: accumulates within day 0, resets cleanly at day 1 UTC 00:00
    const svwap = new SessionVwapCalculator();
    const d0a = svwap.update(makeBar(100, 103, 97, 100, 10, BASE_TS_US + MINUTE_US)); // tp=100, v=10
    expect(d0a.vwap).toBeCloseTo(100, 12);
    expect(d0a.deviation_pct).toBe(0);
    const d0b = svwap.update(makeBar(110, 113, 107, 110, 30, BASE_TS_US + 2 * MINUTE_US)); // tp=110, v=30 => (1000+3300)/40 = 107.5
    expect(d0b.vwap).toBeCloseTo(107.5, 12);
    expect(d0b.cumulative_volume).toBeCloseTo(40, 12);

    // Next UTC day boundary => MUST reset cumulative volume & VWAP
    const d1 = svwap.update(makeBar(200, 203, 197, 200, 5, BASE_TS_US + UTC_DAY_US + MINUTE_US));
    expect(d1.session_day_utc).toBe(d0b.session_day_utc + 1);
    expect(d1.vwap).toBeCloseTo(200, 12);
    expect(d1.cumulative_volume).toBeCloseTo(5, 12);

    // Rolling VWAP(2)
    const rvwap = new RollingVwapCalculator(2);
    expect(rvwap.update(makeBar(100, 100, 100, 100, 10)).vwap).toBeNull();
    const rv2 = rvwap.update(makeBar(120, 120, 120, 120, 30)); // (1000+3600)/40 = 115
    expect(rv2.vwap).toBeCloseTo(115, 12);
    expect(rv2.deviation_pct).toBeCloseTo(((120 - 115) / 115) * 100, 10);

    // OBV + OBV EMA(2)
    const obv = new ObvCalculator(2);
    expect(obv.update(makeBar(10, 10, 10, 10, 100))).toEqual({ obv: 0, obv_ema: null });
    expect(obv.update(makeBar(10, 12, 10, 12, 50))).toEqual({ obv: 50, obv_ema: 25 });
    const obv3 = obv.update(makeBar(12, 12, 11, 11, 20));
    expect(obv3.obv).toBe(30);
    expect(obv3.obv_ema).toBeCloseTo(30 * (2 / 3) + 25 * (1 / 3), 12);

    // MFI(2): positive flow followed by negative flow
    const mfi = new MfiCalculator(2);
    expect(mfi.update(makeBar(10, 10, 10, 10, 10))).toBeNull(); // tp=10
    expect(mfi.update(makeBar(12, 12, 12, 12, 10))).toBeNull(); // tp=12 > 10 => pos=120
    // tp=11 < 12 => neg=110 => MR = 120/110 => MFI = 100 - 100/(1 + 120/110) = 120/230 * 100
    expect(mfi.update(makeBar(11, 11, 11, 11, 10))).toBeCloseTo((120 / 230) * 100, 10);

    // CMF(2): close at high => MFM = +1 => CMF = +1; close at low => MFM = -1 => CMF = -1
    const cmfPos = new CmfCalculator(2);
    expect(cmfPos.update(makeBar(10, 12, 8, 12, 50))).toBeNull();
    expect(cmfPos.update(makeBar(12, 15, 10, 15, 50))).toBeCloseTo(1, 12);

    const cmfNeg = new CmfCalculator(2);
    cmfNeg.update(makeBar(10, 12, 8, 8, 50));
    expect(cmfNeg.update(makeBar(10, 12, 8, 8, 50))).toBeCloseTo(-1, 12);
  });

  it('6. Strict Config Validation, Hash Sensitivity, and Candle Input Error Guards', () => {
    const defaultCfg = createIndicatorConfig();
    expect(defaultCfg.indicator_config_hash).toMatch(/^[a-f0-9]{64}$/);

    // Every single parameter mutation must change indicator_config_hash
    const mutated = createIndicatorConfig({ rsi_period: DEFAULT_INDICATOR_CONFIG_PAYLOAD.rsi_period + 1 });
    expect(mutated.indicator_config_hash).not.toBe(defaultCfg.indicator_config_hash);

    // Invalid config throws explicitly (no silent clamping)
    expect(() => createIndicatorConfig({ rsi_period: 0 })).toThrow(/INVALID_INDICATOR_PERIOD/);
    expect(() => createIndicatorConfig({ bb_period: 1 })).toThrow(/INVALID_INDICATOR_PERIOD/);
    expect(() => createIndicatorConfig({ bb_std_multiplier: -1 })).toThrow(/INVALID_INDICATOR_PARAM/);
    expect(() => createIndicatorConfig({ macd_fast_period: 26, macd_slow_period: 12 })).toThrow(
      /INVALID_INDICATOR_PARAM/,
    );

    const engine = new TechnicalIndicatorEngine();
    // Unfinalized candle rejected
    expect(() =>
      engine.update(makeCandle(0, 100, 101, 99, 100, 10, { is_closed: false })),
    ).toThrow(/UNFINALIZED_CANDLE/);

    // Non-positive or NaN price rejected
    expect(() =>
      engine.update(makeCandle(0, 0, 101, 0, 100, 10)),
    ).toThrow(/INVALID_CANDLE_PRICE/);

    // Inconsistent OHLC bounds (low > high) rejected
    expect(() =>
      engine.update(makeCandle(0, 100, 95, 105, 100, 10)),
    ).toThrow(/INVALID_CANDLE_OHLC_BOUNDS/);

    // Negative volume rejected
    expect(() =>
      engine.update(makeCandle(0, 100, 101, 99, 100, -5)),
    ).toThrow(/INVALID_CANDLE_VOLUME/);

    // Non-monotonic timestamp within same partition rejected
    const e2 = new TechnicalIndicatorEngine();
    e2.update(makeCandle(5, 100, 101, 99, 100, 10));
    expect(() => e2.update(makeCandle(4, 100, 101, 99, 100, 10))).toThrow(
      /NON_MONOTONIC_CANDLE_TIMESTAMP/,
    );
  });

  it('7. Zero-Leakage Future-Mutation Invariance across ALL 19 Indicators + Stream/Batch Parity & Partition Reset', () => {
    const baseCandles = generateDeterministicCandles(260);
    const mutatedCandles = baseCandles.map((c, idx) =>
      idx >= 150
        ? makeCandle(
            idx,
            Number(c.open) * 5.0,
            Number(c.high) * 8.0,
            Number(c.low) * 2.0,
            Number(c.close) * 6.5,
            Number(c.volume) * 50.0,
          )
        : c,
    );

    const engineA = new TechnicalIndicatorEngine();
    const engineB = new TechnicalIndicatorEngine();
    const snapA = engineA.computeBatch(baseCandles);
    const snapB = engineB.computeBatch(mutatedCandles);

    // Prefix [0..149] MUST be 100% bit-identical despite massive future mutation at [150..259]
    const prefixHashA = sha256Hex(canonicalSerialize(snapA.slice(0, 150)));
    const prefixHashB = sha256Hex(canonicalSerialize(snapB.slice(0, 150)));
    expect(prefixHashA).toBe(prefixHashB);

    // At bar 259 (after all warmups including EMA-200 & Ichimoku 52+26), ALL 19 indicator groups are non-null
    const last = snapA[259];
    expect(last.sma_fast).not.toBeNull();
    expect(last.sma_slow).not.toBeNull();
    expect(last.ema_fast).not.toBeNull();
    expect(last.ema_mid).not.toBeNull();
    expect(last.ema_slow).not.toBeNull();
    expect(last.ema_trend).not.toBeNull();
    expect(last.wma).not.toBeNull();
    expect(last.vwma).not.toBeNull();
    expect(last.rsi).not.toBeNull();
    expect(last.stoch_rsi.k).not.toBeNull();
    expect(last.stoch_rsi.d).not.toBeNull();
    expect(last.macd.histogram).not.toBeNull();
    expect(last.roc).not.toBeNull();
    expect(last.cci).not.toBeNull();
    expect(last.williams_r).not.toBeNull();
    expect(last.bollinger).not.toBeNull();
    expect(last.atr).not.toBeNull();
    expect(last.atr_pct).not.toBeNull();
    expect(last.keltner).not.toBeNull();
    expect(last.ttm_squeeze_on).not.toBeNull();
    expect(last.donchian).not.toBeNull();
    expect(last.dmi_adx.adx).not.toBeNull();
    expect(last.supertrend).not.toBeNull();
    expect(last.ichimoku.senkou_span_a_current).not.toBeNull();
    expect(last.ichimoku.senkou_span_b_current).not.toBeNull();
    expect(last.ichimoku.price_vs_cloud).not.toBeNull();
    expect(last.session_vwap.vwap).not.toBeNull();
    expect(last.rolling_vwap.vwap).not.toBeNull();
    expect(last.obv.obv_ema).not.toBeNull();
    expect(last.mfi).not.toBeNull();
    expect(last.cmf).not.toBeNull();

    // Deep immutability check
    expect(Object.isFrozen(last)).toBe(true);
    expect(Object.isFrozen(last.bollinger)).toBe(true);
    expect(Object.isFrozen(last.ichimoku)).toBe(true);
    expect(Object.isFrozen(last.session_vwap)).toBe(true);

    // Stream vs Batch bit-identical SHA-256 parity
    const streamEngine = new TechnicalIndicatorEngine();
    const streamed = baseCandles.map((c, i) => streamEngine.update(c, i));
    expect(sha256Hex(canonicalSerialize(streamed))).toBe(sha256Hex(canonicalSerialize(snapA)));

    // Partition switch reset: feeding ETH-USDT after BTC-USDT resets warm-up cleanly
    const ethCandle = makeCandle(0, 2000, 2010, 1990, 2005, 100, { instrument: 'ETH-USDT' });
    const ethSnap = streamEngine.update(ethCandle);
    expect(ethSnap.instrument).toBe('ETH-USDT');
    expect(ethSnap.candle_index).toBe(0);
    expect(ethSnap.sma_fast).toBeNull();
    expect(ethSnap.obv.obv).toBe(0);
  });

  it('8. Static Boundary Audit: zero wall-clock, Math.random, localeCompare, or forbidden SDK/network imports in strategy-lab', () => {
    const srcDir = resolve(process.cwd(), 'services/strategy-lab/src');
    const tsFiles: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (full.endsWith('.ts')) tsFiles.push(full);
      }
    };
    walk(srcDir);
    expect(tsFiles.length).toBeGreaterThanOrEqual(8);

    const forbiddenPatterns: readonly { name: string; regex: RegExp }[] = [
      { name: 'Date.now()', regex: /\bDate\.now\s*\(/ },
      { name: 'new Date()', regex: /\bnew\s+Date\b/ },
      { name: 'Math.random()', regex: /\bMath\.random\s*\(/ },
      { name: 'localeCompare()', regex: /\.localeCompare\s*\(/ },
      { name: 'network/fetch/http', regex: /\b(fetch\s*\(|node:http|node:https|node:net|node:tls|node:dns|WebSocket)\b/ },
      { name: 'exchange/AI SDKs', regex: /\b(openai|anthropic|@google\/genai|ccxt|binance-api)\b/i },
    ];

    for (const file of tsFiles) {
      const content = readFileSync(file, 'utf8');
      for (const rule of forbiddenPatterns) {
        expect(rule.regex.test(content), `Forbidden "${rule.name}" found in ${file}`).toBe(false);
      }
    }
  });
});
