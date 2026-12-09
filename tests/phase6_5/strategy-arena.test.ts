/**
 * QuantForge Phase 6.5 (Bagian 2 — 50% Kedua)
 * Strategy DSL, 9 Institutional/Legendary Strategies, Signal Adapter, Market Presets,
 * Head-to-Head Arena, Confluence Matrix ("Matriks Cocoklogi"), & Cost/Horizon Sweep Tests.
 */

import { describe, it, expect } from 'vitest';
import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import { canonicalSerialize, sha256Hex } from '@quantforge/signal-engine';
import {
  PNL_CONSERVATION_EPSILON,
  PaperExecutionEngine,
} from '@quantforge/paper-execution';
import {
  CompositeRuleStrategy,
  ConnorsRsiBollingerMeanReversionStrategy,
  DeterministicRandomBaselineStrategy,
  IchimokuKumoBreakoutStrategy,
  MARKET_EXECUTION_PRESETS,
  SessionLiquiditySweepStrategy,
  StrategyComparisonArena,
  SupertrendAdxMacdConfluenceStrategy,
  TechnicalIndicatorEngine,
  TtmSqueezeMomentumStrategy,
  TurtleDonchianBreakoutStrategy,
  VwapInstitutionalPullbackStrategy,
  createDefaultInstitutionalStrategySuite,
  createMarketExecutionConfig,
  generateStrategySignals,
} from '@quantforge/strategy-lab';
import type { ExternalSignalTrack, MarketPresetName } from '@quantforge/strategy-lab';

const MINUTE_US = 60_000_000;
const BASE_TS_US = 1_704_067_200_000_000; // 2024-01-01T00:00:00Z

function makeCandle(
  idx: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number,
  opts?: { instrument?: string; interval?: string; end_time?: number },
): CanonicalCandleEvent {
  const endTime = opts?.end_time ?? BASE_TS_US + (idx + 1) * MINUTE_US;
  return {
    event_id: `xau-${idx}`,
    event_type: 'CANDLE',
    provider: 'mock-local',
    instrument: opts?.instrument ?? 'XAUUSD',
    interval: opts?.interval ?? '1m',
    start_time: endTime - MINUTE_US,
    end_time: endTime,
    open: open.toFixed(6),
    high: high.toFixed(6),
    low: low.toFixed(6),
    close: close.toFixed(6),
    volume: volume.toFixed(4),
    quote_volume: (close * volume).toFixed(4),
    trade_count: 20,
    is_closed: true,
    timestamps: { event_time: endTime, ingest_time: endTime, receive_time: endTime },
  };
}

/**
 * Rich multi-regime deterministic Gold (XAUUSD) series containing:
 *  - Macro uptrend & pullback (VWAP, Connors, Ichimoku, CTA)
 *  - Tight volatility compression followed by breakout (TTM Squeeze, Turtle Donchian)
 *  - Downtrend reversal & liquidity sweep wicks (SMC Liquidity Sweep)
 */
function buildMultiRegimeXauusdCandles(count = 420): CanonicalCandleEvent[] {
  const candles: CanonicalCandleEvent[] = [];
  let price = 2000.0;
  for (let i = 0; i < count; i++) {
    const open = price;
    let close = open;
    let extraHigh = 1.8;
    let extraLow = 1.8;
    let volume = 120 + ((i * 31) % 140);

    if (i < 120) {
      // Steady macro uptrend with periodic ripples
      close = open + 0.55 + Math.sin(i * 0.22) * 1.4;
      volume += 40;
    } else if (i < 155) {
      // Tight volatility compression (TTM Squeeze ON: tiny closes, wider wicks)
      close = open + (i % 2 === 0 ? 0.08 : -0.07);
      extraHigh = 4.5;
      extraLow = 4.5;
    } else if (i < 220) {
      // Strong bullish breakout expansion (TTM release + Turtle + CTA)
      close = open + 1.85 + Math.sin(i * 0.15) * 0.8;
      volume += 180;
    } else if (i < 235) {
      // Sharp oversold pullback inside macro uptrend (Connors RSI+BB dip)
      close = open - 4.2;
      volume += 90;
    } else if (i < 330) {
      // Bearish breakdown regime (Supertrend flip -1, Ichimoku bearish)
      close = open - 1.35 + Math.cos(i * 0.19) * 1.1;
      volume += 110;
    } else {
      // Recovery & range sweep
      close = open + 1.15 + Math.sin(i * 0.25) * 1.6;
      volume += 130;
    }

    const high = Math.max(open, close) + extraHigh;
    const low = Math.max(50, Math.min(open, close) - extraLow);
    candles.push(makeCandle(i, open, high, low, close, volume));
    price = close;
  }
  return candles;
}

describe('Phase 6.5 (Bagian 2) — Strategy DSL, Multi-Asset Presets, Adapter, & Confluence Arena', () => {
  it('1. All 9 built-in strategies instantiate cleanly with unique strategy_id & sensitive SHA-256 config hashes', () => {
    const suite = createDefaultInstitutionalStrategySuite({ random_seed: 42 });
    expect(suite.length).toBe(8);

    const ids = new Set(suite.map((s) => s.metadata.strategy_id));
    expect(ids.size).toBe(8);

    for (const strat of suite) {
      expect(strat.strategy_config_hash).toMatch(/^[a-f0-9]{64}$/);
      expect(Object.isFrozen(strat.metadata)).toBe(true);
      expect(Object.isFrozen(strat.config)).toBe(true);
    }

    // Mutating any parameter changes strategy_config_hash
    const t1 = new TurtleDonchianBreakoutStrategy({ min_adx: 18 });
    const t2 = new TurtleDonchianBreakoutStrategy({ min_adx: 25 });
    expect(t1.strategy_config_hash).not.toBe(t2.strategy_config_hash);

    // Invalid random baseline config throws explicitly
    expect(() => new DeterministicRandomBaselineStrategy({ signal_probability: 0 })).toThrow(
      /INVALID_STRATEGY_CONFIG/,
    );
    expect(() => new DeterministicRandomBaselineStrategy({ signal_probability: 1.5 })).toThrow(
      /INVALID_STRATEGY_CONFIG/,
    );
  });

  it('2. SMC SessionLiquiditySweepStrategy enforces UTC session window & fires on crafted stop-hunt sweep', () => {
    // 25 flat-range bars at 2000..2004 during London session (09:00 UTC), then bar 25 sweeps below 2000 and closes strong bullish
    const londonBaseTs = BASE_TS_US + 9 * 3_600_000_000;
    const candles: CanonicalCandleEvent[] = [];
    for (let i = 0; i < 25; i++) {
      // Gradually drifting down so RSI enters oversold territory
      const c = 2020 - i * 0.7;
      candles.push(
        makeCandle(i, c + 0.3, c + 0.6, c - 0.5, c, 100, {
          end_time: londonBaseTs + (i + 1) * MINUTE_US,
        }),
      );
    }
    // Bar 25: sweeps sharply below prior Donchian low, snaps back bullish with long lower wick
    const prevLow = Number(candles[24].low);
    candles.push(
      makeCandle(25, prevLow + 0.2, prevLow + 1.0, prevLow - 4.0, prevLow + 0.8, 300, {
        end_time: londonBaseTs + 26 * MINUTE_US,
      }),
    );

    const engine = new TechnicalIndicatorEngine({ donchian_period: 10, rsi_period: 10 });
    const snaps = engine.computeBatch(candles);

    const smcLondon = new SessionLiquiditySweepStrategy({
      session_start_utc_hour: 7,
      session_end_utc_hour: 20,
      oversold_rsi: 45,
      min_wick_to_body_ratio: 1.5,
    });
    const decisionInSession = smcLondon.evaluate({
      candle: candles[25],
      candle_index: 25,
      indicators: snaps[25],
      prev_indicators: snaps[24],
      prev_candle: candles[24],
    });
    expect(decisionInSession.action).toBe('LONG_HYPOTHESIS');
    expect(decisionInSession.reason).toBe('SMC_SELL_SIDE_LIQUIDITY_SWEEP');

    // Same bar rejected when restricted to Asian hours (00:00-05:00 UTC)
    const smcAsiaOnly = new SessionLiquiditySweepStrategy({
      session_start_utc_hour: 0,
      session_end_utc_hour: 5,
      oversold_rsi: 45,
    });
    const decisionOutOfSession = smcAsiaOnly.evaluate({
      candle: candles[25],
      candle_index: 25,
      indicators: snaps[25],
      prev_indicators: snaps[24],
      prev_candle: candles[24],
    });
    expect(decisionOutOfSession.action).toBe('ABSTAIN');
    expect(decisionOutOfSession.reason).toBe('OUTSIDE_LIQUIDITY_SESSION');
  });

  it('3. CompositeRuleStrategy supports custom user rules + abstain_on_conflict, and StrategyToSignalAdapter passes PaperExecutionEngine with 0 rejections & PnL conservation <= 1e-12', () => {
    const candles = buildMultiRegimeXauusdCandles(360);
    const indEngine = new TechnicalIndicatorEngine();
    const snaps = indEngine.computeBatch(candles);

    const customUserStrategy = new CompositeRuleStrategy({
      strategy_id: 'user_ema_rsi_vwap_custom',
      display_name: 'Custom User EMA + RSI + VWAP',
      target_markets: ['XAUUSD_GOLD', 'CRYPTO'],
      rule_parameters: { rsi_floor: 50, adx_min: 15 },
      long_all: [
        {
          name: 'ema_fast_above_mid',
          test: (ctx) =>
            ctx.indicators.ema_fast !== null &&
            ctx.indicators.ema_mid !== null &&
            ctx.indicators.ema_fast > ctx.indicators.ema_mid,
        },
        {
          name: 'rsi_above_50',
          test: (ctx) => ctx.indicators.rsi !== null && ctx.indicators.rsi > 50,
        },
      ],
      short_all: [
        {
          name: 'ema_fast_below_mid',
          test: (ctx) =>
            ctx.indicators.ema_fast !== null &&
            ctx.indicators.ema_mid !== null &&
            ctx.indicators.ema_fast < ctx.indicators.ema_mid,
        },
        {
          name: 'rsi_below_50',
          test: (ctx) => ctx.indicators.rsi !== null && ctx.indicators.rsi < 50,
        },
      ],
    });

    // Conflict-abstain test
    const conflictStrat = new CompositeRuleStrategy({
      strategy_id: 'conflict_test',
      display_name: 'Conflict Abstain Test',
      long_all: [{ name: 'always_true_l', test: () => true }],
      short_all: [{ name: 'always_true_s', test: () => true }],
      abstain_on_conflict: true,
    });
    expect(
      conflictStrat.evaluate({
        candle: candles[50],
        candle_index: 50,
        indicators: snaps[50],
        prev_indicators: snaps[49],
        prev_candle: candles[49],
      }).action,
    ).toBe('ABSTAIN');

    const { bundle, resolver } = generateStrategySignals(customUserStrategy, candles, snaps, {
      horizon: 15,
      dataset_identity: 'xauusd-synth-360',
      min_cooldown_bars: 5,
    });

    expect(bundle.signals.length).toBeGreaterThan(5);
    expect(bundle.long_signals).toBeGreaterThan(0);
    expect(bundle.short_signals).toBeGreaterThan(0);

    // Cooldown spacing verified
    for (let i = 1; i < bundle.signals.length; i++) {
      expect(
        bundle.signals[i].decision_candle_index - bundle.signals[i - 1].decision_candle_index,
      ).toBeGreaterThan(5);
    }

    // Run directly through Phase 6.1 PaperExecutionEngine with authoritative resolver
    const execCfg = createMarketExecutionConfig('XAUUSD_GOLD');
    const paperEngine = new PaperExecutionEngine(execCfg);
    const runOut = paperEngine.run({
      admission_mode: 'SINGLE_MODEL',
      dataset_identity: 'xauusd-synth-360',
      candles,
      signals: bundle.signals,
      logistic_model_id: bundle.artifact_model_id,
      ridge_model_id: bundle.artifact_model_id,
      signal_config_hash: bundle.signal_config_hash,
      resolver,
    });

    expect(runOut.result.admission_rejected_signals).toBe(0);
    expect(runOut.result.builder_rejected_signals).toBe(0);
    expect(runOut.result.eligible_signals).toBe(bundle.signals.length);
    expect(runOut.result.closed_positions).toBeGreaterThan(0);

    // PnL conservation <= 1e-12 on every closed position
    for (const pos of runOut.result.positions) {
      if (pos.exit_candle_index !== null) {
        const expectedNet = pos.gross_pnl! - pos.entry_fee - pos.exit_fee!;
        expect(Math.abs(pos.net_pnl! - expectedNet)).toBeLessThanOrEqual(PNL_CONSERVATION_EPSILON);
      }
    }
  });

  it('4. Zero-Leakage Future-Mutation Invariance across full StrategyToSignalAdapter pipeline', () => {
    const baseCandles = buildMultiRegimeXauusdCandles(320);
    const mutatedCandles = baseCandles.map((c, idx) =>
      idx >= 220
        ? makeCandle(
            idx,
            Number(c.open) * 4,
            Number(c.high) * 5,
            Number(c.low) * 2,
            Number(c.close) * 4.5,
            Number(c.volume) * 20,
          )
        : c,
    );

    const indA = new TechnicalIndicatorEngine().computeBatch(baseCandles);
    const indB = new TechnicalIndicatorEngine().computeBatch(mutatedCandles);
    const suite = createDefaultInstitutionalStrategySuite({ random_seed: 7 });

    for (const strat of suite) {
      const sigA = generateStrategySignals(strat, baseCandles, indA, {
        horizon: 15,
        dataset_identity: 'leak-check',
      }).bundle.signals.filter((s) => s.decision_candle_index < 220);

      const sigB = generateStrategySignals(strat, mutatedCandles, indB, {
        horizon: 15,
        dataset_identity: 'leak-check',
      }).bundle.signals.filter((s) => s.decision_candle_index < 220);

      expect(sha256Hex(canonicalSerialize(sigA))).toBe(sha256Hex(canonicalSerialize(sigB)));
    }
  });

  it('5. StrategyComparisonArena produces bit-identical Leaderboard, exact Confluence Matrix ("Matriks Cocoklogi"), and supports External Tracks', () => {
    const candles = buildMultiRegimeXauusdCandles(420);
    const arena = new StrategyComparisonArena();

    // Construct 2 deterministic strategies with known exact overlap & conflict bars
    const stratA = new CompositeRuleStrategy({
      strategy_id: 'alpha_strat',
      display_name: 'Alpha Strategy',
      long_all: [{ name: 'bars_50_60_70', test: (c) => [50, 60, 70].includes(c.candle_index) }],
      short_all: [{ name: 'bar_80', test: (c) => c.candle_index === 80 }],
    });
    const stratB = new CompositeRuleStrategy({
      strategy_id: 'beta_strat',
      display_name: 'Beta Strategy',
      long_all: [{ name: 'bars_50_90', test: (c) => [50, 90].includes(c.candle_index) }],
      short_all: [{ name: 'bars_60_80', test: (c) => [60, 80].includes(c.candle_index) }],
    });

    // External track (simulating System 1 + System 2 OOS signals) firing LONG at bar 50
    const indSnaps = new TechnicalIndicatorEngine().computeBatch(candles);
    const extBundle = generateStrategySignals(
      new CompositeRuleStrategy({
        strategy_id: 'ml_sys12_mock',
        display_name: 'QuantForge System 1+2 Track',
        long_all: [{ name: 'bar_50', test: (c) => c.candle_index === 50 }],
        short_all: [],
      }),
      candles,
      indSnaps,
      { horizon: 15, dataset_identity: 'confluence-exact' },
    ).bundle;

    const externalTrack: ExternalSignalTrack = {
      track_id: 'quantforge_ml_oos',
      display_name: 'QuantForge System 1+2 OOS',
      signals: extBundle.signals,
      logistic_model_id: extBundle.artifact_model_id,
      ridge_model_id: extBundle.artifact_model_id,
      signal_config_hash: extBundle.signal_config_hash,
    };

    const report1 = arena.compare({
      dataset_identity: 'confluence-exact',
      candles,
      strategies: [stratA, stratB],
      external_tracks: [externalTrack],
      horizon: 15,
      execution_config: createMarketExecutionConfig('XAUUSD_GOLD'),
    });
    const report2 = arena.compare({
      dataset_identity: 'confluence-exact',
      candles,
      strategies: [stratA, stratB],
      external_tracks: [externalTrack],
      horizon: 15,
      execution_config: createMarketExecutionConfig('XAUUSD_GOLD'),
    });

    // Bit-identical replay hash
    expect(report1.comparison_report_hash).toBe(report2.comparison_report_hash);
    expect(report1.leaderboard.length).toBe(3);
    expect(report1.leaderboard.map((e) => e.rank)).toEqual([1, 2, 3]);
    expect(Object.isFrozen(report1)).toBe(true);

    // Exact Confluence Matrix check for (alpha_strat, beta_strat):
    // bar 50: BOTH LONG
    // bar 60: CONFLICT (A=LONG, B=SHORT)
    // bar 70: ONLY A (LONG)
    // bar 80: BOTH SHORT
    // bar 90: ONLY B (LONG)
    // union = 5 bars, agreed = 2 => agreement_rate = 2/5 = 0.4
    const pairAB = report1.confluence_matrix.find(
      (p) => p.strategy_a_id === 'alpha_strat' && p.strategy_b_id === 'beta_strat',
    )!;
    expect(pairAB).toBeDefined();
    expect(pairAB.both_long_bars).toBe(1);
    expect(pairAB.both_short_bars).toBe(1);
    expect(pairAB.conflict_bars).toBe(1);
    expect(pairAB.only_a_bars).toBe(1);
    expect(pairAB.only_b_bars).toBe(1);
    expect(pairAB.union_active_bars).toBe(5);
    expect(pairAB.agreement_rate).toBeCloseTo(0.4, 12);
    expect(pairAB.agreed_closed_trades).toBe(2);
    expect(pairAB.a_only_closed_trades).toBe(1);
    expect(pairAB.b_only_closed_trades).toBe(1);
    expect(pairAB.agreed_avg_net_return_bps).not.toBeNull();
  });

  it('6. Multi-Asset Presets & Cost/Horizon Sensitivity Sweep accurately measure execution drag (bps) and reject invalid inputs', () => {
    const presetNames: MarketPresetName[] = [
      'CRYPTO_SPOT',
      'XAUUSD_GOLD',
      'FOREX_MAJOR',
      'US_EQUITIES',
      'ZERO_FRICTION',
    ];
    for (const p of presetNames) {
      expect(MARKET_EXECUTION_PRESETS[p]).toBeDefined();
      const cfg = createMarketExecutionConfig(p);
      expect(cfg.execution_config_hash).toMatch(/^[a-f0-9]{64}$/);
    }
    expect(() => createMarketExecutionConfig('INVALID_MARKET' as MarketPresetName)).toThrow(
      /UNKNOWN_MARKET_PRESET/,
    );

    const candles = buildMultiRegimeXauusdCandles(360);
    const strategies = [
      new TurtleDonchianBreakoutStrategy({ min_adx: 10, require_supertrend_alignment: false }),
      new TtmSqueezeMomentumStrategy({ require_cmf_confirmation: false, min_roc_abs: 0 }),
      new VwapInstitutionalPullbackStrategy(),
      new IchimokuKumoBreakoutStrategy({ min_adx: 10 }),
      new SupertrendAdxMacdConfluenceStrategy({ min_adx: 10, require_ema200_filter: false }),
      new ConnorsRsiBollingerMeanReversionStrategy({ require_ema200_trend: false }),
      new DeterministicRandomBaselineStrategy({ seed: 99, signal_probability: 0.15 }),
    ];

    const arena = new StrategyComparisonArena();
    const sweepCrypto = arena.runCostAndHorizonSweep({
      dataset_identity: 'sweep-test',
      candles,
      strategies,
      horizons: [5, 15],
      preset: 'CRYPTO_SPOT',
    });

    expect(sweepCrypto.entries.length).toBe(strategies.length * 2);
    expect(sweepCrypto.sweep_report_hash).toMatch(/^[a-f0-9]{64}$/);

    // For every cell with >= 1 closed trade under CRYPTO_SPOT (12 bps round-trip friction),
    // execution_drag_bps MUST be strictly positive (~12 bps)!
    const tradedCells = sweepCrypto.entries.filter((e) => e.realistic_closed_trades > 0);
    expect(tradedCells.length).toBeGreaterThanOrEqual(4);
    for (const cell of tradedCells) {
      expect(cell.execution_drag_bps).toBeGreaterThan(10);
      expect(cell.execution_drag_bps).toBeLessThan(15);
    }

    // Error guards
    expect(() =>
      arena.compare({
        dataset_identity: 'empty',
        candles: [],
        strategies,
        horizon: 15,
      }),
    ).toThrow(/EMPTY_CANDLES/);

    expect(() =>
      arena.compare({
        dataset_identity: 'dup',
        candles,
        strategies: [strategies[0], strategies[0]],
        horizon: 15,
      }),
    ).toThrow(/DUPLICATE_STRATEGY_ID/);
  });
});
