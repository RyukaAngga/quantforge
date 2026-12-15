import { describe, it, expect } from 'vitest';
import {
  computeAtrSeries,
  runChandelierCtaAsset,
  computeRiskWeight,
  evaluatePrereg004Verdict,
  runVolParityPlacebo,
} from './run-prereg-004.mjs';

describe('PREREG-004 — Uncapped Chandelier Trailing CTA & Vol-Parity Sizing', () => {
  it('computes causal Wilder ATR(14) and riskWeight clamped at 2.0x', () => {
    expect(computeRiskWeight(100, 96)).toBeCloseTo(0.5, 10); // 4% stop -> 0.02/0.04 = 0.5x
    expect(computeRiskWeight(100, 99.5)).toBe(2.0); // 0.5% stop -> 4.0 -> clamped 2.0
    expect(computeRiskWeight(100, 99.9)).toBe(1.0); // <= 0.2% edge guard -> 1.0

    const bars = Array.from({ length: 20 }, (_, i) => ({
      tMs: Date.UTC(2020, 0, 1) + i * 14_400_000,
      o: 100 + i,
      h: 105 + i,
      l: 99 + i,
      c: 102 + i,
      v: 10,
    }));
    const atr = computeAtrSeries(bars, 14);
    expect(atr[13]).toBeNull();
    expect(atr[14]).toBeGreaterThan(0);
  });

  it('triggers LONG on 55-bar high breakout, applies worst-case gap-open stop, and deducts SHORT borrow drag', () => {
    const start = Date.UTC(2020, 0, 1);
    const bars = [];
    // 60 flat-range bars [99..101]
    for (let i = 0; i < 60; i++) {
      bars.push({ tMs: start + i * 14_400_000, o: 100, h: 101, l: 99, c: 100, v: 5 });
    }
    // Bar 60 closes at 105 (> highest_55=101) -> LONG entry at bar 61 open
    bars.push({ tMs: start + 60 * 14_400_000, o: 100, h: 106, l: 100, c: 105, v: 20 });
    // Bar 61 opens at 105, rallies to 112
    bars.push({ tMs: start + 61 * 14_400_000, o: 105, h: 112, l: 104, c: 111, v: 30 });
    // Bar 62 gaps below trailing stop -> fills at bar 62 open!
    bars.push({ tMs: start + 62 * 14_400_000, o: 90, h: 92, l: 89, c: 91, v: 40 });
    bars.push({ tMs: start + 63 * 14_400_000, o: 91, h: 92, l: 90, c: 91, v: 10 });

    const trades = runChandelierCtaAsset({
      asset: 'BTC/USDT',
      bars,
      entryLen: 55,
      atrStopMult: 2.0,
      chandelierMult: 3.0,
      shortBorrowBpsPerDay: 3.0,
    });
    expect(trades.length).toBeGreaterThanOrEqual(1);
    expect(trades[0].dir).toBe('LONG');
    expect(trades[0].entryP).toBe(105);
    expect(trades[0].exitP).toBe(90); // worst-case open gap fill, not stop price
    expect(trades[0].net10Vol).toBeLessThan(0);

    // Check SHORT borrow sensitivity decreases net10WithBorrow strictly below net10 for SHORTs
    const shortTrades = trades.filter((t) => t.dir === 'SHORT');
    for (const st of shortTrades) {
      expect(st.net10WithBorrow).toBeLessThan(st.net10);
    }
  });

  it('enforces PREREG-004 sequential decision matrix & deterministic placebo', () => {
    expect(
      evaluatePrereg004Verdict({
        isValid: true,
        tradeCount: 99,
        meanVol10: 0.5,
        ci95LowVol10: 0.1,
        meanVol15: 0.4,
        placeboPct: 99,
      }),
    ).toBe('INCONCLUSIVE-N');

    expect(
      evaluatePrereg004Verdict({
        isValid: true,
        tradeCount: 250,
        meanVol10: 0.4,
        ci95LowVol10: 0.05,
        meanVol15: 0.35,
        placeboPct: 96,
      }),
    ).toBe('CONFIRMED');

    expect(
      evaluatePrereg004Verdict({
        isValid: true,
        tradeCount: 250,
        meanVol10: -0.02,
        ci95LowVol10: -0.2,
        meanVol15: -0.05,
        placeboPct: 40,
      }),
    ).toBe('NOT CONFIRMED');

    const dummy = [
      { entryP: 100, exitP: 106, dir: 'LONG', riskWeight: 1.5, net10Vol: 0.08 },
      { entryP: 106, exitP: 100, dir: 'SHORT', riskWeight: 1.5, net10Vol: 0.08 },
    ];
    const p1 = runVolParityPlacebo(dummy, 500);
    const p2 = runVolParityPlacebo(dummy, 500);
    expect(p1.percentile).toBe(p2.percentile);
    expect(p1.mean_placebo_vol_pct).toBe(p2.mean_placebo_vol_pct);
  });
});
