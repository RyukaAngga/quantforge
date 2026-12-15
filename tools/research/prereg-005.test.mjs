import { describe, expect, it } from 'vitest';
import {
  PREREG005_ASSETS,
  auditDailyAssetBars,
  evaluatePrereg005Verdict,
  normalizeYahooDailyChart,
  runDailyCtaAsset,
} from './run-prereg-005.mjs';

describe('PREREG-005 — Global 14-Asset Daily CTA Protocol & Helpers', () => {
  it('enforces 100% unseen instrument universe (0 overlap with PREREG-004 / 004B / 11-asset discovery)', () => {
    const previouslyTouched = new Set([
      'BTCUSDT',
      'ETHUSDT',
      'BNBUSDT',
      'SOLUSDT',
      'LTCUSDT',
      'XRPUSDT',
      'ADAUSDT',
      'LINKUSDT',
      'PAXGUSDT',
      'XAUUSD',
      'EURUSD',
      'EURUSD=X',
    ]);
    expect(PREREG005_ASSETS.length).toBe(14);
    for (const a of PREREG005_ASSETS) {
      expect(previouslyTouched.has(a.id)).toBe(false);
    }
    expect(PREREG005_ASSETS.find((a) => a.id === 'BBCA.JK')?.maxGapDays).toBeGreaterThanOrEqual(12);
  });

  it('normalizes Yahoo daily bars with uniform adjclose dividend/split scaling and strict UTC cutoff', () => {
    const fakeChart = {
      chart: {
        result: [
          {
            timestamp: [
              Math.floor(Date.UTC(2021, 9, 12, 2, 0) / 1000),
              Math.floor(Date.UTC(2026, 11, 15, 2, 0) / 1000), // cutoff day should be dropped
            ],
            indicators: {
              quote: [{ open: [100, 120], high: [104, 125], low: [98, 118], close: [102, 121], volume: [5000, 10] }],
              adjclose: [{ adjclose: [51, 121] }], // 0.5x dividend/split ratio
            },
          },
        ],
      },
    };
    const norm = normalizeYahooDailyChart(fakeChart, { adjustDividend: true });
    expect(norm.length).toBe(1);
    expect(norm[0].o).toBeCloseTo(50, 8);
    expect(norm[0].h).toBeCloseTo(52, 8);
    expect(norm[0].l).toBeCloseTo(49, 8);
    expect(norm[0].c).toBeCloseTo(51, 8);

    const bars250 = Array.from({ length: 250 }, (_, i) => ({
      tMs: Date.UTC(2020, 0, 1) + i * 86_400_000,
      o: 100,
      h: 102,
      l: 99,
      c: 101,
      v: 10,
    }));
    expect(auditDailyAssetBars(bars250, 3).passed).toBe(true);
    bars250[10] = { ...bars250[10], tMs: bars250[9].tMs }; // duplicate
    expect(auditDailyAssetBars(bars250, 3).passed).toBe(false);
  });

  it('evaluates sequential decision gate & Turtle 20/10 CTA causality without look-ahead bias', () => {
    expect(
      evaluatePrereg005Verdict({
        isValid: false,
        tradeCount: 1000,
        meanVol10AllIn: 1.5,
        ci95LowVol10AllIn: 0.5,
        meanVol15AllIn: 1.2,
        placeboPct: 99,
      }),
    ).toBe('INVALID');
    expect(
      evaluatePrereg005Verdict({
        isValid: true,
        tradeCount: 499,
        meanVol10AllIn: 1.5,
        ci95LowVol10AllIn: 0.5,
        meanVol15AllIn: 1.2,
        placeboPct: 99,
      }),
    ).toBe('INCONCLUSIVE-N');
    expect(
      evaluatePrereg005Verdict({
        isValid: true,
        tradeCount: 600,
        meanVol10AllIn: 0.8,
        ci95LowVol10AllIn: 0.12,
        meanVol15AllIn: 0.6,
        placeboPct: 96.2,
      }),
    ).toBe('CONFIRMED');
    expect(
      evaluatePrereg005Verdict({
        isValid: true,
        tradeCount: 600,
        meanVol10AllIn: 0.4,
        ci95LowVol10AllIn: -0.05,
        meanVol15AllIn: 0.3,
        placeboPct: 97,
      }),
    ).toBe('INCONCLUSIVE-POSITIVE');

    // Causality: mutating bars strictly after index 45 must not affect any trade closing on or before bar 45
    const makeBars = (tailShift) =>
      Array.from({ length: 80 }, (_, i) => {
        const base =
          i < 30
            ? 100
            : i < 40
              ? 100 + (i - 29) * 3
              : i < 55
                ? 130 - (i - 39) * 4
                : 70 + (i - 54) * tailShift;
        return {
          tMs: Date.UTC(2022, 0, 1) + i * 86_400_000,
          o: base,
          h: base + 2,
          l: base - 1,
          c: base + 1,
          v: 1000,
        };
      });
    const meta = { id: 'TEST', assetClass: 'FOREX_MAJOR', feeBps: 1, slipBps: 0.8, carryBpsPerDay: 0.3, carryMode: 'ALL_POS' };
    const tA = runDailyCtaAsset({ assetMeta: meta, bars: makeBars(1), entryLen: 20, exitLen: 10 });
    const tB = runDailyCtaAsset({ assetMeta: meta, bars: makeBars(9), entryLen: 20, exitLen: 10 });
    expect(tA.length).toBeGreaterThan(0);
    expect(tA[0].entryP).toBe(tB[0].entryP);
    expect(tA[0].exitP).toBe(tB[0].exitP);
  });
});
