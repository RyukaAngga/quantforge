/**
 * QuantForge Phase 6b — ExecutionConfig, Clock, Ordering, Latency, Slippage, & Order Matching Tests.
 *
 * Covers: P6-R5, P6-R6, P6-R8, P6-R14, P6-R17, P6-R26, P6-R38, P6-R39, P6-R45,
 *         P6-R47, P6-R50, P6-R51, P6-R55, P6-R56, P6-R59, P6-R62, P6-R64, P6-R66.
 */

import { describe, it, expect } from 'vitest';
import { ResearchSignalBuilder } from '@quantforge/signal-engine';
import {
  createExecutionConfig,
  SimulationClock,
  TimestampOverflowError,
  compareCandles,
  compareMarketEvents,
  comparePhase2Trades,
  compareSameTimestampFills,
  computeLatencyUs,
  computeExecutionTiming,
  computeDecisionLockedVolatility,
  computeSlippageRate,
  applySlippage,
  findNextEligibleEntryCandleIndex,
  computeClosedPositionPnl,
  PNL_CONSERVATION_EPSILON,
  PaperExecutionEngine,
} from '../../services/paper-execution/src/index.js';
import type { ExecutionConfigOptions } from '../../services/paper-execution/src/index.js';
import {
  BASE_TIMESTAMP_US,
  DEFAULT_DATASET_IDENTITY,
  DEFAULT_LOGISTIC_MODEL_ID,
  DEFAULT_RIDGE_MODEL_ID,
  ONE_MINUTE_US,
  makeCandle,
  makeCandleSeries,
  makeCandidate,
  makeFeatureSnapshot,
  makeLogisticPrediction,
  makeRidgePrediction,
  makeTrade,
} from './helpers/test-fixtures.js';

describe('Phase 6b — ExecutionConfig, Clock, Ordering, Latency, Slippage & Matcher', () => {
  it('(1) ExecutionConfig enforces all §34 bounds and P6-R62 hash sensitivity across every single field', () => {
    const base = createExecutionConfig();
    expect(Object.isFrozen(base)).toBe(true);
    expect(base.execution_config_hash).toMatch(/^[0-9a-f]{64}$/);

    // P6-R62: mutating EVERY SINGLE behavior-affecting parameter MUST change execution_config_hash
    const singleMutations: Array<[keyof ExecutionConfigOptions, ExecutionConfigOptions]> = [
      ['p_meta_threshold', { p_meta_threshold: 0.6 }],
      ['min_predicted_return', { min_predicted_return: 0.001 }],
      ['max_stale_tolerance_us', { max_stale_tolerance_us: 60_000_000 }],
      ['target_notional_usdt', { target_notional_usdt: 20_000 }],
      ['initial_equity_usdt', { initial_equity_usdt: 250_000 }],
      ['interval_us', { interval_us: 300_000_000 }],
      ['latency_mode', { latency_mode: 'ZERO_LATENCY' }],
      ['fixed_latency_us', { fixed_latency_us: 25_000 }],
      ['min_latency_us', { min_latency_us: 1_000 }],
      ['max_latency_us', { max_latency_us: 20_000 }],
      ['slippage_model', { slippage_model: 'HALF_SPREAD_PLUS_VOLATILITY' }],
      ['fixed_slippage_bps', { fixed_slippage_bps: 2.5 }],
      ['spread_bps', { spread_bps: 4.0 }],
      ['volatility_multiplier', { volatility_multiplier: 0.25 }],
      ['volatility_window', { volatility_window: 30 }],
      ['taker_fee_bps', { taker_fee_bps: 10.0 }],
      ['max_fill_wait_us', { max_fill_wait_us: 120_000_000 }],
      ['simulation_seed', { simulation_seed: 99 }],
    ];
    expect(singleMutations).toHaveLength(18);
    for (const [field, override] of singleMutations) {
      const mutated = createExecutionConfig(override);
      expect(mutated.execution_config_hash, `field "${field}" must change hash`).not.toBe(
        base.execution_config_hash,
      );
    }

    // Invalid bounds throw explicitly (never silently clamped)
    expect(() => createExecutionConfig({ target_notional_usdt: 0 })).toThrow();
    expect(() => createExecutionConfig({ initial_equity_usdt: -100 })).toThrow();
    expect(() => createExecutionConfig({ interval_us: 0 })).toThrow();
    expect(() => createExecutionConfig({ fixed_latency_us: -1 })).toThrow();
    expect(() => createExecutionConfig({ min_latency_us: 20, max_latency_us: 10 })).toThrow();
    expect(() => createExecutionConfig({ fixed_slippage_bps: 10_000 })).toThrow();
    expect(() => createExecutionConfig({ spread_bps: 20_000 })).toThrow();
    expect(() => createExecutionConfig({ volatility_window: 1 })).toThrow();
    expect(() => createExecutionConfig({ taker_fee_bps: -0.1 })).toThrow();
    expect(() => createExecutionConfig({ taker_fee_bps: 10_000 })).toThrow();
    expect(() => createExecutionConfig({ max_fill_wait_us: -1 })).toThrow();
    expect(() => createExecutionConfig({ simulation_seed: 1.5 })).toThrow();
  });

  it('(2) SimulationClock is strictly monotonic and safe timestamp arithmetic throws TimestampOverflowError', () => {
    const clock = new SimulationClock(100);
    expect(clock.nowUs()).toBe(100);
    expect(clock.advance(250)).toBe(250);
    expect(clock.advance(150)).toBe(250); // monotonic non-decreasing
    expect(() => clock.advance(-1)).toThrow(TimestampOverflowError);

    const cfg = createExecutionConfig({ latency_mode: 'FIXED_LATENCY', fixed_latency_us: 100 });
    expect(() => computeExecutionTiming(cfg, 'sig_x', Number.MAX_SAFE_INTEGER)).toThrow(
      TimestampOverflowError,
    );
  });

  it('(3) Event & fill ordering obeys P6-R6, P6-R50, P6-R66 (TRADE < CANDLE, EXIT < ENTRY, UTF-16 identifiers)', () => {
    const t1 = makeTrade({ tradeId: 'a', eventTimeUs: 1000 });
    const t2 = makeTrade({ tradeId: 'b', eventTimeUs: 1000 });
    const c1 = makeCandle({ index: 0, startTimeUs: 1000 - ONE_MINUTE_US, eventId: 'cnd_A' });
    const c2 = makeCandle({ index: 0, startTimeUs: 1000 - ONE_MINUTE_US, eventId: 'cnd_a' });

    expect(comparePhase2Trades(t1, t2)).toBeLessThan(0);
    // UTF-16: 'A' (65) < 'a' (97) — unlike localeCompare!
    expect(compareCandles(c1, c2)).toBe(-1);

    const mixed = [c2, t2, c1, t1].sort(compareMarketEvents);
    expect(mixed.map((e) => e.event_type)).toEqual(['TRADE', 'TRADE', 'CANDLE', 'CANDLE']);
    expect((mixed[2] as typeof c1).event_id).toBe('cnd_A');

    // Same-timestamp fills: EXIT < ENTRY, then signal_id UTF-16 ASC
    const fillKeys = [
      { action: 'ENTRY' as const, signal_id: 'sig_a' },
      { action: 'EXIT' as const, signal_id: 'sig_b' },
      { action: 'ENTRY' as const, signal_id: 'sig_A' },
      { action: 'EXIT' as const, signal_id: 'sig_A' },
    ].sort(compareSameTimestampFills);
    expect(fillKeys).toEqual([
      { action: 'EXIT', signal_id: 'sig_A' },
      { action: 'EXIT', signal_id: 'sig_b' },
      { action: 'ENTRY', signal_id: 'sig_A' },
      { action: 'ENTRY', signal_id: 'sig_a' },
    ]);
  });

  it('(4) Latency modes (ZERO, FIXED, UNIFORM_JITTER) and inclusive timeout boundary / EXPIRED_NO_FILL (P6-R5, P6-R38)', () => {
    const zeroCfg = createExecutionConfig({ latency_mode: 'ZERO_LATENCY' });
    const fixedCfg = createExecutionConfig({ latency_mode: 'FIXED_LATENCY', fixed_latency_us: 12_345 });
    const jitterCfg = createExecutionConfig({
      latency_mode: 'UNIFORM_JITTER',
      min_latency_us: 5_000,
      max_latency_us: 15_000,
      simulation_seed: 42,
    });

    expect(computeLatencyUs(zeroCfg, 'sig_1')).toBe(0);
    expect(computeLatencyUs(fixedCfg, 'sig_1')).toBe(12_345);

    const j1 = computeLatencyUs(jitterCfg, 'sig_1');
    const j2 = computeLatencyUs(jitterCfg, 'sig_1');
    expect(j1).toBe(j2); // 100% deterministic
    expect(j1).toBeGreaterThanOrEqual(5_000);
    expect(j1).toBeLessThanOrEqual(15_000);

    // Inclusive timeout bound: candle start_time === sim_exec + max_fill_wait_us fills; +1us expires
    const candles = [
      makeCandle({ index: 0, startTimeUs: BASE_TIMESTAMP_US }),
      makeCandle({ index: 1, startTimeUs: BASE_TIMESTAMP_US + 3 * ONE_MINUTE_US }), // gap!
    ];
    const decisionTs = candles[0].timestamps.event_time; // BASE + 1m
    // Gap from BASE+1m to BASE+3m is 2m = 120_000_000 us
    expect(
      findNextEligibleEntryCandleIndex(candles, 0, decisionTs, decisionTs + 2 * ONE_MINUTE_US),
    ).toBe(1);
    expect(
      findNextEligibleEntryCandleIndex(candles, 0, decisionTs, decisionTs + 2 * ONE_MINUTE_US - 1),
    ).toBeNull();
  });

  it('(5) Decision-locked volatility slippage (P6-R17, P6-R39, P6-R64) & PnL conservation <= 1e-12', () => {
    const candles = makeCandleSeries(30, { basePrice: 50_000, stepDelta: 25 });
    // Insufficient history (i < K + 1) falls back cleanly to 0.0
    expect(computeDecisionLockedVolatility(candles, 10, 20)).toBe(0.0);
    // Sufficient history computes finite positive past-only sample std
    const sigma = computeDecisionLockedVolatility(candles, 25, 20);
    expect(Number.isFinite(sigma)).toBe(true);
    expect(sigma).toBeGreaterThan(0);

    // Mutating candle 25 (decision candle itself) and candles > 25 MUST NOT change sigma_25!
    const mutated = candles.map((c, idx) =>
      idx >= 25 ? { ...c, close: '999999.00000000' } : c,
    );
    expect(computeDecisionLockedVolatility(mutated, 25, 20)).toBe(sigma);

    // Non-positive past close throws INVALID_VOLATILITY_INPUT
    const badCandles = candles.map((c, idx) => (idx === 15 ? { ...c, close: '0' } : c));
    expect(() => computeDecisionLockedVolatility(badCandles, 25, 20)).toThrow(
      /INVALID_VOLATILITY_INPUT/,
    );

    // Slippage bounds violation (C >= 1.0) throws explicitly
    const highMultCfg = createExecutionConfig({
      slippage_model: 'HALF_SPREAD_PLUS_VOLATILITY',
      volatility_multiplier: 1000,
    });
    expect(() => computeSlippageRate(highMultCfg, 0.01)).toThrow(/SLIPPAGE_BOUNDS_VIOLATION/);
    expect(() => applySlippage(0, 'LONG_HYPOTHESIS', 'ENTRY', 0.001)).toThrow(
      /PRICE_POSITIVITY_VIOLATION/,
    );

    // Adverse directionality + PnL conservation for LONG & SHORT
    const lEntry = applySlippage(50_000, 'LONG_HYPOTHESIS', 'ENTRY', 0.001);
    const lExit = applySlippage(51_000, 'LONG_HYPOTHESIS', 'EXIT', 0.001);
    expect(lEntry).toBeCloseTo(50_050, 10);
    expect(lExit).toBeCloseTo(50_949, 10);
    const qL = 10_000 / lEntry;
    const pnlL = computeClosedPositionPnl({
      direction: 'LONG_HYPOTHESIS',
      quantity: qL,
      entryFillPrice: lEntry,
      exitFillPrice: lExit,
      entryFee: lEntry * qL * 0.0005,
      exitFee: lExit * qL * 0.0005,
      targetNotionalUsdt: 10_000,
    });
    expect(
      Math.abs(pnlL.net_pnl - (pnlL.gross_pnl - lEntry * qL * 0.0005 - lExit * qL * 0.0005)),
    ).toBeLessThanOrEqual(PNL_CONSERVATION_EPSILON);

    const sEntry = applySlippage(50_000, 'SHORT_HYPOTHESIS', 'ENTRY', 0.001);
    const sExit = applySlippage(49_000, 'SHORT_HYPOTHESIS', 'EXIT', 0.001);
    expect(sEntry).toBeCloseTo(49_950, 10);
    expect(sExit).toBeCloseTo(49_049, 10);
    const qS = 10_000 / sEntry;
    const pnlS = computeClosedPositionPnl({
      direction: 'SHORT_HYPOTHESIS',
      quantity: qS,
      entryFillPrice: sEntry,
      exitFillPrice: sExit,
      entryFee: sEntry * qS * 0.0005,
      exitFee: sExit * qS * 0.0005,
      targetNotionalUsdt: 10_000,
    });
    expect(pnlS.net_pnl).toBeGreaterThan(0);
  });

  it('(6) ZERO_LATENCY fills at candle i+1 open while FIXED_LATENCY > 0 fills at candle i+2 open and exits at j+H', () => {
    const candles = makeCandleSeries(20, { basePrice: 50_000, stepDelta: 100 });
    const sigBuilder = new ResearchSignalBuilder({ p_meta_threshold: 0.5, min_predicted_return: 0.0 });
    const cand = makeCandidate(5, candles[5], 'LONG');
    const snap = makeFeatureSnapshot(5, candles[5]);
    const sig = sigBuilder.build({
      candidate: cand,
      horizon: 5,
      feature_snapshot: snap,
      reference_price: Number.parseFloat(candles[5].close),
      logistic_prediction: makeLogisticPrediction(cand, 5, 0.8),
      ridge_prediction: makeRidgePrediction(cand, 5, 0.01),
      logistic_model_id: DEFAULT_LOGISTIC_MODEL_ID,
      ridge_model_id: DEFAULT_RIDGE_MODEL_ID,
    });

    const engineZero = new PaperExecutionEngine({ latency_mode: 'ZERO_LATENCY' });
    const outZero = engineZero.run({
      candles,
      signals: [sig],
      dataset_identity: DEFAULT_DATASET_IDENTITY,
      signal_config_hash: sigBuilder.config.signal_config_hash,
      logistic_model_id: DEFAULT_LOGISTIC_MODEL_ID,
      ridge_model_id: DEFAULT_RIDGE_MODEL_ID,
    });
    expect(outZero.result.positions).toHaveLength(1);
    expect(outZero.result.positions[0].entry_candle_index).toBe(6); // i + 1
    expect(outZero.result.positions[0].exit_candle_index).toBe(11); // j + H = 6 + 5
    expect(outZero.result.positions[0].entry_timestamp_us).toBe(candles[6].start_time);
    expect(outZero.result.positions[0].exit_timestamp_us).toBe(candles[11].start_time);

    const engineFixed = new PaperExecutionEngine({
      latency_mode: 'FIXED_LATENCY',
      fixed_latency_us: 10_000,
    });
    const outFixed = engineFixed.run({
      candles,
      signals: [sig],
      dataset_identity: DEFAULT_DATASET_IDENTITY,
      signal_config_hash: sigBuilder.config.signal_config_hash,
      logistic_model_id: DEFAULT_LOGISTIC_MODEL_ID,
      ridge_model_id: DEFAULT_RIDGE_MODEL_ID,
    });
    expect(outFixed.result.positions).toHaveLength(1);
    expect(outFixed.result.positions[0].entry_candle_index).toBe(7); // i + 2
    expect(outFixed.result.positions[0].exit_candle_index).toBe(12); // j + H = 7 + 5
  });
});
