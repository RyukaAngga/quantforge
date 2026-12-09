/**
 * QuantForge Phase 7.5 (Bagian 1 — 50% Pertama)
 * Audit Hardening Verification Suite:
 *  1. Deflated Sharpe Ratio (DSR), Bonferroni, BH-FDR, & Honest N_trials counting
 *     (base strategies + confluence pairs + prior_trials_count — zero under-penalization).
 *  2. ID_EQUITIES_IDX (BEI/IHSG) effective paper friction preset + getIdxTickSizeIdr +
 *     volatility-widened STRESS presets + pure-UTC overnight rollover/triple-swap Wednesday +
 *     weekend/halt gap guards on SessionLiquiditySweep & VWAP Pullback.
 *  3. News ingestion latency buffers (+120s JSONL, +5s CSV), Silent Headline Revision Guard,
 *     and Non-Market Anti-False-Positive Lexicon Disambiguation.
 *  4. Strict t_close[i] causality lock (is_closed check + 1-microsecond decision_safety_margin_us).
 */

import { describe, it, expect } from 'vitest';
import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import {
  MARKET_EXECUTION_PRESETS,
  SessionLiquiditySweepStrategy,
  StrategyComparisonArena,
  TechnicalIndicatorEngine,
  VwapInstitutionalPullbackStrategy,
  computeBenjaminiHochbergQValues,
  computeExpectedMaxNullSharpe,
  createDefaultInstitutionalStrategySuite,
  createMarketExecutionConfig,
  estimateOvernightRolloverDragBps,
  evaluateDeflatedSharpe,
  getIdxTickSizeIdr,
} from '@quantforge/strategy-lab';
import {
  ContextIntelligenceEngine,
  DEFAULT_CALENDAR_AVAILABILITY_LAG_US,
  DEFAULT_JSONL_AVAILABILITY_LAG_US,
  DeterministicContextClassifier,
  parseEconomicCalendarCsv,
  parseJsonlContextArchive,
  parseUtcTimestampToUs,
} from '@quantforge/context-intelligence';

const MINUTE_US = 60_000_000;
const HOUR_US = 60 * MINUTE_US;
const BASE_TS = 1_714_588_200_000_000; // 2024-05-01T18:30:00Z (Wednesday!)

function makeCandle(
  idx: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number,
  opts?: { end_time?: number; is_closed?: boolean; instrument?: string },
): CanonicalCandleEvent {
  const endTime = opts?.end_time ?? BASE_TS + (idx + 1) * MINUTE_US;
  return {
    event_id: `h75-${idx}`,
    event_type: 'CANDLE',
    provider: 'mock-local',
    instrument: opts?.instrument ?? 'XAUUSD',
    interval: '1m',
    start_time: endTime - MINUTE_US,
    end_time: endTime,
    open: open.toFixed(6),
    high: high.toFixed(6),
    low: low.toFixed(6),
    close: close.toFixed(6),
    volume: volume.toFixed(4),
    quote_volume: (close * volume).toFixed(4),
    trade_count: 20,
    is_closed: opts?.is_closed ?? true,
    timestamps: { event_time: endTime, ingest_time: endTime, receive_time: endTime },
  };
}

describe('Phase 7.5 (Bagian 1) — Audit Hardening Suite', () => {
  it('1. Honest N_trials Deflated Sharpe Ratio (DSR) + Bonferroni + BH-FDR prevent multiple-testing illusion', () => {
    // Larger N_trials strictly increases E[max SR_0] and strictly lowers DSR
    const eMax1 = computeExpectedMaxNullSharpe(1, 0.25);
    const eMax8 = computeExpectedMaxNullSharpe(8, 0.25);
    const eMax36 = computeExpectedMaxNullSharpe(36, 0.25);
    expect(eMax1).toBe(0);
    expect(eMax8).toBeGreaterThan(0.5);
    expect(eMax36).toBeGreaterThan(eMax8);

    // Marginal noisy returns: looks mildly positive at N_trials=1, gets deflated at N_trials=36
    const marginalRets = Array.from({ length: 80 }, (_, i) => (i % 2 === 0 ? 0.0022 : -0.0018));
    const dsr1 = evaluateDeflatedSharpe({
      trade_returns: marginalRets,
      n_trials: 1,
      trial_sharpe_variance: 0.25,
    });
    const dsr36 = evaluateDeflatedSharpe({
      trade_returns: marginalRets,
      n_trials: 36,
      trial_sharpe_variance: 0.25,
    });
    expect(dsr1.deflated_sharpe_ratio!).toBeGreaterThan(dsr36.deflated_sharpe_ratio!);
    expect(dsr36.bonferroni_p_value!).toBeGreaterThanOrEqual(dsr1.bonferroni_p_value!);

    // Strong genuine positive edge (N=200) survives even N_trials=40
    const strongRets = Array.from({ length: 200 }, (_, i) => 0.005 + ((i % 5) - 2) * 0.001);
    const dsrStrong = evaluateDeflatedSharpe({
      trade_returns: strongRets,
      n_trials: 40,
      trial_sharpe_variance: 0.25,
    });
    expect(dsrStrong.deflated_sharpe_ratio!).toBeGreaterThan(0.99);
    expect(dsrStrong.min_track_record_length!).toBeGreaterThan(0);

    // BH-FDR q-value ordering check
    const bh = computeBenjaminiHochbergQValues([0.001, 0.02, 0.4, null], 10);
    expect(bh[0]).toBeCloseTo(0.01, 12);
    expect(bh[1]).toBeCloseTo(0.10, 12);
    expect(bh[2]).toBeCloseTo(1.0, 12);
    expect(bh[3]).toBeNull();

    // Arena honest N_trials check: 8 strategies + 28 confluence pairs + 10 prior = 46 total trials!
    const candles: CanonicalCandleEvent[] = [];
    let p = 2050;
    for (let i = 0; i < 320; i++) {
      const o = p;
      const c = o + Math.sin(i * 0.14) * 1.6 + (i < 160 ? 0.5 : -0.4);
      candles.push(makeCandle(i, o, Math.max(o, c) + 2, Math.min(o, c) - 2, c, 120));
      p = c;
    }
    const arena = new StrategyComparisonArena();
    const report = arena.compare({
      dataset_identity: 'dsr-honest-check',
      candles,
      strategies: createDefaultInstitutionalStrategySuite({ random_seed: 42 }),
      horizon: 15,
      execution_config: createMarketExecutionConfig('XAUUSD_GOLD'),
      prior_trials_count: 10,
    });

    expect(report.multiple_testing_summary.base_strategy_trials).toBe(8);
    expect(report.multiple_testing_summary.confluence_pair_trials).toBe(28);
    expect(report.multiple_testing_summary.prior_trials_count).toBe(10);
    expect(report.multiple_testing_summary.total_trials_evaluated).toBe(46);
    for (const row of report.leaderboard) {
      expect(row.multiple_testing.n_trials_evaluated).toBe(46);
    }
    for (const pair of report.confluence_matrix) {
      expect(pair.agreed_multiple_testing.n_trials_evaluated).toBe(46);
    }
  });

  it('2. ID_EQUITIES_IDX (BEI/IHSG) preset, getIdxTickSizeIdr, STRESS presets, overnight rollover drag, & weekend gap guard', () => {
    // IDX effective paper friction preset + explicit non-L2 transparency disclaimer
    const idxSpec = MARKET_EXECUTION_PRESETS.ID_EQUITIES_IDX;
    expect(idxSpec.friction_model_note).toMatch(/NOT an L2 order-book/i);
    const idxCfg = createMarketExecutionConfig('ID_EQUITIES_IDX');
    expect(idxCfg.taker_fee_bps).toBe(20.0);
    expect(idxCfg.slippage_model).toBe('HALF_SPREAD_PLUS_VOLATILITY');

    // Stress volatility presets
    expect(createMarketExecutionConfig('XAUUSD_GOLD_STRESS').slippage_model).toBe(
      'HALF_SPREAD_PLUS_VOLATILITY',
    );
    expect(createMarketExecutionConfig('CRYPTO_SPOT_STRESS').slippage_model).toBe(
      'HALF_SPREAD_PLUS_VOLATILITY',
    );

    // Official IDX BEI price-fraction tick size schedule
    expect(getIdxTickSizeIdr(150)).toBe(1);
    expect(getIdxTickSizeIdr(350)).toBe(2);
    expect(getIdxTickSizeIdr(1250)).toBe(5);
    expect(getIdxTickSizeIdr(4800)).toBe(10);
    expect(getIdxTickSizeIdr(9500)).toBe(25);
    expect(() => getIdxTickSizeIdr(0)).toThrow(/INVALID_IDX_PRICE/);

    // Pure-UTC overnight rollover drag: Wednesday 2024-05-01 crossing 22:00 UTC incurs triple swap (3x)
    const wedBefore = parseUtcTimestampToUs('2024-05-01T21:00:00Z');
    const thuAfter = parseUtcTimestampToUs('2024-05-02T01:00:00Z');
    const wedDrag = estimateOvernightRolloverDragBps({
      entry_timestamp_us: wedBefore,
      exit_timestamp_us: thuAfter,
      daily_rollover_bps: 1.5,
    });
    expect(wedDrag.rollover_events).toBe(1);
    expect(wedDrag.swap_days_charged).toBe(3);
    expect(wedDrag.estimated_drag_bps).toBeCloseTo(4.5, 12);

    // Intraday position not crossing 22:00 UTC => 0 rollover drag
    const intradayDrag = estimateOvernightRolloverDragBps({
      entry_timestamp_us: parseUtcTimestampToUs('2024-05-01T10:00:00Z'),
      exit_timestamp_us: parseUtcTimestampToUs('2024-05-01T14:00:00Z'),
      daily_rollover_bps: 1.5,
    });
    expect(intradayDrag.estimated_drag_bps).toBe(0);

    // Weekend / market halt gap guard on SessionLiquiditySweepStrategy & VwapInstitutionalPullbackStrategy
    const candles: CanonicalCandleEvent[] = [];
    for (let i = 0; i < 25; i++) {
      candles.push(makeCandle(i, 2000, 2002, 1998, 2000, 100));
    }
    // Bar 25 occurs 48 hours later (weekend gap!)
    const gapCandle = makeCandle(25, 2010, 2015, 1995, 2012, 200, {
      end_time: candles[24].end_time + 48 * HOUR_US,
    });
    candles.push(gapCandle);
    const snaps = new TechnicalIndicatorEngine({ donchian_period: 10, rsi_period: 10 }).computeBatch(candles);

    const smcDec = new SessionLiquiditySweepStrategy().evaluate({
      candle: candles[25],
      candle_index: 25,
      indicators: snaps[25],
      prev_indicators: snaps[24],
      prev_candle: candles[24],
    });
    expect(smcDec.action).toBe('ABSTAIN');
    expect(smcDec.reason).toBe('SESSION_OR_WEEKEND_GAP_GUARD');

    const vwapDec = new VwapInstitutionalPullbackStrategy().evaluate({
      candle: candles[25],
      candle_index: 25,
      indicators: snaps[25],
      prev_indicators: snaps[24],
      prev_candle: candles[24],
    });
    expect(vwapDec.action).toBe('ABSTAIN');
    expect(vwapDec.reason).toBe('SESSION_OR_WEEKEND_GAP_GUARD');
  });

  it('3. Default news latency buffer (+120s JSONL, +5s CSV), Anti-False-Positive Lexicon, & Silent Headline Revision Guard', () => {
    // Default lag when available_utc is omitted
    const jsonl = JSON.stringify({
      external_id: 'lag-1',
      source: 'Reuters',
      title: 'Inflation cools modestly',
      published_utc: '2024-05-01T18:30:00Z',
    });
    const jItems = parseJsonlContextArchive(jsonl);
    expect(jItems[0].available_timestamp_us - jItems[0].published_timestamp_us).toBe(
      DEFAULT_JSONL_AVAILABILITY_LAG_US,
    );

    const csv = [
      'published_utc,source,country,indicator_name,actual,forecast,previous,higher_is_hawkish',
      '2024-05-01T18:30:00Z,bls,US,US CPI YoY,3.4,3.4,3.5,true',
    ].join('\n');
    const cItems = parseEconomicCalendarCsv(csv);
    expect(cItems[0].available_timestamp_us - cItems[0].published_timestamp_us).toBe(
      DEFAULT_CALENDAR_AVAILABILITY_LAG_US,
    );

    // Anti-False-Positive Lexicon Disambiguation
    const clf = new DeterministicContextClassifier();
    const nonMarketHeadlines = [
      'Pemerintah evaluasi tarif tol dan tarif listrik rumah tangga',
      'Tarif parkir dan tarif ojek online naik tipis akhir pekan',
      'Major car crash delays morning commute while app crashes on phones',
      'Regional power cut resolved after haircut salon promotion',
    ];
    for (const h of nonMarketHeadlines) {
      const ev = clf.classify({
        source: 'Kontan',
        title: h,
        published_timestamp_us: BASE_TS,
        available_timestamp_us: BASE_TS,
      });
      expect(ev.matched_rules, `False positive on "${h}"`).toEqual([]);
      expect(ev.raw_sentiment).toBe(0);
      expect(ev.geopolitical_risk_score).toBe(0);
    }

    // Silent Headline Revision Guard
    const engine = new ContextIntelligenceEngine();
    engine.ingestRawItems([
      {
        external_id: 'art-99',
        source: 'Reuters',
        title: 'Market awaits central bank statement',
        published_timestamp_us: BASE_TS,
        available_timestamp_us: BASE_TS,
      },
      {
        external_id: 'art-99',
        source: 'Reuters',
        title: 'Fed Chair Powell signals unexpected rate cut in speech',
        published_timestamp_us: BASE_TS,
        available_timestamp_us: BASE_TS + 5 * MINUTE_US,
      },
    ]);
    expect(engine.detectedRevisions.length).toBe(1);
    expect(engine.detectedRevisions[0].external_id).toBe('art-99');

    // Before revision time, revised headline MUST NOT leak!
    const snapBeforeRev = engine.computeSnapshot(BASE_TS + 4 * MINUTE_US, 'XAUUSD_GOLD');
    expect(snapBeforeRev.policy_leader_speech_count).toBe(0);
    const snapAfterRev = engine.computeSnapshot(BASE_TS + 5 * MINUTE_US, 'XAUUSD_GOLD');
    expect(snapAfterRev.policy_leader_speech_count).toBe(1);

    // Backdated revision throws INVALID_REVISION_CAUSALITY
    expect(() =>
      engine.ingestRawItems([
        {
          external_id: 'art-99',
          source: 'Reuters',
          title: 'Backdated revision attempt',
          published_timestamp_us: BASE_TS,
          available_timestamp_us: BASE_TS + 1 * MINUTE_US,
        },
      ]),
    ).toThrow(/INVALID_REVISION_CAUSALITY/);
  });

  it('4. Strict t_close[i] lock in computeSnapshotsForCandles: rejects unfinalized candles & enforces 1-microsecond decision_safety_margin_us', () => {
    const engine = new ContextIntelligenceEngine();
    const c0 = makeCandle(0, 2300, 2305, 2295, 2302, 100, { end_time: BASE_TS + MINUTE_US });
    const c1 = makeCandle(1, 2302, 2308, 2300, 2306, 100, { end_time: BASE_TS + 2 * MINUTE_US });
    const unclosed = makeCandle(2, 2306, 2309, 2305, 2307, 50, {
      end_time: BASE_TS + 3 * MINUTE_US,
      is_closed: false,
    });

    // Reject unfinalized candle
    expect(() => engine.computeSnapshotsForCandles([c0, unclosed], 'XAUUSD_GOLD')).toThrow(
      /UNFINALIZED_CANDLE/,
    );

    // Event arrives 1 us AFTER the safety margin cutoff of bar 0 (c0.end_time - 1_000_000 + 1)
    const safetyMarginUs = 1_000_000;
    const cutoffBar0 = c0.end_time - safetyMarginUs;
    engine.ingestRawItems([
      {
        external_id: 'edge-1us',
        source: 'Federal Reserve',
        title: 'Fed Chair Powell signals unexpected rate cut in speech',
        published_timestamp_us: cutoffBar0,
        available_timestamp_us: cutoffBar0 + 1,
      },
    ]);

    const snaps = engine.computeSnapshotsForCandles([c0, c1], 'XAUUSD_GOLD', {
      decision_safety_margin_us: safetyMarginUs,
    });
    expect(snaps[0].total_events_in_window).toBe(0); // Excluded at bar 0 by 1 us!
    expect(snaps[1].total_events_in_window).toBe(1); // Visible at bar 1!
  });
});
