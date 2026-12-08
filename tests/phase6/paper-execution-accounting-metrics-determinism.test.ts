/**
 * QuantForge Phase 6b — Accounting, Equity, Metrics, Admission Guards, Zero-Leakage, & Determinism Tests.
 *
 * Covers: P6-R4, P6-R10, P6-R12, P6-R13, P6-R15, P6-R16, P6-R17, P6-R21, P6-R22, P6-R24,
 *         P6-R27, P6-R28, P6-R29, P6-R32, P6-R33, P6-R36, P6-R40, P6-R41, P6-R42, P6-R44,
 *         P6-R46, P6-R53, P6-R58, P6-R61, P6-R63, P6-R67, P6-R69.
 */

import { describe, it, expect } from 'vitest';
import {
  ResearchSignalBuilder,
  InMemoryFeatureSnapshotResolver,
} from '@quantforge/signal-engine';
import type { ResearchSignal } from '@quantforge/signal-engine';
import {
  PaperExecutionEngine,
  deriveCryptoPeriodsPerYear,
  computeTimeSeriesMetrics,
  computeTradeMetrics,
} from '../../services/paper-execution/src/index.js';
import type { EquityObservation } from '../../services/paper-execution/src/index.js';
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
} from './helpers/test-fixtures.js';

function makeEligibleSignal(
  builder: ResearchSignalBuilder,
  candles: ReturnType<typeof makeCandleSeries>,
  candleIndex: number,
  direction: 'LONG' | 'SHORT',
  horizon: 1 | 5 | 15 | 60 = 5,
  modelIds?: { log: string | null; ridge: string | null },
) {
  const cand = makeCandidate(candleIndex, candles[candleIndex], direction);
  const snap = makeFeatureSnapshot(candleIndex, candles[candleIndex]);
  return {
    snap,
    signal: builder.build({
      candidate: cand,
      horizon,
      feature_snapshot: snap,
      reference_price: Number.parseFloat(candles[candleIndex].close),
      logistic_prediction: makeLogisticPrediction(cand, horizon, 0.8),
      ridge_prediction: makeRidgePrediction(cand, horizon, 0.01),
      logistic_model_id: modelIds ? modelIds.log : DEFAULT_LOGISTIC_MODEL_ID,
      ridge_model_id: modelIds ? modelIds.ridge : DEFAULT_RIDGE_MODEL_ID,
    }),
  };
}

describe('Phase 6b — Equity Accounting, Performance Metrics, Admission, Zero-Leakage & Determinism', () => {
  it('(1) deducts open entry fee immediately with zero double-deduction on close & supports concurrent overlapping positions (P6-R15, P6-R21, P6-R36)', () => {
    // 10 flat-then-rising candles
    const candles = [
      makeCandle({ index: 0, open: 100, close: 100 }),
      makeCandle({ index: 1, open: 100, close: 100 }),
      makeCandle({ index: 2, open: 100, close: 105 }), // LONG enters open=100, close=105 -> U=+500
      makeCandle({ index: 3, open: 105, close: 110 }), // SHORT enters open=105, close=110
      makeCandle({ index: 4, open: 110, close: 110 }),
      makeCandle({ index: 5, open: 110, close: 110 }),
      makeCandle({ index: 6, open: 110, close: 110 }),
      makeCandle({ index: 7, open: 110, close: 110 }), // LONG exits open=110 (2 + 5)
      makeCandle({ index: 8, open: 100, close: 100 }), // SHORT exits open=100 (3 + 5)
    ];

    const sb = new ResearchSignalBuilder({ p_meta_threshold: 0.5, min_predicted_return: 0.0 });
    const sLong = makeEligibleSignal(sb, candles, 1, 'LONG', 5);
    const sShort = makeEligibleSignal(sb, candles, 2, 'SHORT', 5);

    const engine = new PaperExecutionEngine({
      latency_mode: 'ZERO_LATENCY',
      slippage_model: 'FIXED_BPS',
      fixed_slippage_bps: 0,
      taker_fee_bps: 5.0, // 0.05% -> entry fee = 5.0 USDT on 10,000 notional
      target_notional_usdt: 10_000,
      initial_equity_usdt: 100_000,
    });

    const out = engine.run({
      candles,
      signals: [sLong.signal, sShort.signal],
      dataset_identity: DEFAULT_DATASET_IDENTITY,
      signal_config_hash: sb.config.signal_config_hash,
      logistic_model_id: DEFAULT_LOGISTIC_MODEL_ID,
      ridge_model_id: DEFAULT_RIDGE_MODEL_ID,
    });

    expect(out.result.executed_positions).toBe(2);
    expect(out.result.closed_positions).toBe(2);

    // At bar 2 close (close=105): LONG is open (Q=100, entry=100, entryFee=5), U_gross = 100*(105-100) = +500
    // E_2 = 100,000 - 5 + 500 = 100,495
    expect(out.equity_curve[2].open_position_count).toBe(1);
    expect(out.equity_curve[2].open_entry_fees_usdt).toBeCloseTo(5.0, 10);
    expect(out.equity_curve[2].unrealized_gross_pnl_usdt).toBeCloseTo(500.0, 10);
    expect(out.equity_curve[2].equity_usdt).toBeCloseTo(100_495.0, 10);

    // At bar 3 close (close=110): BOTH LONG and SHORT are simultaneously open! (P6-R36)
    expect(out.equity_curve[3].open_position_count).toBe(2);
    expect(out.equity_curve[3].open_entry_fees_usdt).toBeCloseTo(10.0, 10);

    // At bar 8 close: BOTH closed; final equity MUST equal E_0 + sum(net_pnl) with ZERO double fee deduction!
    const totalNetPnl = out.result.positions.reduce((acc, p) => acc + (p.net_pnl ?? 0), 0);
    expect(out.equity_curve[8].open_position_count).toBe(0);
    expect(out.equity_curve[8].equity_usdt).toBeCloseTo(100_000 + totalNetPnl, 10);
    expect(out.result.trade_metrics.net_pnl_usdt).toBeCloseTo(totalNetPnl, 10);
  });

  it('(2) enforces zero-observation null guards (P6-R33), Net-PnL Profit Factor (P6-R32), gap protection (P6-R46), K derivation, Sortino MAR=0, and MDD > 1 (P6-R13)', () => {
    // Crypto 24/7/365 K derivation (§29)
    expect(deriveCryptoPeriodsPerYear(60_000_000)).toBe(525_600);
    expect(deriveCryptoPeriodsPerYear(300_000_000)).toBe(105_120);
    expect(deriveCryptoPeriodsPerYear(900_000_000)).toBe(35_040);
    expect(deriveCryptoPeriodsPerYear(3_600_000_000)).toBe(8_760);
    expect(deriveCryptoPeriodsPerYear(86_400_000_000)).toBe(365);

    // Zero completed candle observations -> ALL time_series_metrics = null (P6-R33)
    const emptyTs = computeTimeSeriesMetrics([], 100_000, ONE_MINUTE_US);
    expect(emptyTs).toEqual({
      cumulative_return: null,
      max_drawdown: null,
      annualized_sharpe: null,
      annualized_sortino: null,
    });

    // Zero closed trades -> win_rate=null, profit_factor=null, sums=0 (P6-R28)
    const emptyTrade = computeTradeMetrics([]);
    expect(emptyTrade).toEqual({
      win_rate: null,
      profit_factor: null,
      gross_pnl_usdt: 0,
      net_pnl_usdt: 0,
      total_fees_usdt: 0,
      avg_net_return_bps: 0,
    });

    // All-positive returns -> Sortino downside_dev=0 -> Sortino=null (never Infinity!), Sharpe finite
    const allPosObs: EquityObservation[] = [
      { candle_index: 0, timestamp_us: 100, equity_usdt: 100_000, realized_net_pnl_usdt: 0, open_entry_fees_usdt: 0, unrealized_gross_pnl_usdt: 0, open_position_count: 0, periodic_return: null },
      { candle_index: 1, timestamp_us: 100 + ONE_MINUTE_US, equity_usdt: 101_000, realized_net_pnl_usdt: 1000, open_entry_fees_usdt: 0, unrealized_gross_pnl_usdt: 0, open_position_count: 0, periodic_return: 0.01 },
      { candle_index: 2, timestamp_us: 100 + 2 * ONE_MINUTE_US, equity_usdt: 103_020, realized_net_pnl_usdt: 3020, open_entry_fees_usdt: 0, unrealized_gross_pnl_usdt: 0, open_position_count: 0, periodic_return: 0.02 },
    ];
    const mPos = computeTimeSeriesMetrics(allPosObs, 100_000, ONE_MINUTE_US);
    expect(mPos.annualized_sharpe).not.toBeNull();
    expect(Number.isFinite(mPos.annualized_sharpe!)).toBe(true);
    expect(mPos.annualized_sortino).toBeNull(); // P6-R4: never Infinity!
    expect(mPos.max_drawdown).toBe(0);

    // Negative equity -> MDD > 1.0 allowed (NOT clamped to 1, P6-R13)
    const negEqObs: EquityObservation[] = [
      { candle_index: 0, timestamp_us: 100, equity_usdt: 100_000, realized_net_pnl_usdt: 0, open_entry_fees_usdt: 0, unrealized_gross_pnl_usdt: 0, open_position_count: 0, periodic_return: null },
      { candle_index: 1, timestamp_us: 100 + ONE_MINUTE_US, equity_usdt: -20_000, realized_net_pnl_usdt: -120_000, open_entry_fees_usdt: 0, unrealized_gross_pnl_usdt: 0, open_position_count: 0, periodic_return: -1.2 },
    ];
    const mNeg = computeTimeSeriesMetrics(negEqObs, 100_000, ONE_MINUTE_US);
    expect(mNeg.max_drawdown).toBeCloseTo(1.2, 10);

    // Gap protection (P6-R46): candle timestamp jump != interval_us sets periodic_return = null
    const gappedCandles = [
      makeCandle({ index: 0, startTimeUs: BASE_TIMESTAMP_US }),
      makeCandle({ index: 1, startTimeUs: BASE_TIMESTAMP_US + ONE_MINUTE_US }),
      makeCandle({ index: 2, startTimeUs: BASE_TIMESTAMP_US + 5 * ONE_MINUTE_US }), // 4-minute gap!
      makeCandle({ index: 3, startTimeUs: BASE_TIMESTAMP_US + 6 * ONE_MINUTE_US }),
    ];
    const sb = new ResearchSignalBuilder();
    const eng = new PaperExecutionEngine({ interval_us: ONE_MINUTE_US });
    const gapOut = eng.run({
      candles: gappedCandles,
      signals: [],
      dataset_identity: DEFAULT_DATASET_IDENTITY,
      signal_config_hash: sb.config.signal_config_hash,
      logistic_model_id: DEFAULT_LOGISTIC_MODEL_ID,
      ridge_model_id: DEFAULT_RIDGE_MODEL_ID,
    });
    expect(gapOut.equity_curve[0].periodic_return).toBeNull();
    expect(gapOut.equity_curve[1].periodic_return).toBe(0);
    expect(gapOut.equity_curve[2].periodic_return).toBeNull(); // gap blocked!
    expect(gapOut.equity_curve[3].periodic_return).toBe(0);
  });

  it('(3) enforces P6-R61 (null/mismatched model IDs), P6-R63 (FeatureSnapshotResolver), and P6-R69 (runtime invalid reference_price consumer boundary)', () => {
    const candles = makeCandleSeries(15, { basePrice: 50_000, stepDelta: 50 });
    const sb = new ResearchSignalBuilder({ p_meta_threshold: 0.5, min_predicted_return: 0.0 });
    const resolver = new InMemoryFeatureSnapshotResolver();

    const validPair = makeEligibleSignal(sb, candles, 2, 'LONG', 5);
    resolver.register(validPair.snap);

    const nullModelPair = makeEligibleSignal(sb, candles, 3, 'LONG', 5, {
      log: null,
      ridge: DEFAULT_RIDGE_MODEL_ID,
    });
    resolver.register(nullModelPair.snap);

    const unknownSnapPair = makeEligibleSignal(sb, candles, 4, 'LONG', 5);
    // intentionally NOT registered in resolver!

    // Forged runtime signal claiming status='ELIGIBLE' with reference_price: null (P6-R69)
    const forgedBase = makeEligibleSignal(sb, candles, 5, 'LONG', 5);
    resolver.register(forgedBase.snap);
    const forgedNullRefPrice: ResearchSignal = {
      ...forgedBase.signal,
      signal_id: 'sig_forged_null_ref_price',
      reference_price: null,
    };

    const eng = new PaperExecutionEngine({ latency_mode: 'ZERO_LATENCY' }, resolver);
    const out = eng.run({
      candles,
      signals: [validPair.signal, nullModelPair.signal, unknownSnapPair.signal, forgedNullRefPrice],
      dataset_identity: DEFAULT_DATASET_IDENTITY,
      signal_config_hash: sb.config.signal_config_hash,
      logistic_model_id: DEFAULT_LOGISTIC_MODEL_ID,
      ridge_model_id: DEFAULT_RIDGE_MODEL_ID,
    });

    expect(out.result.total_signals).toBe(4);
    expect(out.result.eligible_signals).toBe(1);
    expect(out.result.rejected_signals).toBe(3);
    expect(out.result.executed_positions).toBe(1);
    expect(out.admission_rejections[nullModelPair.signal.signal_id]).toBe('MISSING_MODEL_ARTIFACT');
    expect(out.admission_rejections[unknownSnapPair.signal.signal_id]).toBe(
      'INVALID_FEATURE_SNAPSHOT_REFERENCE',
    );
    expect(out.admission_rejections[forgedNullRefPrice.signal_id]).toBe('INVALID_REFERENCE_PRICE');
  });

  it('(4) guarantees zero-leakage (future candle mutation invariance) and byte-identical deterministic replay', () => {
    const candles = makeCandleSeries(40, { basePrice: 50_000, stepDelta: 40 });
    const sb = new ResearchSignalBuilder({ p_meta_threshold: 0.5, min_predicted_return: 0.0 });
    const s1 = makeEligibleSignal(sb, candles, 24, 'LONG', 5); // entry at 25, exit at 30
    const s2 = makeEligibleSignal(sb, candles, 25, 'SHORT', 5); // entry at 26, exit at 31

    const eng = new PaperExecutionEngine({
      latency_mode: 'ZERO_LATENCY',
      slippage_model: 'HALF_SPREAD_PLUS_VOLATILITY',
      volatility_window: 20,
      volatility_multiplier: 0.1,
      spread_bps: 2.0,
    });

    const runA = eng.run({
      candles,
      signals: [s1.signal, s2.signal],
      dataset_identity: DEFAULT_DATASET_IDENTITY,
      signal_config_hash: sb.config.signal_config_hash,
      logistic_model_id: DEFAULT_LOGISTIC_MODEL_ID,
      ridge_model_id: DEFAULT_RIDGE_MODEL_ID,
    });

    // Permutation invariance & byte-identical replay (reversed signal input order)
    const runB = eng.run({
      candles,
      signals: [s2.signal, s1.signal],
      dataset_identity: DEFAULT_DATASET_IDENTITY,
      signal_config_hash: sb.config.signal_config_hash,
      logistic_model_id: DEFAULT_LOGISTIC_MODEL_ID,
      ridge_model_id: DEFAULT_RIDGE_MODEL_ID,
    });

    expect(runB.result.simulation_identity_hash).toBe(runA.result.simulation_identity_hash);
    expect(runB.simulation_result_hash).toBe(runA.simulation_result_hash);
    expect(runB.result).toEqual(runA.result);
    expect(Object.isFrozen(runA.result)).toBe(true);
    expect(Object.isFrozen(runA.result.positions)).toBe(true);
    expect(Object.isFrozen(runA.result.positions[0])).toBe(true);

    // Zero-leakage: mutating candles STRICTLY AFTER exit bar 31 (indices >= 32) must NOT change closed positions or trade_metrics!
    const futureMutated = candles.map((c, idx) =>
      idx >= 32
        ? { ...c, open: '900000.00000000', high: '900100.00000000', low: '899900.00000000', close: '900000.00000000' }
        : c,
    );
    const runMut = eng.run({
      candles: futureMutated,
      signals: [s1.signal, s2.signal],
      dataset_identity: DEFAULT_DATASET_IDENTITY,
      signal_config_hash: sb.config.signal_config_hash,
      logistic_model_id: DEFAULT_LOGISTIC_MODEL_ID,
      ridge_model_id: DEFAULT_RIDGE_MODEL_ID,
    });
    expect(runMut.result.positions).toEqual(runA.result.positions);
    expect(runMut.result.trade_metrics).toEqual(runA.result.trade_metrics);
  });
});
