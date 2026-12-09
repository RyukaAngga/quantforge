/**
 * QuantForge Phase 8 (Bagian 2 — 50% Kedua)
 * ContextGatedStrategyWrapper, Native Hybrid Strategies, System 2 ML Expanding Walk-Forward
 * Bridge (-> Phase 6.1 PaperExecutionEngine FOLD_MANIFEST_SET), & ContextAblationComparator Tests.
 */

import { describe, it, expect } from 'vitest';
import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import {
  CompositeRuleStrategy,
  createMarketExecutionConfig,
} from '@quantforge/strategy-lab';
import type { RawContextItem } from '@quantforge/context-intelligence';
import {
  ContextAblationComparator,
  ContextAwareFeatureEngine,
  ContextGatedStrategyWrapper,
  MacroCatalystBreakoutStrategy,
  SentimentPriceDivergenceStrategy,
  runSystem2ContextWalkForwardComparison,
} from '@quantforge/context-fusion';

const HOUR_US = 3_600_000_000;
const BASE_TS = 1_714_521_600_000_000; // 2024-05-01T00:00:00Z

function makeHourlyCandle(
  idx: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume = 1000,
): CanonicalCandleEvent {
  const endTime = BASE_TS + (idx + 1) * HOUR_US;
  return {
    event_id: `p8b-1h-${idx}`,
    event_type: 'CANDLE',
    provider: 'mock-local',
    instrument: 'XAUUSD',
    interval: '1h',
    start_time: endTime - HOUR_US,
    end_time: endTime,
    open: open.toFixed(6),
    high: high.toFixed(6),
    low: low.toFixed(6),
    close: close.toFixed(6),
    volume: volume.toFixed(4),
    quote_volume: (close * volume).toFixed(4),
    trade_count: 100,
    is_closed: true,
    timestamps: { event_time: endTime, ingest_time: endTime, receive_time: endTime },
  };
}

/**
 * Generates deterministic 1h XAUUSD candles where hawkish/dovish macro shocks create
 * realistic directional drift so both gating, hybrid strategies, and System 2 ML can be verified.
 */
function buildMacroDrivenHourlySeries(count = 220): {
  candles: CanonicalCandleEvent[];
  news: RawContextItem[];
} {
  const candles: CanonicalCandleEvent[] = [];
  const news: RawContextItem[] = [];
  let price = 2300.0;

  for (let i = 0; i < count; i++) {
    const open = price;
    let drift = Math.sin(i * 0.18) * 3.0;
    // Hawkish Fed shock windows (bearish for Gold)
    if ((i >= 55 && i <= 65) || (i >= 130 && i <= 140)) {
      drift = -9.5;
    }
    // Geopolitical safe-haven / dovish Powell windows (bullish for Gold)
    if ((i >= 90 && i <= 105) || (i >= 170 && i <= 185)) {
      drift = 10.5;
    }
    const close = Math.max(1500, open + drift);
    const wick = 4.0 + (i % 3) * 1.2;
    candles.push(makeHourlyCandle(i, open, Math.max(open, close) + wick, Math.min(open, close) - wick, close));
    price = close;
  }

  // Place strictly causal news slightly BEFORE each macro drift regime (bounds-safe for any count)
  const scheduled: Array<{ idx: number; item: Omit<RawContextItem, 'published_timestamp_us' | 'available_timestamp_us'> }> = [
    {
      idx: 53,
      item: {
        external_id: 'hawk-1',
        source: 'Federal Reserve',
        title: 'Fed Chair Jerome Powell remarks warn rates will stay higher for longer',
      },
    },
    {
      idx: 89,
      item: {
        external_id: 'geo-1',
        source: 'Reuters',
        title: 'Middle East war escalates sharply after missile strike boosting safe-haven gold',
      },
    },
    {
      idx: 129,
      item: {
        external_id: 'hawk-2',
        source: 'Bloomberg',
        title: 'US CPI inflation surges hotter than expected pressuring bullion',
      },
    },
    {
      idx: 169,
      item: {
        external_id: 'dove-2',
        source: 'Federal Reserve',
        title: 'Jerome Powell signals unexpected rate cut in Jackson Hole speech',
      },
    },
  ];
  for (const s of scheduled) {
    if (s.idx < candles.length) {
      news.push({
        ...s.item,
        published_timestamp_us: candles[s.idx].end_time,
        available_timestamp_us: candles[s.idx].end_time,
      });
    }
  }

  return { candles, news };
}

describe('Phase 8 (Bagian 2) — Context-Gated Wrappers, Hybrid Strategies, System 2 ML Bridge, & Ablation', () => {
  it('1. ContextGatedStrategyWrapper enforces Shock Guard, Confluence Filter, and Confidence Scaling', () => {
    const { candles, news } = buildMacroDrivenHourlySeries(120);
    const fusionEngine = new ContextAwareFeatureEngine({
      fusion_config: { divergence_return_window: 10, zscore_window: 20 },
    });
    const batch = fusionEngine.computeBatch({
      candles,
      raw_context_items: news,
      target_asset: 'XAUUSD_GOLD',
    });

    // Dummy strategy that always fires LONG
    const alwaysLong = new CompositeRuleStrategy({
      strategy_id: 'always_long_test',
      display_name: 'Always Long Test',
      long_all: [{ name: 'true', test: () => true }],
      short_all: [],
    });

    const gated = new ContextGatedStrategyWrapper(alwaysLong, batch.snapshots, {
      enable_shock_guard: true,
      enable_confluence_filter: true,
      enable_confidence_scaling: true,
      min_context_confidence: 0.20,
      max_opposing_sentiment: 0.20,
    });

    // At bar 54 (1h after hawkish Powell speech -> LEADER_SHOCK_TURBULENCE): blocked by shock guard!
    const decShock = gated.evaluate({
      candle: candles[54],
      candle_index: 54,
      indicators: batch.snapshots[54].indicator_snapshot,
      prev_indicators: batch.snapshots[53].indicator_snapshot,
      prev_candle: candles[53],
    });
    expect(decShock.action).toBe('ABSTAIN');
    expect(decShock.reason).toContain('CTX_SHOCK_GUARD_BLOCKED');

    // Disable shock guard -> still blocked by Confluence Filter because hawkish Powell opposes LONG Gold!
    const gatedNoShock = new ContextGatedStrategyWrapper(alwaysLong, batch.snapshots, {
      enable_shock_guard: false,
      enable_confluence_filter: true,
      min_context_confidence: 0.20,
      max_opposing_sentiment: 0.20,
    });
    const decOpposed = gatedNoShock.evaluate({
      candle: candles[54],
      candle_index: 54,
      indicators: batch.snapshots[54].indicator_snapshot,
      prev_indicators: batch.snapshots[53].indicator_snapshot,
      prev_candle: candles[53],
    });
    expect(decOpposed.action).toBe('ABSTAIN');
    expect(decOpposed.reason).toContain('CTX_CONFLUENCE_OPPOSED');

    // At bar 91 (bullish safe-haven war escalation for Gold -> aligns with LONG!): approved & confidence boosted!
    const decAligned = gated.evaluate({
      candle: candles[91],
      candle_index: 91,
      indicators: batch.snapshots[91].indicator_snapshot,
      prev_indicators: batch.snapshots[90].indicator_snapshot,
      prev_candle: candles[90],
    });
    expect(decAligned.action).toBe('LONG_HYPOTHESIS');
    expect(decAligned.reason).toContain('CTX_APPROVED');
    expect(decAligned.confidence).toBeGreaterThan(0.75);
  });

  it('2. Native Hybrid Strategies (MacroCatalystBreakout & SentimentPriceDivergence) fire on aligned catalyst/divergence bars', () => {
    const { candles, news } = buildMacroDrivenHourlySeries(140);
    const fusionEngine = new ContextAwareFeatureEngine({
      fusion_config: { divergence_return_window: 10, zscore_window: 20 },
    });
    const batch = fusionEngine.computeBatch({
      candles,
      raw_context_items: news,
      target_asset: 'XAUUSD_GOLD',
    });

    const macroStrat = new MacroCatalystBreakoutStrategy(batch.snapshots, {
      min_context_confidence: 0.15,
      min_abs_sentiment: 0.20,
      min_catalyst_intensity: 0.20,
    });
    const divStrat = new SentimentPriceDivergenceStrategy(batch.snapshots, {
      min_abs_divergence: 0.35,
      min_context_confidence: 0.15,
    });

    let macroFires = 0;
    let divFires = 0;
    for (let i = 1; i < candles.length; i++) {
      const ctx = {
        candle: candles[i],
        candle_index: i,
        indicators: batch.snapshots[i].indicator_snapshot,
        prev_indicators: batch.snapshots[i - 1].indicator_snapshot,
        prev_candle: candles[i - 1],
      };
      if (macroStrat.evaluate(ctx).action !== 'ABSTAIN') macroFires++;
      if (divStrat.evaluate(ctx).action !== 'ABSTAIN') divFires++;
    }

    expect(macroFires).toBeGreaterThan(0);
    expect(divFires).toBeGreaterThan(0);
  });

  it('3. System2ContextFeatureBridge runs purged Expanding Walk-Forward (PRICE_ONLY vs PRICE_PLUS_CONTEXT) into Phase 6.1 PaperExecutionEngine FOLD_MANIFEST_SET with 0 admission rejections', () => {
    const { candles, news } = buildMacroDrivenHourlySeries(220);
    const fusionEngine = new ContextAwareFeatureEngine({
      fusion_config: { divergence_return_window: 10, zscore_window: 20 },
    });
    const batch = fusionEngine.computeBatch({
      candles,
      raw_context_items: news,
      target_asset: 'XAUUSD_GOLD',
    });

    const execCfg = createMarketExecutionConfig('XAUUSD_GOLD', { interval_us: HOUR_US });

    const cmp1 = runSystem2ContextWalkForwardComparison({
      dataset_identity: 'p8-sys2-xauusd-1h',
      candles,
      fused_snapshots: batch.snapshots,
      direction: 'LONG',
      horizon: 5,
      min_train_candles: 90,
      val_window_candles: 30,
      min_train_samples: 25,
      p_meta_threshold: 0.5,
      execution_config: execCfg,
    });

    const cmp2 = runSystem2ContextWalkForwardComparison({
      dataset_identity: 'p8-sys2-xauusd-1h',
      candles,
      fused_snapshots: batch.snapshots,
      direction: 'LONG',
      horizon: 5,
      min_train_candles: 90,
      val_window_candles: 30,
      min_train_samples: 25,
      p_meta_threshold: 0.5,
      execution_config: execCfg,
    });

    // Bit-identical replay hash
    expect(cmp1.comparison_hash).toBe(cmp2.comparison_hash);
    expect(cmp1.price_only.evaluated_folds).toBeGreaterThanOrEqual(3);
    expect(cmp1.price_plus_context.evaluated_folds).toBe(cmp1.price_only.evaluated_folds);
    expect(cmp1.price_only.oos_sample_count).toBeGreaterThan(30);
    expect(cmp1.price_plus_context.oos_sample_count).toBe(cmp1.price_only.oos_sample_count);

    // Executed cleanly in Phase 6.1 FOLD_MANIFEST_SET mode with ZERO admission rejections!
    expect(cmp1.price_only.simulation_result.admission_mode).toBe('FOLD_MANIFEST_SET');
    expect(cmp1.price_plus_context.simulation_result.admission_mode).toBe('FOLD_MANIFEST_SET');
    expect(cmp1.price_only.simulation_result.admission_rejected_signals).toBe(0);
    expect(cmp1.price_plus_context.simulation_result.admission_rejected_signals).toBe(0);
    expect(cmp1.price_only.classification_metrics.roc_auc).not.toBeNull();
    expect(cmp1.price_plus_context.classification_metrics.roc_auc).not.toBeNull();
  });

  it('4. ContextAblationComparator quantifies blocked losing trades accurately & produces bit-identical report hash', () => {
    const { candles, news } = buildMacroDrivenHourlySeries(180);

    // Strategy that enters LONG right before both hawkish dumps (bars 54, 130) AND before bullish safe-haven rally (bar 91)
    const testStrat = new CompositeRuleStrategy({
      strategy_id: 'ablation_probe_strat',
      display_name: 'Ablation Probe Strategy',
      long_all: [{ name: 'probe_bars', test: (c) => [54, 91, 130].includes(c.candle_index) }],
      short_all: [],
    });

    const comparator = new ContextAblationComparator();
    const execCfg = createMarketExecutionConfig('XAUUSD_GOLD', { interval_us: HOUR_US });

    const r1 = comparator.run({
      dataset_identity: 'p8-ablation-exact',
      candles,
      raw_context_items: news,
      target_asset: 'XAUUSD_GOLD',
      base_strategies: [testStrat],
      horizon: 5,
      execution_config: execCfg,
      fusion_config: { divergence_return_window: 10, zscore_window: 20 },
      include_hybrid_strategies: true,
    });
    const r2 = comparator.run({
      dataset_identity: 'p8-ablation-exact',
      candles,
      raw_context_items: news,
      target_asset: 'XAUUSD_GOLD',
      base_strategies: [testStrat],
      horizon: 5,
      execution_config: execCfg,
      fusion_config: { divergence_return_window: 10, zscore_window: 20 },
      include_hybrid_strategies: true,
    });

    expect(r1.ablation_report_hash).toBe(r2.ablation_report_hash);
    // Honest N_trials = 2 * 1 base + 2 hybrids = 4
    expect(r1.total_trials_evaluated).toBe(4);
    expect(r1.hybrid_strategies.length).toBe(2);

    const pair = r1.paired_ablations[0];
    expect(pair.baseline_closed_trades).toBe(3); // bars 54 (loser), 91 (winner), 130 (loser)
    expect(pair.gated_closed_trades).toBe(1); // ONLY bar 91 (winner) passes!
    expect(pair.blocked_trades_count).toBe(2); // bars 54 & 130 blocked!
    // Blocked trades were sharp hawkish dumps => average return of blocked trades MUST be strongly negative!
    expect(pair.blocked_trades_avg_net_return_bps!).toBeLessThan(-100);
    // Blocking the 2 losers strictly improved average return & net PnL!
    expect(pair.filter_value_added_bps).toBeGreaterThan(100);
    expect(pair.delta_net_pnl_usdt).toBeGreaterThan(0);
  });
});
