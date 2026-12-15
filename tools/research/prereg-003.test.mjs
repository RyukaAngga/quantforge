import { describe, it, expect } from 'vitest';
import {
  parseHistDataM1CsvText,
  aggregateHistDataM1To4h,
  auditHistDataQuality,
  auditHistDataQualityPrereg003B,
  cleanAndSortHistDataM1Rows,
  format4hCandlesToCsv,
} from './histdata-m1-adapter.mjs';
import {
  getSwapRateBpsForTimestamp,
  evaluateSequentialVerdict,
  runRandomDirectionPlacebo,
} from './run-prereg-003.mjs';

describe('PREREG-003 Section 8 — HistData Generic ASCII M1 Adapter & Aggregator', () => {
  it('converts EST (UTC-5 without DST) to UTC and aligns 4h buckets across year boundary', () => {
    const sample = [
      '20211231 185900;1828.100;1828.500;1827.900;1828.200;0', // 2021-12-31 23:59 UTC -> bucket 20:00 UTC
      '20211231 190000;1828.200;1829.000;1828.000;1828.800;0', // 2022-01-01 00:00 UTC -> bucket 00:00 UTC (year boundary!)
      '20211231 190100;1828.800;1829.400;1828.700;1829.100;0', // 2022-01-01 00:01 UTC -> same bucket 00:00 UTC
    ].join('\n');

    const parsed = parseHistDataM1CsvText(sample);
    expect(parsed.duplicates).toBe(0);
    expect(parsed.nonMonotonic).toBe(0);
    expect(parsed.rows.length).toBe(3);
    expect(new Date(parsed.rows[0].tMs).toISOString()).toBe('2021-12-31T23:59:00.000Z');
    expect(new Date(parsed.rows[1].tMs).toISOString()).toBe('2022-01-01T00:00:00.000Z');

    const bars4h = aggregateHistDataM1To4h(parsed.rows, { symbol: 'XAU/USD', decimals: 3 });
    expect(bars4h.length).toBe(2);
    expect(new Date(bars4h[0].start_time / 1000).toISOString()).toBe('2021-12-31T20:00:00.000Z');
    expect(new Date(bars4h[1].start_time / 1000).toISOString()).toBe('2022-01-01T00:00:00.000Z');
    // Partial bars & volume=0 preserved
    expect(bars4h[0].trade_count).toBe(1);
    expect(bars4h[1].trade_count).toBe(2);
    expect(bars4h[1].open).toBe('1828.200');
    expect(bars4h[1].high).toBe('1829.400');
    expect(bars4h[1].low).toBe('1828.000');
    expect(bars4h[1].close).toBe('1829.100');
    expect(bars4h[1].volume).toBe('0.00000000');

    const csvOut = format4hCandlesToCsv(bars4h, 3);
    expect(csvOut.trim().split('\n').length).toBe(2);
  });

  it('detects duplicate and non-monotonic timestamps accurately', () => {
    const sample = [
      '20220103 000000;1828.100;1828.500;1827.900;1828.200;0',
      '20220103 000000;1828.200;1828.600;1828.000;1828.300;0', // duplicate
      '20220103 000200;1828.300;1828.700;1828.100;1828.400;0',
      '20220103 000100;1828.400;1828.800;1828.200;1828.500;0', // non-monotonic
    ].join('\n');

    const parsed = parseHistDataM1CsvText(sample);
    expect(parsed.duplicates).toBe(1);
    expect(parsed.nonMonotonic).toBe(1);
  });

  it('audits weekend & Dec 25 / Jan 1 holiday gaps cleanly while flagging >8h weekday gaps', () => {
    // Friday 2022-01-07 20:00 UTC -> Sunday 2022-01-09 20:00 UTC (weekend gap = allowed)
    // Monday 2022-01-10 00:00 UTC -> Monday 2022-01-10 16:00 UTC (16h weekday gap = violation!)
    const FOUR_H_US = 14_400_000_000;
    const mkBar = (iso, m1Count = 240) => {
      const s = Date.parse(iso) * 1000;
      return {
        start_time: s,
        end_time: s + FOUR_H_US,
        trade_count: m1Count,
      };
    };
    const cleanBars = [
      mkBar('2022-01-07T16:00:00Z'),
      mkBar('2022-01-07T20:00:00Z'),
      mkBar('2022-01-09T20:00:00Z'),
      mkBar('2022-01-10T00:00:00Z'),
    ];
    const cleanAudit = auditHistDataQuality({
      bars4h: cleanBars,
      totalM1: 960,
      duplicates: 0,
      nonMonotonic: 0,
    });
    expect(cleanAudit.passed).toBe(true);
    expect(cleanAudit.weekday_gaps_over_8h).toBe(0);

    const badBars = [
      ...cleanBars,
      mkBar('2022-01-10T16:00:00Z'), // 16h weekday gap > 8h
    ];
    const badAudit = auditHistDataQuality({
      bars4h: badBars,
      totalM1: 1200,
      duplicates: 0,
      nonMonotonic: 0,
    });
    expect(badAudit.passed).toBe(false);
    expect(badAudit.weekday_gaps_over_8h).toBe(1);
  });

  it('PREREG-003B: deterministically sorts/deduplicates M1 (last-write-wins) and exempts Good Friday while flagging >12h unscheduled gaps', () => {
    const messy = [
      { tMs: 2000, o: 1, h: 2, l: 1, c: 2 },
      { tMs: 1000, o: 3, h: 4, l: 3, c: 3.5 },
      { tMs: 1000, o: 3, h: 4.5, l: 3, c: 4.2 }, // duplicate -> last-write-wins
    ];
    const clean = cleanAndSortHistDataM1Rows(messy);
    expect(clean.length).toBe(2);
    expect(clean[0].tMs).toBe(1000);
    expect(clean[0].c).toBe(4.2);
    expect(clean[1].tMs).toBe(2000);

    const FOUR_H_US = 14_400_000_000;
    const mkBar = (iso) => {
      const s = Date.parse(iso) * 1000;
      return { start_time: s, end_time: s + FOUR_H_US, trade_count: 240 };
    };
    // Good Friday 2014-04-18 (20h holiday closure -> exempt under PREREG-003B)
    const gfBars = [mkBar('2014-04-17T20:00:00Z'), mkBar('2014-04-18T20:00:00Z')];
    const gfAudit = auditHistDataQualityPrereg003B({
      bars4h: gfBars,
      totalM1: 10_000,
      duplicates: 5, // 0.05% <= 0.10%
      nonMonotonic: 4,
    });
    expect(gfAudit.passed).toBe(true);

    // Random Wednesday 16h unscheduled gap -> FAIL
    const badBars = [mkBar('2014-03-12T00:00:00Z'), mkBar('2014-03-12T20:00:00Z')];
    const badAudit = auditHistDataQualityPrereg003B({
      bars4h: badBars,
      totalM1: 10_000,
      duplicates: 0,
      nonMonotonic: 0,
    });
    expect(badAudit.passed).toBe(false);
    expect(badAudit.unscheduled_weekday_gaps_over_12h).toBe(1);
  });
});

describe('PREREG-003 Section 3-5 — Era Swaps, Placebo, & Sequential Verdict', () => {
  it('computes primary (0.50 bps) vs era-specific swap rates (0.25 / 0.40 bps)', () => {
    expect(getSwapRateBpsForTimestamp(Date.UTC(2015, 5, 10) * 1000, 'PRIMARY_050')).toBe(0.5);
    expect(getSwapRateBpsForTimestamp(Date.UTC(2015, 5, 10) * 1000, 'ERA_HISTORICAL')).toBe(0.25);
    expect(getSwapRateBpsForTimestamp(Date.UTC(2016, 11, 1) * 1000, 'ERA_HISTORICAL')).toBe(0.25);
    expect(getSwapRateBpsForTimestamp(Date.UTC(2017, 2, 15) * 1000, 'ERA_HISTORICAL')).toBe(0.4);
    expect(getSwapRateBpsForTimestamp(Date.UTC(2019, 8, 20) * 1000, 'ERA_HISTORICAL')).toBe(0.4);
    expect(getSwapRateBpsForTimestamp(Date.UTC(2020, 6, 1) * 1000, 'ERA_HISTORICAL')).toBe(0.25);
  });

  it('enforces exact sequential decision matrix (INVALID -> INCONCLUSIVE-N -> CONFIRMED -> NOT CONFIRMED -> INCONCLUSIVE-POSITIVE)', () => {
    expect(
      evaluateSequentialVerdict({
        isValid: false,
        tradeCount: 90,
        meanNet10: 0.2,
        ci95Low10: 0.05,
        meanNet15: 0.15,
        placeboPercentile: 99,
      }),
    ).toBe('INVALID');

    expect(
      evaluateSequentialVerdict({
        isValid: true,
        tradeCount: 49,
        meanNet10: 0.2,
        ci95Low10: 0.05,
        meanNet15: 0.15,
        placeboPercentile: 99,
      }),
    ).toBe('INCONCLUSIVE-N');

    expect(
      evaluateSequentialVerdict({
        isValid: true,
        tradeCount: 80,
        meanNet10: 0.15,
        ci95Low10: 0.02,
        meanNet15: 0.11,
        placeboPercentile: 96,
      }),
    ).toBe('CONFIRMED');

    expect(
      evaluateSequentialVerdict({
        isValid: true,
        tradeCount: 80,
        meanNet10: -0.01,
        ci95Low10: -0.15,
        meanNet15: -0.04,
        placeboPercentile: 40,
      }),
    ).toBe('NOT CONFIRMED');

    expect(
      evaluateSequentialVerdict({
        isValid: true,
        tradeCount: 80,
        meanNet10: 0.08,
        ci95Low10: -0.02,
        meanNet15: 0.04,
        placeboPercentile: 92,
      }),
    ).toBe('INCONCLUSIVE-POSITIVE');
  });

  it('runs deterministic 500-seed Mulberry32 random-direction placebo', () => {
    const dummyCandles = Array.from({ length: 20 }, (_, i) => ({
      start_time: (Date.UTC(2020, 0, 1) + i * 14_400_000) * 1000,
      open: (1500 + i * 2).toFixed(3),
    }));
    const dummyTrades = [
      { entryIdx: 1, exitIdx: 4, dir: 'LONG', net10: 0.004 },
      { entryIdx: 5, exitIdx: 8, dir: 'SHORT', net10: 0.004 },
    ];
    const r1 = runRandomDirectionPlacebo({
      candles: dummyCandles,
      trades: dummyTrades,
      costCfg: { fee_bps: 1.5, fixed_slippage_bps: 1.0, latency_slippage_bps: 0, slippage_model: 'FIXED_BPS' },
      swapMode: 'PRIMARY_050',
      seeds: 500,
    });
    const r2 = runRandomDirectionPlacebo({
      candles: dummyCandles,
      trades: dummyTrades,
      costCfg: { fee_bps: 1.5, fixed_slippage_bps: 1.0, latency_slippage_bps: 0, slippage_model: 'FIXED_BPS' },
      swapMode: 'PRIMARY_050',
      seeds: 500,
    });
    expect(r1.percentile).toBe(r2.percentile);
    expect(r1.mean_placebo_pct).toBe(r2.mean_placebo_pct);
  });
});
