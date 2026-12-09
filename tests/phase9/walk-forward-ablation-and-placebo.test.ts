/**
 * QuantForge Phase 9 (Bagian 2 — 50% Kedua)
 * Tests for PlaceboContextGenerator (exact t_eff_avail & temporal density preservation),
 * PairedSignificanceTester (Circular Block Bootstrap + Permutation + Honest BH-FDR),
 * ContextWalkForwardAblationRunner (Planted Alpha vs Honest Negative/Null Verdict + System 2 ML).
 */

import { describe, it, expect } from 'vitest';
import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import {
  CompositeRuleStrategy,
  createMarketExecutionConfig,
} from '@quantforge/strategy-lab';
import type { RawContextItem } from '@quantforge/context-intelligence';
import {
  ContextWalkForwardAblationRunner,
  adjustPairedFamilyMultipleTesting,
  evaluatePairedBlockSignificance,
  formatPhase9StudyMarkdown,
  generateBlockTimeShiftPlacebo,
  generatePolarityShufflePlacebo,
} from '@quantforge/context-replay';

const MIN_US = 60 * 1_000_000;
const HOUR_US = 60 * MIN_US;
const BASE_TS = 1_717_200_000_000_000; // 2024-06-01T00:00:00Z

function makeHourlyCandle(
  idx: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume = 1000,
): CanonicalCandleEvent {
  const start = BASE_TS + idx * HOUR_US;
  const end = start + HOUR_US;
  return {
    event_id: `p9b-1h-${idx}`,
    event_type: 'CANDLE',
    provider: 'mock-local',
    instrument: 'XAUUSD',
    interval: '1h',
    start_time: start,
    end_time: end,
    open: open.toFixed(6),
    high: high.toFixed(6),
    low: low.toFixed(6),
    close: close.toFixed(6),
    volume: volume.toFixed(6),
    quote_volume: (close * volume).toFixed(6),
    trade_count: 100,
    is_closed: true,
    is_synthetic: true,
    timestamps: { event_time: end, ingest_time: end, receive_time: end, process_time: end },
  };
}

describe('Phase 9 (Bagian 2) — Placebo Invariance, Paired Block Statistics, & Honest Walk-Forward Ablation', () => {
  it('1. PlaceboContextGenerator strictly preserves t_eff_avail, lags, and quartile density (POLARITY_SHUFFLE & BLOCK_TIME_SHIFT)', () => {
    const spanStart = BASE_TS;
    const spanEnd = BASE_TS + 200 * HOUR_US;

    // 8 clustered historical news items across different quartiles and varied lags
    const items: RawContextItem[] = [
      {
        external_id: 'e1',
        source: 'Federal Reserve',
        title: 'Fed Chair Powell warns rates stay higher for longer',
        published_timestamp_us: BASE_TS + 10 * HOUR_US,
        available_timestamp_us: BASE_TS + 10 * HOUR_US + 5 * MIN_US,
      },
      {
        external_id: 'e2',
        source: 'Reuters',
        title: 'Middle East war escalates boosting safe-haven gold',
        published_timestamp_us: BASE_TS + 14 * HOUR_US,
        available_timestamp_us: BASE_TS + 14 * HOUR_US + 7 * MIN_US,
      },
      {
        external_id: 'e3',
        source: 'Bloomberg',
        title: 'US CPI inflation surges hotter than expected',
        published_timestamp_us: BASE_TS + 60 * HOUR_US,
        available_timestamp_us: BASE_TS + 60 * HOUR_US + 5 * MIN_US,
      },
      {
        external_id: 'e4',
        source: 'Federal Reserve',
        title: 'Jerome Powell signals unexpected rate cut in speech',
        published_timestamp_us: BASE_TS + 115 * HOUR_US,
        available_timestamp_us: BASE_TS + 115 * HOUR_US + 10 * MIN_US,
      },
      {
        external_id: 'e5',
        source: 'Reuters',
        title: 'Global recession fear spikes as payrolls miss badly',
        published_timestamp_us: BASE_TS + 165 * HOUR_US,
        available_timestamp_us: BASE_TS + 165 * HOUR_US + 6 * MIN_US,
      },
      {
        external_id: 'e6',
        source: 'Bloomberg',
        title: 'Fed rate hike surprise pushes real yields higher',
        published_timestamp_us: BASE_TS + 180 * HOUR_US,
        available_timestamp_us: BASE_TS + 180 * HOUR_US + 5 * MIN_US,
      },
    ];

    const shuf1 = generatePolarityShufflePlacebo({
      items,
      span_start_us: spanStart,
      span_end_us: spanEnd,
      seed: 42,
    });
    const shuf2 = generatePolarityShufflePlacebo({
      items,
      span_start_us: spanStart,
      span_end_us: spanEnd,
      seed: 42,
    });

    // Bit-identical determinism
    expect(shuf1.placebo_hash).toBe(shuf2.placebo_hash);
    // EXACT t_eff_avail, count, lags, and quartile density preserved!
    expect(shuf1.audit.count_preserved).toBe(true);
    expect(shuf1.audit.exact_availability_timestamps_preserved).toBe(true);
    expect(shuf1.audit.exact_lags_preserved).toBe(true);
    expect(shuf1.audit.in_span_placebo_count).toBe(shuf1.audit.in_span_original_count);
    expect(shuf1.audit.placebo_quartile_density).toEqual(shuf1.audit.original_quartile_density);
    // True Sattolo derangement: 100% of slots got a different semantic headline!
    expect(shuf1.audit.semantic_displacement_ratio).toBe(1);
    for (let i = 0; i < items.length; i++) {
      expect(shuf1.items[i].available_timestamp_us).toBe(items[i].available_timestamp_us);
      expect(shuf1.items[i].published_timestamp_us).toBe(items[i].published_timestamp_us);
      expect(shuf1.items[i].title).not.toBe(items[i].title);
    }

    // BLOCK_TIME_SHIFT_PLACEBO: exact count, exact in-span count (0 dropped!), exact lags preserved!
    const shift1 = generateBlockTimeShiftPlacebo({
      items,
      span_start_us: spanStart,
      span_end_us: spanEnd,
      seed: 99,
      shift_fraction: 0.4,
    });
    expect(shift1.audit.count_preserved).toBe(true);
    expect(shift1.audit.in_span_placebo_count).toBe(items.length);
    expect(shift1.audit.exact_lags_preserved).toBe(true);
    expect(shift1.audit.circular_shift_us).toBeGreaterThan(0);
    // Relative gap between e1 (10h+5m) and e2 (14h+7m) was 4h+2m => preserved identically after shift!
    const origGap = items[1].available_timestamp_us! - items[0].available_timestamp_us!;
    const shiftGap = shift1.items[1].available_timestamp_us! - shift1.items[0].available_timestamp_us!;
    expect(shiftGap).toBe(origGap);
  });

  it('2. PairedSignificanceTester distinguishes genuine positive paired deltas from zero-mean noise under Circular Block Bootstrap & BH-FDR', () => {
    // Arm 1: consistent positive filter gain (+120 bps average across 40 trades)
    const positiveDeltas = Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? 0.018 : 0.006));
    // Arm 2: balanced zero-mean noise
    const noiseDeltas = Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? 0.005 : -0.005));

    const rPos = evaluatePairedBlockSignificance({
      paired_deltas: positiveDeltas,
      block_size: 2,
      iterations: 600,
      seed: 77,
    });
    const rNoise = evaluatePairedBlockSignificance({
      paired_deltas: noiseDeltas,
      block_size: 2,
      iterations: 600,
      seed: 77,
    });

    const adjusted = adjustPairedFamilyMultipleTesting([rPos, rNoise], 10);
    expect(adjusted[0].mean_delta_bps).toBeCloseTo(120, 4);
    expect(adjusted[0].ci95_low_bps!).toBeGreaterThan(80);
    expect(adjusted[0].combined_p_value!).toBeLessThan(0.01);
    expect(adjusted[0].bh_fdr_q_value!).toBeLessThanOrEqual(0.05);

    expect(adjusted[1].mean_delta_bps).toBeCloseTo(0, 6);
    expect(adjusted[1].ci95_low_bps!).toBeLessThanOrEqual(0);
    expect(adjusted[1].ci95_high_bps!).toBeGreaterThanOrEqual(0);
    expect(adjusted[1].bh_fdr_q_value!).toBeGreaterThan(0.2);
  });

  it('3. Planted Causal Macro Signal yields POSITIVE_EDGE_CANDIDATE, beats BOTH Placebos, and survives +300s lag stress', () => {
    // 420 hourly bars with 24 non-overlapping alternating macro regimes (spaced 16h apart, H=5):
    //  - 12 hawkish CPI / Powell shocks: price dumps sharply for 6h
    //  - 12 bullish safe-haven / dovish Powell catalysts: price rallies sharply for 6h
    const candles: CanonicalCandleEvent[] = [];
    const news: RawContextItem[] = [];
    const hawkBars: number[] = [];
    const bullBars: number[] = [];
    for (let k = 0; k < 12; k++) {
      hawkBars.push(20 + k * 32);
      bullBars.push(36 + k * 32);
    }
    const entryBars = [...hawkBars, ...bullBars].sort((a, b) => a - b);

    let price = 2300;
    for (let i = 0; i < 420; i++) {
      const open = price;
      let delta = 0;
      for (const hb of hawkBars) {
        if (i >= hb + 1 && i <= hb + 6) delta = -14.0;
      }
      for (const bb of bullBars) {
        if (i >= bb + 1 && i <= bb + 6) delta = 14.0;
      }
      const close = Math.max(1200, open + delta);
      candles.push(
        makeHourlyCandle(i, open, Math.max(open, close) + 3, Math.min(open, close) - 3, close),
      );
      price = close;
    }

    // Place strictly causal news 25 minutes before each entry bar closes:
    // survives both default +5m lag AND +300s (+10m total) stress lag!
    for (let k = 0; k < hawkBars.length; k++) {
      const b = hawkBars[k];
      news.push({
        external_id: `hawk-cpi-${k}`,
        source: 'Bloomberg',
        title: `Report #${k}: US CPI inflation surges hotter than expected pressuring bullion`,
        published_timestamp_us: candles[b].end_time - 25 * MIN_US,
        available_timestamp_us: candles[b].end_time - 25 * MIN_US,
      });
    }
    for (let k = 0; k < bullBars.length; k++) {
      const b = bullBars[k];
      news.push({
        external_id: `bull-geo-${k}`,
        source: 'Reuters',
        title: `Alert #${k}: Middle East war escalates sharply boosting safe-haven gold`,
        published_timestamp_us: candles[b].end_time - 25 * MIN_US,
        available_timestamp_us: candles[b].end_time - 25 * MIN_US,
      });
    }

    // Probe strategy that blindly enters LONG at all 24 event bars (12 hawkish losers + 12 bullish winners)
    const blindLong = new CompositeRuleStrategy({
      strategy_id: 'blind_long_probe',
      display_name: 'Blind Long Probe',
      long_all: [{ name: 'event_bars', test: (c) => entryBars.includes(c.candle_index) }],
      short_all: [],
    });

    const runner = new ContextWalkForwardAblationRunner();
    const execCfg = createMarketExecutionConfig('XAUUSD_GOLD', { interval_us: HOUR_US });

    const runInput = {
      dataset_identity: 'p9-planted-macro-1h',
      candles,
      raw_context_items: news,
      target_asset: 'XAUUSD_GOLD' as const,
      base_strategies: [blindLong],
      horizon: 5 as const,
      execution_config: execCfg,
      replay_config: {
        lag_sweep_seconds: [0, 120, 300],
      },
      context_config: {
        active_window_us: 10 * HOUR_US,
      },
      fusion_config: { divergence_return_window: 5, zscore_window: 10 },
      bootstrap_iterations: 1000,
      prng_seed: 202609,
    };

    const r1 = runner.run(runInput);
    const r2 = runner.run(runInput);

    // Bit-identical replay & report hash
    expect(r1.study_report_hash).toBe(r2.study_report_hash);
    expect(r1.replay_audit.causality_verified).toBe(true);
    expect(r1.replay_audit.lag_padded_items_count).toBe(24);

    const row = r1.strategy_ablations[0];
    expect(row.baseline_closed_trades).toBe(24);
    expect(row.gated_closed_trades).toBe(12); // ALL 12 hawkish dumps blocked, ALL 12 bullish winners kept!
    expect(row.blocked_trades_count).toBe(12);
    expect(row.blocked_trades_avg_net_return_bps!).toBeLessThan(-200);
    expect(row.delta_net_pnl_usdt).toBeGreaterThan(0);
    expect(row.paired_significance.ci95_low_bps!).toBeGreaterThan(0);
    expect(row.paired_significance.bh_fdr_q_value!).toBeLessThanOrEqual(0.05);

    // Real With-Context MUST strictly beat BOTH density-preserving placebos!
    expect(r1.placebo_controls.length).toBe(2);
    for (const pl of r1.placebo_controls) {
      expect(pl.invariance_audit.count_preserved).toBe(true);
      expect(pl.invariance_audit.exact_lags_preserved).toBe(true);
      expect(pl.real_beats_placebo_bps).toBeGreaterThan(50);
    }

    expect(r1.verdict).toBe('POSITIVE_EDGE_CANDIDATE');
    const md = formatPhase9StudyMarkdown(r1);
    expect(md).toContain('POSITIVE_EDGE_CANDIDATE');
    expect(md).toContain('POLARITY_SHUFFLE_PLACEBO');
  });

  it('4. Honest Negative Acceptance: uninformative/misaligned news yields NEGATIVE_NO_CONTEXT_EDGE (never hallucinates alpha) + Track B System 2 ML FOLD_MANIFEST_SET', () => {
    // 220 hourly bars where hawkish headlines occur right BEFORE bullish rallies (counter-aligned / noise)
    const candles: CanonicalCandleEvent[] = [];
    const news: RawContextItem[] = [];
    const probeBars = [40, 80, 120, 160, 190];

    let price = 2300;
    for (let i = 0; i < 220; i++) {
      const open = price;
      let delta = Math.sin(i * 0.17) * 3.0;
      for (const pb of probeBars) {
        if (i >= pb + 1 && i <= pb + 6) delta = 12.0; // price rallies even on hawkish noise!
      }
      const close = Math.max(1500, open + delta);
      candles.push(
        makeHourlyCandle(i, open, Math.max(open, close) + 3, Math.min(open, close) - 3, close),
      );
      price = close;
    }

    for (let k = 0; k < probeBars.length; k++) {
      const b = probeBars[k];
      news.push({
        external_id: `false-alarm-${k}`,
        source: 'Bloomberg',
        title: 'US CPI inflation surges hotter than expected pressuring bullion',
        published_timestamp_us: candles[b].end_time - 20 * MIN_US,
        available_timestamp_us: candles[b].end_time - 20 * MIN_US,
      });
    }

    const probeStrat = new CompositeRuleStrategy({
      strategy_id: 'probe_noise_long',
      display_name: 'Probe Noise Long',
      long_all: [{ name: 'probe_bars', test: (c) => probeBars.includes(c.candle_index) }],
      short_all: [],
    });

    const runner = new ContextWalkForwardAblationRunner();
    const execCfg = createMarketExecutionConfig('XAUUSD_GOLD', { interval_us: HOUR_US });
    const report = runner.run({
      dataset_identity: 'p9-honest-negative-1h',
      candles,
      raw_context_items: news,
      target_asset: 'XAUUSD_GOLD',
      base_strategies: [probeStrat],
      horizon: 5,
      execution_config: execCfg,
      replay_config: { lag_sweep_seconds: [0, 300] },
      fusion_config: { divergence_return_window: 10, zscore_window: 20 },
      bootstrap_iterations: 400,
      system2_ml: {
        enabled: true,
        direction: 'LONG',
        min_train_candles: 90,
        val_window_candles: 30,
        min_train_samples: 25,
      },
    });

    // Context gate blocked WINNERS => negative paired delta => MUST report NEGATIVE_NO_CONTEXT_EDGE!
    expect(report.aggregate_real_mean_paired_delta_bps).toBeLessThan(0);
    expect(report.verdict).toBe('NEGATIVE_NO_CONTEXT_EDGE');

    // Track B System 2 ML executed cleanly through Phase 6.1 FOLD_MANIFEST_SET with 0 admission rejections!
    expect(report.system2_ml_comparison).not.toBeNull();
    expect(report.system2_ml_comparison!.price_only.simulation_result.admission_mode).toBe(
      'FOLD_MANIFEST_SET',
    );
    expect(report.system2_ml_comparison!.price_plus_context.simulation_result.admission_mode).toBe(
      'FOLD_MANIFEST_SET',
    );
    expect(
      report.system2_ml_comparison!.price_only.simulation_result.admission_rejected_signals,
    ).toBe(0);
    expect(
      report.system2_ml_comparison!.price_plus_context.simulation_result.admission_rejected_signals,
    ).toBe(0);
  });
});
