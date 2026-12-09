/**
 * QuantForge Phase 9.1 (Bagian 2 — RED-first Regression Suite)
 * Covers ALL verified CRITICAL, HIGH, & MEDIUM audit findings across:
 *  - Phase 8 (@quantforge/context-fusion)
 *  - Phase 9 (@quantforge/context-replay)
 *  - Offline CLIs (run-context-fusion.mjs & run-phase9-ablation.mjs)
 */

import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import {
  CompositeRuleStrategy,
  createMarketExecutionConfig,
} from '@quantforge/strategy-lab';
import {
  DeterministicContextClassifier,
  parseJsonlContextArchive,
  parseRssAtomXml,
  type RawContextItem,
} from '@quantforge/context-intelligence';
import {
  ContextAwareFeatureEngine,
  classifyWithHeadlineBodyWeighting,
  computeSentimentPriceDivergence,
  createContextFusionConfig,
  runSystem2ContextWalkForwardComparison,
} from '@quantforge/context-fusion';
import {
  ContextWalkForwardAblationRunner,
  EventStudyAnalyzer,
  HistoricalContextReplayer,
  createReplayConfig,
  evaluatePairedBlockSignificance,
  generateBlockTimeShiftPlacebo,
  resampleCandlesToTimeframe,
} from '@quantforge/context-replay';

const MIN_US = 60_000_000;
const HOUR_US = 60 * MIN_US;
const BASE_TS = 1_717_200_000_000_000; // 2024-06-01T00:00:00Z
const REPO_ROOT = resolve(import.meta.dirname, '..', '..');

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
    event_id: `p91b-1h-${idx}`,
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

describe('Phase 9.1 (Bagian 2) — Phase 8, Phase 9, & CLI Audit Bug Fixes', () => {
  it('1. [C1 / C2] Real JSONL & RSS items (with undefined optional keys & omitted external_id) run cleanly through ContextWalkForwardAblationRunner & Dual Placebos without canonicalSerialize or CausalContextIndex crashes', () => {
    const candles: CanonicalCandleEvent[] = [];
    let p = 2300;
    for (let i = 0; i < 120; i++) {
      const open = p;
      const close = open + Math.sin(i * 0.2) * 8;
      candles.push(
        makeHourlyCandle(i, open, Math.max(open, close) + 3, Math.min(open, close) - 3, close),
      );
      p = close;
    }

    // Real parseJsonlContextArchive items lacking external_id, body, explicit_symbols -> produces own keys set to `undefined`!
    const jsonl = [
      JSON.stringify({
        source: 'Reuters',
        title: 'US CPI inflation surges hotter than expected pressuring bullion',
        published_utc: '2024-06-02T05:00:00Z',
      }),
      JSON.stringify({
        source: 'Reuters',
        title: 'Middle East war escalates boosting safe-haven gold rally',
        published_utc: '2024-06-03T12:00:00Z',
      }),
    ].join('\n');
    const jsonlItems = parseJsonlContextArchive(jsonl);

    // Real parseRssAtomXml item without guid
    const rss = `
      <rss><channel><item>
        <title>Fed Chair Powell warns rates stay higher for longer</title>
        <pubDate>Tue, 04 Jun 2024 10:00:00 GMT</pubDate>
      </item></channel></rss>
    `;
    const rssItems = parseRssAtomXml(rss, { default_source: 'Reuters' });

    const probe = new CompositeRuleStrategy({
      strategy_id: 'c1_c2_probe',
      display_name: 'C1/C2 Probe',
      long_all: [{ name: 'periodic', test: (c) => c.candle_index >= 20 && c.candle_index % 15 === 0 }],
      short_all: [],
    });

    const runner = new ContextWalkForwardAblationRunner();
    const report = runner.run({
      dataset_identity: 'p91-real-jsonl-rss',
      candles,
      raw_context_items: [...jsonlItems, ...rssItems],
      target_asset: 'XAUUSD_GOLD',
      base_strategies: [probe],
      horizon: 5,
      execution_config: createMarketExecutionConfig('XAUUSD_GOLD', { interval_us: HOUR_US }),
      replay_config: { lag_sweep_seconds: [0, 300] },
      fusion_config: { divergence_return_window: 5, zscore_window: 10 },
      bootstrap_iterations: 100,
    });

    expect(report.study_report_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(report.placebo_controls.length).toBe(2);
    expect(report.placebo_controls[0].invariance_audit.count_preserved).toBe(true);
    expect(report.placebo_controls[1].invariance_audit.count_preserved).toBe(true);
  });

  it('2. [H-P8-1 / M2 / L2] ContextItemSanitizer stops body tangents from hijacking non-neutral headlines, prevents cross-boundary negation, restores impact_horizon, & rejects NaN in divergence', () => {
    const clf = new DeterministicContextClassifier();
    const cfg = createContextFusionConfig({ headline_weight: 0.8, body_weight: 0.2 });

    // H-P8-1: Non-neutral crypto headline whose body mentions Powell remarks MUST NOT hijack category or leader-speech!
    const nonNeutralWithBodyTangent = classifyWithHeadlineBodyWeighting(
      {
        external_id: 'h-p8-1',
        source: 'Reuters',
        title: 'Bitcoin rallies sharply on ETF inflows',
        body: 'In unrelated macro coverage, Jerome Powell remarks warned of a rate hike.',
        published_timestamp_us: BASE_TS,
        available_timestamp_us: BASE_TS,
      },
      clf,
      cfg,
    );
    expect(nonNeutralWithBodyTangent.event.is_policy_leader_speech).toBe(false);
    expect(nonNeutralWithBodyTangent.event.detected_leaders).toEqual([]);
    expect(nonNeutralWithBodyTangent.event.category).not.toBe('POLICY_LEADER_SPEECH');

    // M2: Cross-boundary negation: headline ending in "rejected" MUST NOT negate "rate cut" at start of body!
    const bodyOnlyCfg = createContextFusionConfig({ headline_weight: 0.0, body_weight: 1.0 });
    const crossBound = classifyWithHeadlineBodyWeighting(
      {
        external_id: 'm2-neg',
        source: 'Reuters',
        title: 'Merger proposal rejected',
        body: 'Rate cut expectations surge across Treasury markets.',
        published_timestamp_us: BASE_TS,
        available_timestamp_us: BASE_TS,
      },
      clf,
      bodyOnlyCfg,
    );
    // Under headline_weight=0 (pure body), "Rate cut" must be POSITIVE (not negated by headline "rejected"!)
    expect(crossBound.event.raw_sentiment).toBeGreaterThan(0.3);

    // M2: Dampened neutral headline with structural body tangent ("recession") restores headEv.impact_horizon ('INTRADAY_HOURS')
    const neutralRecessionBody = classifyWithHeadlineBodyWeighting(
      {
        external_id: 'm2-hor',
        source: 'Reuters',
        title: 'Quarterly manufacturing survey published',
        body: 'Economists briefly mentioned distant recession fear in appendix.',
        published_timestamp_us: BASE_TS,
        available_timestamp_us: BASE_TS,
      },
      clf,
      cfg,
    );
    expect(neutralRecessionBody.event.impact_horizon).toBe('INTRADAY_HOURS');

    // L2: computeSentimentPriceDivergence rejects NaN/Infinity cleanly instead of returning NaN
    expect(() =>
      computeSentimentPriceDivergence({
        asset_sentiment: Number.NaN,
        context_confidence: 0.5,
        current_close: 100,
        past_close: 99,
        atr_pct: 0.01,
        return_window: 10,
      }),
    ).toThrow(/INVALID_DIVERGENCE_INPUT/);
  });

  it('3. [H-P9-1 / H-P9-2 / M4 / M5 / M7] Cluster-aware overlapBlockSize, sorted lag_sweep & <=300s stress300 fallback, finalized DSR BH-FDR, and PairedSignificanceTester NaN rejection', () => {
    // H-P9-2: createReplayConfig sorts & deduplicates lag_sweep_seconds
    const cfg = createReplayConfig({ lag_sweep_seconds: [900, 120, 0, 120] });
    expect(cfg.lag_sweep_seconds).toEqual([0, 120, 900]);

    // M7: PairedSignificanceTester throws on NaN / <= 0 block_size
    expect(() =>
      evaluatePairedBlockSignificance({
        paired_deltas: [0.01, 0.02, -0.005],
        block_size: Number.NaN,
        iterations: 100,
      }),
    ).toThrow(/INVALID_BLOCK_SIZE/);
    expect(() =>
      evaluatePairedBlockSignificance({
        paired_deltas: [0.01, 0.02, -0.005],
        block_size: 0,
        iterations: 100,
      }),
    ).toThrow(/INVALID_BLOCK_SIZE/);

    // H-P9-1: Two tightly clustered 10-bar bursts separated by 200 quiet bars with H=15 -> block_size MUST reflect local burst overlap (> 1), NOT collapse to 1!
    const candles: CanonicalCandleEvent[] = [];
    let p = 2300;
    for (let i = 0; i < 280; i++) {
      const open = p;
      const close = open + (i >= 40 && i <= 55 ? -6 : i >= 240 && i <= 255 ? 6 : 0.2);
      candles.push(
        makeHourlyCandle(i, open, Math.max(open, close) + 2, Math.min(open, close) - 2, close),
      );
      p = close;
    }
    const burstBars = [
      ...Array.from({ length: 10 }, (_, k) => 35 + k),
      ...Array.from({ length: 10 }, (_, k) => 235 + k),
    ];
    const burstStrat = new CompositeRuleStrategy({
      strategy_id: 'burst_cluster_strat',
      display_name: 'Burst Cluster Strat',
      long_all: [{ name: 'burst', test: (c) => burstBars.includes(c.candle_index) }],
      short_all: [],
    });
    const news: RawContextItem[] = [
      {
        external_id: 'b-hawk',
        source: 'Bloomberg',
        title: 'US CPI inflation surges hotter than expected pressuring bullion',
        published_timestamp_us: candles[34].end_time - 20 * MIN_US,
        available_timestamp_us: candles[34].end_time - 20 * MIN_US,
      },
    ];

    const runner = new ContextWalkForwardAblationRunner();
    const rep = runner.run({
      dataset_identity: 'p91-burst-cluster',
      candles,
      raw_context_items: news,
      target_asset: 'XAUUSD_GOLD',
      base_strategies: [burstStrat],
      horizon: 15,
      execution_config: createMarketExecutionConfig('XAUUSD_GOLD', { interval_us: HOUR_US }),
      replay_config: {
        lag_policy: { enforce_minimum_lag: false, min_news_lag_us: 300_000_000, min_calendar_lag_us: 15_000_000, extra_stress_lag_us: 0 },
        lag_sweep_seconds: [900, 120, 0], // unsorted & omits 300!
      },
      fusion_config: { divergence_return_window: 5, zscore_window: 10 },
      bootstrap_iterations: 150,
    });

    // Local burst overlap MUST yield block_size >= 5 (NOT 1!)
    expect(rep.strategy_ablations[0].paired_significance.block_size).toBeGreaterThanOrEqual(5);
    // M4: baseline_dsr.bh_fdr_q_value MUST be finalized (non-null when raw_p_value is non-null)
    if (rep.strategy_ablations[0].baseline_dsr.raw_p_value !== null) {
      expect(rep.strategy_ablations[0].baseline_dsr.bh_fdr_q_value).not.toBeNull();
    }
    // M5: when enforce_minimum_lag=false, effective_min_news_lag_seconds at +0s MUST be 0 (not 300!)
    expect(rep.latency_stress_sweep[0].extra_lag_seconds).toBe(0);
    expect(rep.latency_stress_sweep[0].effective_min_news_lag_seconds).toBe(0);
  });

  it('4. [H-P9-3 / H-P9-4 / M1 / H-P9-5 / M8] Pre-span exclusion in BLOCK_TIME_SHIFT & EventStudy, strictly pre-barIdx drift, & TimeframeResampler overlap/boundary guards', () => {
    const spanStart = BASE_TS;
    const spanEnd = BASE_TS + 50 * HOUR_US;

    // H-P9-3: Pre-span item (origAvail < spanStart) MUST NOT be shifted INTO [spanStart, spanEnd]!
    const preSpanAndInSpan: RawContextItem[] = [
      {
        external_id: 'pre-1',
        source: 'Reuters',
        title: 'Old historical news from 10h before dataset start',
        published_timestamp_us: spanStart - 10 * HOUR_US,
        available_timestamp_us: spanStart - 10 * HOUR_US + 5 * MIN_US,
      },
      {
        external_id: 'in-1',
        source: 'Reuters',
        title: 'In-span news',
        published_timestamp_us: spanStart + 10 * HOUR_US,
        available_timestamp_us: spanStart + 10 * HOUR_US + 5 * MIN_US,
      },
    ];
    const shifted = generateBlockTimeShiftPlacebo({
      items: preSpanAndInSpan,
      span_start_us: spanStart,
      span_end_us: spanEnd,
      seed: 123,
      shift_fraction: 0.4,
    });
    expect(shifted.audit.in_span_original_count).toBe(1);
    expect(shifted.audit.in_span_placebo_count).toBe(1); // pre-1 stayed strictly outside [spanStart, spanEnd]!
    expect(shifted.items[0].available_timestamp_us!).toBeLessThan(spanStart);

    // H-P9-4 & M1: EventStudyAnalyzer excludes pre-dataset events (< candles[0].start_time) AND pre_event drift stops strictly BEFORE barIdx!
    const candles: CanonicalCandleEvent[] = [];
    let p = 2000;
    for (let i = 0; i < 30; i++) {
      const open = p;
      // Flat through bar 9 (close[9] === 2000), huge jump DURING bar 10 (open=2000 -> close=2100) right after bullish event arrives mid-bar 10!
      const close = i === 10 ? open + 100 : open;
      candles.push(
        makeHourlyCandle(i, open, Math.max(open, close) + 2, Math.min(open, close) - 2, close),
      );
      p = close;
    }
    const replayer = new HistoricalContextReplayer();
    const replay = replayer.replay({
      dataset_identity: 'p91-es-pre',
      candles,
      raw_context_items: [
        {
          external_id: 'ancient-pre-dataset',
          source: 'Reuters',
          title: 'Middle East war escalates boosting safe-haven gold',
          published_timestamp_us: BASE_TS - 48 * HOUR_US,
          available_timestamp_us: BASE_TS - 48 * HOUR_US,
        },
        {
          external_id: 'mid-bar-10',
          source: 'Reuters',
          title: 'Middle East war escalates boosting safe-haven gold',
          published_timestamp_us: candles[10].start_time + 5 * MIN_US,
          available_timestamp_us: candles[10].start_time + 10 * MIN_US,
        },
      ],
      target_asset: 'XAUUSD_GOLD',
      fusion_config: { divergence_return_window: 5, zscore_window: 10 },
    });

    const es = new EventStudyAnalyzer().analyze({
      replay,
      replay_config: { event_study_horizons: [1, 4], event_study_pre_bars: 4 },
      fusion_config: { divergence_return_window: 5, zscore_window: 10 },
    });
    // Ancient pre-dataset event MUST be excluded => ONLY 1 qualifying event!
    expect(es.total_qualifying_events).toBe(1);
    // Pre-event drift MUST stop strictly before bar 10's jump (bars 5..9 were flat at 2000 => 0 bps, NOT +500 bps!)
    expect(es.overall_pre_event_signed_return_bps).toBe(0);

    // H-P9-5 & M8: TimeframeResampler rejects boundary-straddling candles & bad OHLCV on barsPerBucket === 1
    const straddling = [
      { ...makeHourlyCandle(0, 100, 101, 99, 100), start_time: BASE_TS + 30 * MIN_US, end_time: BASE_TS + 90 * MIN_US },
    ];
    expect(() => resampleCandlesToTimeframe(straddling, { target_timeframe: '1h' })).toThrow(
      /UNALIGNED_BUCKET_BOUNDARY|INVALID_CANDLE_SPAN/,
    );

    const badOhlc1h = [{ ...makeHourlyCandle(0, 100, 90, 95, 100) }]; // high < low!
    expect(() => resampleCandlesToTimeframe(badOhlc1h, { target_timeframe: '1h' })).toThrow(
      /INVALID_OHLCV_VALUE/,
    );
  });

  it('5. [M3 / C3 / H-P8-3 / M9] System2ContextFeatureBridge aligns p_meta_threshold with execution_config & CLIs enforce strict arg & holdout guards', () => {
    // M3: passing execution_config.p_meta_threshold without explicit input.p_meta_threshold synchronizes both!
    const candles: CanonicalCandleEvent[] = [];
    let p = 2300;
    for (let i = 0; i < 160; i++) {
      const open = p;
      const close = open + Math.sin(i * 0.2) * 10;
      candles.push(
        makeHourlyCandle(i, open, Math.max(open, close) + 3, Math.min(open, close) - 3, close),
      );
      p = close;
    }
    const batch = new ContextAwareFeatureEngine({
      fusion_config: { divergence_return_window: 5, zscore_window: 10 },
    }).computeBatch({ candles, raw_context_items: [], target_asset: 'XAUUSD_GOLD' });

    const cmp = runSystem2ContextWalkForwardComparison({
      dataset_identity: 'p91-sys2-thresh',
      candles,
      fused_snapshots: batch.snapshots,
      direction: 'LONG',
      horizon: 5,
      min_train_candles: 80,
      val_window_candles: 25,
      min_train_samples: 20,
      execution_config: createMarketExecutionConfig('XAUUSD_GOLD_STRESS', {
        interval_us: HOUR_US,
        p_meta_threshold: 0.99,
      }),
    });
    expect(cmp.price_only.simulation_result.eligible_signals).toBe(0);

    // M9 & H-P8-3: Both CLIs reject invalid --horizon, unknown --asset, and holdout paths in --context-jsonl / --out!
    const badHorizon = spawnSync(
      process.execPath,
      ['tools/research/run-phase9-ablation.mjs', '--demo', '--horizon', '0'],
      { cwd: REPO_ROOT, encoding: 'utf8' },
    );
    expect(badHorizon.status).not.toBe(0);

    const badAsset = spawnSync(
      process.execPath,
      ['tools/research/run-context-fusion.mjs', '--demo', '--asset', 'BOGUS_ASSET'],
      { cwd: REPO_ROOT, encoding: 'utf8' },
    );
    expect(badAsset.status).not.toBe(0);

    const holdoutContext = spawnSync(
      process.execPath,
      [
        'tools/research/run-context-fusion.mjs',
        '--csv-dir',
        'data/dev',
        '--context-jsonl',
        'data/holdout/news.jsonl',
      ],
      { cwd: REPO_ROOT, encoding: 'utf8' },
    );
    expect(holdoutContext.status).toBe(3);

    const holdoutOut = spawnSync(
      process.execPath,
      [
        'tools/research/run-phase9-ablation.mjs',
        '--demo',
        '--out',
        'tmp/holdout-leak',
      ],
      { cwd: REPO_ROOT, encoding: 'utf8' },
    );
    expect(holdoutOut.status).toBe(3);
  });
});
