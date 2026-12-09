/**
 * QuantForge Phase 6.1 — Amendment Tests (RED-First Gate: T1 through T6)
 *
 * Covers:
 *  - T1: FOLD_MANIFEST_SET multi-fold + bidirectional admission in one run(), all 7 verifier
 *        FOLD_VALIDITY_* branches per-signal, fold_manifest_set_hash in SimulationIdentity,
 *        duplicate (direction, horizon) error, and 1-byte manifest mutation sensitivity.
 *  - T2: SINGLE_MODEL bit-identical parity with tag phase6-accepted (execution_config_hash,
 *        simulation_identity_hash, simulation_result_hash).
 *  - T3: F-10 cardinality split on SimulationResult (builder_rejected_signals,
 *        admission_rejected_signals, admission_rejection_reasons).
 *  - T4: F-11 unified scenario — per-signal semantic rejection vs batch-fatal integrity errors.
 *  - T5: F-13 non-finite equity fatal accounting error (NON_FINITE_EQUITY) + written
 *        computeTimeSeriesMetrics policy for NaN / +-Infinity equity observations.
 *  - T6: Permanent Phase 5 (computeExecutableNetReturn) <-> Phase 6 (PaperExecutionEngine)
 *        equivalence proof (<= 1e-12 on all LONG & SHORT multi-fold trades) + non-zero latency
 *        i+2 bar-shift behavior matching S1 audit.
 */

import { describe, it, expect } from 'vitest';
import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import { FeatureEngine } from '@quantforge/feature-engine';
import { PatternEngine, PatternEngineConfig } from '@quantforge/pattern-engine';
import {
  StatisticalEngine,
  StatisticalEngineConfig,
  MetaLabelCandidateBuilder,
  CANDLE_OHLCV_STATS_V1,
  SeededRng,
  buildFoldManifest,
  computeExecutableNetReturn,
} from '@quantforge/statistical-engine';
import type { FoldManifest, FoldManifestEntry } from '@quantforge/statistical-engine';
import {
  ResearchSignalBuilder,
  InMemoryFeatureSnapshotResolver,
} from '@quantforge/signal-engine';
import type { FeatureSnapshotIdentity, ResearchSignal } from '@quantforge/signal-engine';
import {
  PaperExecutionEngine,
  TimestampOverflowError,
  computeEquityObservation,
  computeTimeSeriesMetrics,
} from '../../services/paper-execution/src/index.js';
import type { EquityObservation } from '../../services/paper-execution/src/index.js';

const BASE_US = 1_700_000_000_000_000;
const ONE_MIN_US = 60_000_000;

function makeParityCandles(count: number): CanonicalCandleEvent[] {
  return Array.from({ length: count }, (_, i) => {
    const st = BASE_US + i * ONE_MIN_US;
    const et = st + ONE_MIN_US;
    const open = 50_000 + i * 25;
    const close = open + (i % 3 === 0 ? 15 : -10);
    const high = Math.max(open, close) + 5;
    const low = Math.min(open, close) - 5;
    return {
      event_id: `cnd_BTC/USDT_1m_${i}`,
      provider: 'mock',
      instrument: 'BTC/USDT',
      event_type: 'CANDLE',
      timestamps: { event_time: et, receive_time: et + 100, process_time: et + 200 },
      is_synthetic: true,
      interval: '1m',
      start_time: st,
      end_time: et,
      open: open.toFixed(8),
      high: high.toFixed(8),
      low: low.toFixed(8),
      close: close.toFixed(8),
      volume: '10.00000000',
      quote_volume: (10 * close).toFixed(8),
      trade_count: 10,
      is_closed: true,
    };
  });
}

function makeSyntheticMarketCandles(count: number, seed = 610): CanonicalCandleEvent[] {
  const rng = new SeededRng(seed);
  const startBaseUs = Date.UTC(2025, 0, 1, 0, 0, 0) * 1000;
  let price = 50_000;
  return Array.from({ length: count }, (_, i) => {
    const st = startBaseUs + i * ONE_MIN_US;
    const et = st + ONE_MIN_US;
    const close = Math.max(100, price * Math.exp((rng.nextFloat() - 0.5) * 0.008));
    const high = Math.max(price, close) * 1.0015;
    const low = Math.min(price, close) * 0.9985;
    const open = price;
    price = close;
    const vol = 10 + rng.nextFloat() * 14;
    return {
      event_id: `kline_BTC/USDT_1m_${st}`,
      provider: 'exchange_kline_csv',
      instrument: 'BTC/USDT',
      event_type: 'CANDLE',
      timestamps: { event_time: et, receive_time: et + 100, process_time: et + 200 },
      is_synthetic: true,
      interval: '1m',
      start_time: st,
      end_time: et,
      open: open.toFixed(2),
      high: high.toFixed(2),
      low: low.toFixed(2),
      close: close.toFixed(2),
      volume: vol.toFixed(5),
      quote_volume: (vol * close).toFixed(2),
      trade_count: 45,
      is_closed: true,
    };
  });
}

function makeManualFoldManifest(
  candles: readonly CanonicalCandleEvent[],
  direction: 'LONG' | 'SHORT',
  horizon: 1 | 5 | 15 | 60,
  folds: readonly FoldManifestEntry[],
  datasetIdentity = 'ds_t1_manual',
): Readonly<FoldManifest> {
  return buildFoldManifest({
    dataset_identity: datasetIdentity,
    feature_set_version: CANDLE_OHLCV_STATS_V1,
    engine_config_hash: 'cfg_hash_t1',
    label_mode: 'EXECUTABLE_OPEN',
    cost_mode: 'ROUND_TRIP',
    direction,
    horizon,
    walk_forward_config: {
      max_horizon: 15,
      min_train_candles: 10,
      val_window_candles: 5,
      min_train_samples: 5,
      label_mode: 'EXECUTABLE_OPEN',
    },
    total_candles: candles.length,
    folds,
  });
}

function makeManualSignal(
  builder: ResearchSignalBuilder,
  resolver: InMemoryFeatureSnapshotResolver,
  candles: readonly CanonicalCandleEvent[],
  params: {
    candleIndex: number;
    direction: 'LONG' | 'SHORT';
    horizon: 1 | 5 | 15 | 60;
    logModelId: string | null;
    ridgeModelId: string | null;
    datasetIdentity: string;
    pMeta?: number;
    predRet?: number;
    overrideDecisionTs?: number;
    tag?: string;
  },
): ResearchSignal {
  const c = candles[params.candleIndex];
  const decisionTs = params.overrideDecisionTs ?? c.timestamps.event_time;
  const tag = params.tag ?? `t_${params.candleIndex}_${params.direction}_H${params.horizon}`;
  const snap: FeatureSnapshotIdentity = {
    feature_snapshot_id: `fsnap_${tag}`,
    feature_set_version: CANDLE_OHLCV_STATS_V1,
    dataset_identity: params.datasetIdentity,
    instrument: c.instrument,
    interval: c.interval,
    candle_index: params.candleIndex,
    timestamp_us: decisionTs,
  };
  resolver.register(snap);
  const cand = {
    candidate_id: `mc_${tag}`,
    match_id: `pm_${tag}`,
    pattern_id: 'pat_udu_v1',
    pattern: 'UDU',
    direction: params.direction,
    candidate_timestamp_us: decisionTs,
    candidate_candle_index: params.candleIndex,
    instrument: c.instrument,
    interval: c.interval,
    source_event_ids: [c.event_id],
  };
  return builder.build({
    candidate: cand,
    horizon: params.horizon,
    feature_snapshot: snap,
    reference_price: Number.parseFloat(c.close),
    logistic_prediction: {
      candidate_id: cand.candidate_id,
      direction: params.direction,
      horizon: params.horizon,
      timestamp_us: decisionTs,
      p_meta: params.pMeta ?? 0.8,
      actual_label: null,
    },
    ridge_prediction: {
      candidate_id: cand.candidate_id,
      direction: params.direction,
      horizon: params.horizon,
      timestamp_us: decisionTs,
      predicted_return: params.predRet ?? 0.005,
      actual_return: null,
    },
    logistic_model_id: params.logModelId,
    ridge_model_id: params.ridgeModelId,
  });
}

describe('Phase 6.1 — Multi-Fold Admission, Cardinality Split, F-11/F-13, & Phase 5<->6 Equivalence', () => {
  it('T1: FOLD_MANIFEST_SET executes multi-fold + bidirectional signals in one run(), rejects all 7 FOLD_VALIDITY_* branches per-signal, enforces unique keys, and is 1-byte sensitive', () => {
    const candles = makeParityCandles(50);
    const datasetId = 'ds_t1_multifold';
    const resolver = new InMemoryFeatureSnapshotResolver();
    const sb = new ResearchSignalBuilder({ p_meta_threshold: 0.5, min_predicted_return: 0.0 }, resolver);

    const makeWin = (vs: number, ve: number) => ({
      train_start_candle_index: 0,
      train_end_candle_index: Math.max(0, vs - 7),
      val_start_candle_index: vs,
      val_end_candle_index: ve,
      val_start_timestamp_us: candles[vs].timestamps.event_time,
      val_end_timestamp_us: candles[ve].timestamps.event_time,
      purge_candles: 6,
    });

    // LONG H=5 manifest: fold 0 EVALUATED [10..14], fold 1 SKIPPED [15..19], fold 2 EVALUATED [20..24],
    // plus deliberate overlapping fold 3 [26..30] & fold 4 [28..32] to test AMBIGUOUS_OVERLAPPING_FOLD!
    const longManifest = makeManualFoldManifest(
      candles,
      'LONG',
      5,
      [
        {
          fold_index: 0,
          direction: 'LONG',
          horizon: 5,
          status: 'EVALUATED',
          logistic_model_id: 'log_L_f0',
          ridge_model_id: 'rdg_L_f0',
          window: makeWin(10, 14),
          training_sample_count: 20,
          val_sample_count: 5,
        },
        {
          fold_index: 1,
          direction: 'LONG',
          horizon: 5,
          status: 'SKIPPED',
          logistic_model_id: null,
          ridge_model_id: null,
          window: makeWin(15, 19),
          training_sample_count: 2,
          val_sample_count: 5,
        },
        {
          fold_index: 2,
          direction: 'LONG',
          horizon: 5,
          status: 'EVALUATED',
          logistic_model_id: 'log_L_f2',
          ridge_model_id: 'rdg_L_f2',
          window: makeWin(20, 24),
          training_sample_count: 30,
          val_sample_count: 5,
        },
        {
          fold_index: 3,
          direction: 'LONG',
          horizon: 5,
          status: 'EVALUATED',
          logistic_model_id: 'log_L_ovA',
          ridge_model_id: 'rdg_L_ovA',
          window: makeWin(26, 30),
          training_sample_count: 35,
          val_sample_count: 5,
        },
        {
          fold_index: 4,
          direction: 'LONG',
          horizon: 5,
          status: 'EVALUATED',
          logistic_model_id: 'log_L_ovB',
          ridge_model_id: 'rdg_L_ovB',
          window: makeWin(28, 32),
          training_sample_count: 35,
          val_sample_count: 5,
        },
      ],
      datasetId,
    );

    // SHORT H=5 manifest: fold 0 EVALUATED [10..14], fold 2 EVALUATED [20..24]
    const shortManifest = makeManualFoldManifest(
      candles,
      'SHORT',
      5,
      [
        {
          fold_index: 0,
          direction: 'SHORT',
          horizon: 5,
          status: 'EVALUATED',
          logistic_model_id: 'log_S_f0',
          ridge_model_id: 'rdg_S_f0',
          window: makeWin(10, 14),
          training_sample_count: 20,
          val_sample_count: 5,
        },
        {
          fold_index: 2,
          direction: 'SHORT',
          horizon: 5,
          status: 'EVALUATED',
          logistic_model_id: 'log_S_f2',
          ridge_model_id: 'rdg_S_f2',
          window: makeWin(20, 24),
          training_sample_count: 30,
          val_sample_count: 5,
        },
      ],
      datasetId,
    );

    // Valid multi-fold bidirectional signals (LONG f0, LONG f2, SHORT f0, SHORT f2)
    const sigValidLf0 = makeManualSignal(sb, resolver, candles, {
      candleIndex: 11, direction: 'LONG', horizon: 5, logModelId: 'log_L_f0', ridgeModelId: 'rdg_L_f0', datasetIdentity: datasetId, tag: 'valid_L_f0',
    });
    const sigValidLf2 = makeManualSignal(sb, resolver, candles, {
      candleIndex: 21, direction: 'LONG', horizon: 5, logModelId: 'log_L_f2', ridgeModelId: 'rdg_L_f2', datasetIdentity: datasetId, tag: 'valid_L_f2',
    });
    const sigValidSf0 = makeManualSignal(sb, resolver, candles, {
      candleIndex: 12, direction: 'SHORT', horizon: 5, logModelId: 'log_S_f0', ridgeModelId: 'rdg_S_f0', datasetIdentity: datasetId, tag: 'valid_S_f0',
    });
    const sigValidSf2 = makeManualSignal(sb, resolver, candles, {
      candleIndex: 22, direction: 'SHORT', horizon: 5, logModelId: 'log_S_f2', ridgeModelId: 'rdg_S_f2', datasetIdentity: datasetId, tag: 'valid_S_f2',
    });

    // 5 in-manifest failure branches
    const sigNoCover = makeManualSignal(sb, resolver, candles, {
      candleIndex: 5, direction: 'LONG', horizon: 5, logModelId: 'log_L_f0', ridgeModelId: 'rdg_L_f0', datasetIdentity: datasetId, tag: 'bad_nocover',
    });
    const sigAmbiguous = makeManualSignal(sb, resolver, candles, {
      candleIndex: 29, direction: 'LONG', horizon: 5, logModelId: 'log_L_ovA', ridgeModelId: 'rdg_L_ovA', datasetIdentity: datasetId, tag: 'bad_ambig',
    });
    const sigSkipped = makeManualSignal(sb, resolver, candles, {
      candleIndex: 17, direction: 'LONG', horizon: 5, logModelId: 'log_L_f0', ridgeModelId: 'rdg_L_f0', datasetIdentity: datasetId, tag: 'bad_skipped',
    });
    const sigWrongModel = makeManualSignal(sb, resolver, candles, {
      candleIndex: 13, direction: 'LONG', horizon: 5, logModelId: 'log_L_f2', ridgeModelId: 'rdg_L_f2', datasetIdentity: datasetId, tag: 'bad_wrongmodel',
    });
    const sigTsOutOfWin = makeManualSignal(sb, resolver, candles, {
      candleIndex: 13, direction: 'LONG', horizon: 5, logModelId: 'log_L_f0', ridgeModelId: 'rdg_L_f0', datasetIdentity: datasetId,
      overrideDecisionTs: candles[35].timestamps.event_time, tag: 'bad_tsout',
    });
    // Horizon mismatch (H=15 not in manifest set, LONG exists)
    const sigBadHorizon = makeManualSignal(sb, resolver, candles, {
      candleIndex: 11, direction: 'LONG', horizon: 15, logModelId: 'log_L_f0', ridgeModelId: 'rdg_L_f0', datasetIdentity: datasetId, tag: 'bad_horizon',
    });

    const eng = new PaperExecutionEngine({ latency_mode: 'ZERO_LATENCY' }, resolver);
    const out = eng.run({
      admission_mode: 'FOLD_MANIFEST_SET',
      fold_manifests: [longManifest, shortManifest],
      candles,
      signals: [
        sigValidLf0, sigValidLf2, sigValidSf0, sigValidSf2,
        sigNoCover, sigAmbiguous, sigSkipped, sigWrongModel, sigTsOutOfWin, sigBadHorizon,
      ],
      dataset_identity: datasetId,
      signal_config_hash: sb.config.signal_config_hash,
    } as any);

    expect(out.result.executed_positions).toBe(4);
    expect(out.result.closed_positions).toBe(4);
    expect((out.result as any).admission_mode).toBe('FOLD_MANIFEST_SET');
    expect((out.result as any).fold_manifest_set_hash).toMatch(/^[0-9a-f]{64}$/);
    expect((out.result as any).admission_rejection_reasons[sigNoCover.signal_id]).toBe('FOLD_VALIDITY_NO_COVERING_FOLD');
    expect((out.result as any).admission_rejection_reasons[sigAmbiguous.signal_id]).toBe('FOLD_VALIDITY_AMBIGUOUS_OVERLAPPING_FOLD');
    expect((out.result as any).admission_rejection_reasons[sigSkipped.signal_id]).toBe('FOLD_VALIDITY_FOLD_NOT_EVALUATED');
    expect((out.result as any).admission_rejection_reasons[sigWrongModel.signal_id]).toBe('FOLD_VALIDITY_MODEL_ID_MISMATCH_FOR_FOLD');
    expect((out.result as any).admission_rejection_reasons[sigTsOutOfWin.signal_id]).toBe('FOLD_VALIDITY_DECISION_TIMESTAMP_OUT_OF_FOLD_WINDOW');
    expect((out.result as any).admission_rejection_reasons[sigBadHorizon.signal_id]).toBe('FOLD_VALIDITY_FOLD_MANIFEST_HORIZON_MISMATCH');

    // 7th branch: DIRECTION_MISMATCH (manifest set contains ONLY LONG H=5, signal is SHORT H=5)
    const outDirMis = eng.run({
      admission_mode: 'FOLD_MANIFEST_SET',
      fold_manifests: [longManifest],
      candles,
      signals: [sigValidLf0, sigValidSf0],
      dataset_identity: datasetId,
      signal_config_hash: sb.config.signal_config_hash,
    } as any);
    expect(outDirMis.result.executed_positions).toBe(1);
    expect((outDirMis.result as any).admission_rejection_reasons[sigValidSf0.signal_id]).toBe(
      'FOLD_VALIDITY_FOLD_MANIFEST_DIRECTION_MISMATCH',
    );

    // Duplicate (direction, horizon) in fold_manifests MUST throw explicit error
    expect(() =>
      eng.run({
        admission_mode: 'FOLD_MANIFEST_SET',
        fold_manifests: [longManifest, longManifest],
        candles,
        signals: [sigValidLf0],
        dataset_identity: datasetId,
        signal_config_hash: sb.config.signal_config_hash,
      } as any),
    ).toThrow(/DUPLICATE_FOLD_MANIFEST_KEY/);

    // 1-byte mutation in a single manifest MUST change fold_manifest_set_hash & simulation_identity_hash
    const mutatedShortManifest = makeManualFoldManifest(
      candles,
      'SHORT',
      5,
      [
        {
          fold_index: 0,
          direction: 'SHORT',
          horizon: 5,
          status: 'EVALUATED',
          logistic_model_id: 'log_S_f0',
          ridge_model_id: 'rdg_S_f0',
          window: makeWin(10, 14),
          training_sample_count: 21, // 1-digit mutation!
          val_sample_count: 5,
        },
        {
          fold_index: 2,
          direction: 'SHORT',
          horizon: 5,
          status: 'EVALUATED',
          logistic_model_id: 'log_S_f2',
          ridge_model_id: 'rdg_S_f2',
          window: makeWin(20, 24),
          training_sample_count: 30,
          val_sample_count: 5,
        },
      ],
      datasetId,
    );
    const outMut = eng.run({
      admission_mode: 'FOLD_MANIFEST_SET',
      fold_manifests: [longManifest, mutatedShortManifest],
      candles,
      signals: [sigValidLf0, sigValidLf2, sigValidSf0, sigValidSf2],
      dataset_identity: datasetId,
      signal_config_hash: sb.config.signal_config_hash,
    } as any);
    const outBase4 = eng.run({
      admission_mode: 'FOLD_MANIFEST_SET',
      fold_manifests: [longManifest, shortManifest],
      candles,
      signals: [sigValidLf0, sigValidLf2, sigValidSf0, sigValidSf2],
      dataset_identity: datasetId,
      signal_config_hash: sb.config.signal_config_hash,
    } as any);
    expect((outMut.result as any).fold_manifest_set_hash).not.toBe((outBase4.result as any).fold_manifest_set_hash);
    expect(outMut.result.simulation_identity_hash).not.toBe(outBase4.result.simulation_identity_hash);
  });

  it('T2: SINGLE_MODEL mode preserves bit-identical execution_config_hash, simulation_identity_hash, and simulation_result_hash vs tag phase6-accepted', () => {
    const DATASET_ID = 't2_phase6_accepted_parity_dataset_v1';
    const LOG_ID = 'mdl_logistic_phase6_parity_0001';
    const RIDGE_ID = 'mdl_ridge_phase6_parity_0002';
    const candles = makeParityCandles(40);
    const resolver = new InMemoryFeatureSnapshotResolver();
    const makeSnap = (idx: number): FeatureSnapshotIdentity => {
      const c = candles[idx];
      const s: FeatureSnapshotIdentity = {
        feature_snapshot_id: `fsnap_BTC/USDT_${idx}`,
        feature_set_version: 'v1.0.0',
        dataset_identity: DATASET_ID,
        instrument: 'BTC/USDT',
        interval: '1m',
        candle_index: idx,
        timestamp_us: c.timestamps.event_time,
      };
      resolver.register(s);
      return s;
    };
    const makeCand = (idx: number, dir: 'LONG' | 'SHORT') => ({
      candidate_id: `mc_pm_${idx}_${dir}`,
      match_id: `pm_${idx}`,
      pattern_id: 'pat_udu_v1',
      pattern: 'UDU',
      direction: dir,
      candidate_timestamp_us: candles[idx].timestamps.event_time,
      candidate_candle_index: idx,
      instrument: 'BTC/USDT',
      interval: '1m',
      source_event_ids: [candles[idx].event_id],
    });

    const sb = new ResearchSignalBuilder({ p_meta_threshold: 0.5, min_predicted_return: 0.0 }, resolver);
    const c22 = makeCand(22, 'LONG');
    const s22 = sb.build({
      candidate: c22,
      horizon: 5,
      feature_snapshot: makeSnap(22),
      reference_price: Number.parseFloat(candles[22].close),
      logistic_prediction: { candidate_id: c22.candidate_id, direction: 'LONG', horizon: 5, timestamp_us: c22.candidate_timestamp_us, p_meta: 0.72, actual_label: null },
      ridge_prediction: { candidate_id: c22.candidate_id, direction: 'LONG', horizon: 5, timestamp_us: c22.candidate_timestamp_us, predicted_return: 0.003, actual_return: null },
      logistic_model_id: LOG_ID,
      ridge_model_id: RIDGE_ID,
    });
    const c24 = makeCand(24, 'SHORT');
    const s24 = sb.build({
      candidate: c24,
      horizon: 5,
      feature_snapshot: makeSnap(24),
      reference_price: Number.parseFloat(candles[24].close),
      logistic_prediction: { candidate_id: c24.candidate_id, direction: 'SHORT', horizon: 5, timestamp_us: c24.candidate_timestamp_us, p_meta: 0.68, actual_label: null },
      ridge_prediction: { candidate_id: c24.candidate_id, direction: 'SHORT', horizon: 5, timestamp_us: c24.candidate_timestamp_us, predicted_return: 0.002, actual_return: null },
      logistic_model_id: LOG_ID,
      ridge_model_id: RIDGE_ID,
    });
    const c25 = makeCand(25, 'LONG');
    const s25Rej = sb.build({
      candidate: c25,
      horizon: 5,
      feature_snapshot: makeSnap(25),
      reference_price: Number.parseFloat(candles[25].close),
      logistic_prediction: { candidate_id: c25.candidate_id, direction: 'LONG', horizon: 5, timestamp_us: c25.candidate_timestamp_us, p_meta: 0.30, actual_label: null },
      ridge_prediction: { candidate_id: c25.candidate_id, direction: 'LONG', horizon: 5, timestamp_us: c25.candidate_timestamp_us, predicted_return: 0.002, actual_return: null },
      logistic_model_id: LOG_ID,
      ridge_model_id: RIDGE_ID,
    });

    const eng = new PaperExecutionEngine(
      {
        latency_mode: 'FIXED_LATENCY',
        fixed_latency_us: 10_000,
        slippage_model: 'HALF_SPREAD_PLUS_VOLATILITY',
        volatility_window: 20,
      },
      resolver,
    );
    const out = eng.run({
      candles,
      signals: [s22, s24, s25Rej],
      dataset_identity: DATASET_ID,
      signal_config_hash: sb.config.signal_config_hash,
      logistic_model_id: LOG_ID,
      ridge_model_id: RIDGE_ID,
    });

    // Exact hashes captured directly from untouched tag phase6-accepted
    expect(eng.config.execution_config_hash).toBe(
      'aabbf29919ee35fc23f5e0d5a469cbbbea6872800c5255645720e60665240052',
    );
    expect(out.result.simulation_identity_hash).toBe(
      '589702cc7ea315e82c2801e8f56b05f1000de14db0fc1c067891ea450e49f882',
    );
    expect(out.simulation_result_hash).toBe(
      '0ec6be42cdad8afbed82c72612dcf5d5fcebc23e57bd496b14152dc37a38d1cd',
    );
  });

  it('T3 (F-10): SimulationResult exposes builder_rejected_signals, admission_rejected_signals, and admission_rejection_reasons satisfying exact cardinality equations', () => {
    const candles = makeParityCandles(25);
    const datasetId = 'ds_t3_f10';
    const resolver = new InMemoryFeatureSnapshotResolver();
    const sb = new ResearchSignalBuilder({ p_meta_threshold: 0.5, min_predicted_return: 0.0 }, resolver);

    const sValid = makeManualSignal(sb, resolver, candles, {
      candleIndex: 5, direction: 'LONG', horizon: 5, logModelId: 'L1', ridgeModelId: 'R1', datasetIdentity: datasetId, tag: 't3_ok',
    });
    const sBuilderRej = makeManualSignal(sb, resolver, candles, {
      candleIndex: 6, direction: 'LONG', horizon: 5, logModelId: 'L1', ridgeModelId: 'R1', datasetIdentity: datasetId, pMeta: 0.2, tag: 't3_brej',
    });
    const sNullModel = makeManualSignal(sb, resolver, candles, {
      candleIndex: 7, direction: 'LONG', horizon: 5, logModelId: null, ridgeModelId: 'R1', datasetIdentity: datasetId, tag: 't3_nullm',
    });
    const sWrongModel = makeManualSignal(sb, resolver, candles, {
      candleIndex: 8, direction: 'LONG', horizon: 5, logModelId: 'L_OTHER', ridgeModelId: 'R1', datasetIdentity: datasetId, tag: 't3_wrongm',
    });

    const eng = new PaperExecutionEngine({ latency_mode: 'ZERO_LATENCY' }, resolver);
    const out = eng.run({
      candles,
      signals: [sValid, sBuilderRej, sNullModel, sWrongModel],
      dataset_identity: datasetId,
      signal_config_hash: sb.config.signal_config_hash,
      logistic_model_id: 'L1',
      ridge_model_id: 'R1',
    });

    const r = out.result as any;
    expect(r.total_signals).toBe(4);
    expect(r.eligible_signals).toBe(1);
    expect(r.builder_rejected_signals).toBe(1);
    expect(r.admission_rejected_signals).toBe(2);
    expect(r.rejected_signals).toBe(r.builder_rejected_signals + r.admission_rejected_signals);
    expect(r.total_signals).toBe(
      r.eligible_signals + r.builder_rejected_signals + r.admission_rejected_signals,
    );
    expect(r.admission_rejection_reasons).toEqual({
      [sNullModel.signal_id]: 'MISSING_MODEL_ARTIFACT',
      [sWrongModel.signal_id]: 'MODEL_ID_MISMATCH',
    });
    expect(Object.isFrozen(r.admission_rejection_reasons)).toBe(true);
  });

  it('T4 (F-11): unified per-signal semantic rejection vs batch-fatal integrity errors', () => {
    const candles = makeParityCandles(25);
    const datasetId = 'ds_t4_f11';
    const resolver = new InMemoryFeatureSnapshotResolver();
    const sb = new ResearchSignalBuilder({ p_meta_threshold: 0.5, min_predicted_return: 0.0 }, resolver);

    const sGood = makeManualSignal(sb, resolver, candles, {
      candleIndex: 5, direction: 'LONG', horizon: 5, logModelId: 'L1', ridgeModelId: 'R1', datasetIdentity: datasetId, tag: 't4_good',
    });
    const sNullModel = makeManualSignal(sb, resolver, candles, {
      candleIndex: 6, direction: 'LONG', horizon: 5, logModelId: null, ridgeModelId: 'R1', datasetIdentity: datasetId, tag: 't4_bad_sem',
    });
    const forgedBadRef: ResearchSignal = {
      ...sGood,
      signal_id: 'sig_t4_forged_ref_zero',
      reference_price: 0,
    };

    const eng = new PaperExecutionEngine({ latency_mode: 'ZERO_LATENCY' }, resolver);

    // (i) Per-signal semantic failures do NOT abort the batch
    const outSemantic = eng.run({
      candles,
      signals: [sGood, sNullModel, forgedBadRef],
      dataset_identity: datasetId,
      signal_config_hash: sb.config.signal_config_hash,
      logistic_model_id: 'L1',
      ridge_model_id: 'R1',
    });
    expect(outSemantic.result.executed_positions).toBe(1);
    expect((outSemantic.result as any).admission_rejected_signals).toBe(2);

    // (ii-a) DUPLICATE_SIGNAL_ID -> batch-fatal
    expect(() =>
      eng.run({
        candles,
        signals: [sGood, sGood],
        dataset_identity: datasetId,
        signal_config_hash: sb.config.signal_config_hash,
        logistic_model_id: 'L1',
        ridge_model_id: 'R1',
      }),
    ).toThrow(/DUPLICATE_SIGNAL_ID/);

    // (ii-b) Non-finite value on non-nullable field -> batch-fatal
    const nonFiniteFieldSig: ResearchSignal = {
      ...sGood,
      signal_id: 'sig_t4_nonfinite',
      decision_candle_index: Number.NaN,
    };
    expect(() =>
      eng.run({
        candles,
        signals: [sGood, nonFiniteFieldSig],
        dataset_identity: datasetId,
        signal_config_hash: sb.config.signal_config_hash,
        logistic_model_id: 'L1',
        ridge_model_id: 'R1',
      }),
    ).toThrow(/non-finite/i);

    // (ii-c) TIMESTAMP_OVERFLOW -> batch-fatal
    const engOverflow = new PaperExecutionEngine(
      { latency_mode: 'FIXED_LATENCY', fixed_latency_us: 1000 },
      resolver,
    );
    const overflowSig: ResearchSignal = {
      ...sGood,
      signal_id: 'sig_t4_overflow',
      decision_timestamp_us: Number.MAX_SAFE_INTEGER,
    };
    expect(() =>
      engOverflow.run({
        candles,
        signals: [overflowSig],
        dataset_identity: datasetId,
        signal_config_hash: sb.config.signal_config_hash,
        logistic_model_id: 'L1',
        ridge_model_id: 'R1',
      }),
    ).toThrow(TimestampOverflowError);

    // (ii-d) Non-finite or non-positive candle price -> batch-fatal INVALID_PRICE
    const badPriceCandles = candles.map((c, idx) =>
      idx === 6 ? { ...c, open: '0.00000000' } : c,
    );
    expect(() =>
      eng.run({
        candles: badPriceCandles,
        signals: [sGood],
        dataset_identity: datasetId,
        signal_config_hash: sb.config.signal_config_hash,
        logistic_model_id: 'L1',
        ridge_model_id: 'R1',
      }),
    ).toThrow(/INVALID_PRICE/);

    const nanCloseCandles = candles.map((c, idx) =>
      idx === 6 ? { ...c, close: 'NaN' } : c,
    );
    expect(() =>
      eng.run({
        candles: nanCloseCandles,
        signals: [sGood],
        dataset_identity: datasetId,
        signal_config_hash: sb.config.signal_config_hash,
        logistic_model_id: 'L1',
        ridge_model_id: 'R1',
      }),
    ).toThrow(/INVALID_PRICE/);
  });

  it('T5 (F-13): non-finite equity throws NON_FINITE_EQUITY and computeTimeSeriesMetrics follows explicit NaN/+-Infinity policy', () => {
    // Fatal accounting error when equity overflows to +Infinity or NaN
    expect(() =>
      computeEquityObservation({
        candleIndex: 1,
        timestampUs: BASE_US + ONE_MIN_US,
        closePrice: 50_000,
        initialEquityUsdt: Number.MAX_VALUE,
        realizedNetPnlUsdt: Number.MAX_VALUE,
        openPositions: [],
        previousObservation: null,
        intervalUs: ONE_MIN_US,
      }),
    ).toThrow(/NON_FINITE_EQUITY/);

    expect(() =>
      computeEquityObservation({
        candleIndex: 1,
        timestampUs: BASE_US + ONE_MIN_US,
        closePrice: 50_000,
        initialEquityUsdt: 100_000,
        realizedNetPnlUsdt: Number.NaN,
        openPositions: [],
        previousObservation: null,
        intervalUs: ONE_MIN_US,
      }),
    ).toThrow(/NON_FINITE_EQUITY/);

    // Written F-13 policy on computeTimeSeriesMetrics when given externally corrupted NaN / +-Infinity observations:
    //  - Any non-finite equity_usdt in the series invalidates path-dependent max_drawdown -> null
    //  - Non-finite final equity_usdt -> cumulative_return = null (if final is finite, cumulative_return uses final finite E_T)
    //  - Any non-finite periodic_return is excluded from Sharpe/Sortino; if any equity_usdt is non-finite or < 2 finite returns remain -> Sharpe/Sortino = null (never NaN/Infinity).
    for (const badVal of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const obsCorrupted: EquityObservation[] = [
        { candle_index: 0, timestamp_us: BASE_US, equity_usdt: 100_000, realized_net_pnl_usdt: 0, open_entry_fees_usdt: 0, unrealized_gross_pnl_usdt: 0, open_position_count: 0, periodic_return: null },
        { candle_index: 1, timestamp_us: BASE_US + ONE_MIN_US, equity_usdt: badVal, realized_net_pnl_usdt: 0, open_entry_fees_usdt: 0, unrealized_gross_pnl_usdt: 0, open_position_count: 0, periodic_return: badVal },
        { candle_index: 2, timestamp_us: BASE_US + 2 * ONE_MIN_US, equity_usdt: 101_000, realized_net_pnl_usdt: 1000, open_entry_fees_usdt: 0, unrealized_gross_pnl_usdt: 0, open_position_count: 0, periodic_return: 0.01 },
      ];
      const m = computeTimeSeriesMetrics(obsCorrupted, 100_000, ONE_MIN_US);
      expect(m.max_drawdown).toBeNull();
      expect(m.annualized_sharpe).toBeNull();
      expect(m.annualized_sortino).toBeNull();

      const obsFinalBad: EquityObservation[] = [
        { candle_index: 0, timestamp_us: BASE_US, equity_usdt: 100_000, realized_net_pnl_usdt: 0, open_entry_fees_usdt: 0, unrealized_gross_pnl_usdt: 0, open_position_count: 0, periodic_return: null },
        { candle_index: 1, timestamp_us: BASE_US + ONE_MIN_US, equity_usdt: badVal, realized_net_pnl_usdt: 0, open_entry_fees_usdt: 0, unrealized_gross_pnl_usdt: 0, open_position_count: 0, periodic_return: null },
      ];
      const mFinal = computeTimeSeriesMetrics(obsFinalBad, 100_000, ONE_MIN_US);
      expect(mFinal.cumulative_return).toBeNull();
      expect(mFinal.max_drawdown).toBeNull();
      expect(mFinal.annualized_sharpe).toBeNull();
      expect(mFinal.annualized_sortino).toBeNull();
    }
  });

  it('T6: Phase 5 (computeExecutableNetReturn) <-> Phase 6 (PaperExecutionEngine FOLD_MANIFEST_SET) exact <= 1e-12 equivalence on multi-fold LONG+SHORT + non-zero latency i+2 shift', () => {
    const candles = makeSyntheticMarketCandles(500, 610);
    const datasetId = 'ds_t6_equiv_v1';

    const fe = new FeatureEngine({
      normalizer: { window: 25, epsilon: 1e-12, clip_min: -10, clip_max: 10 },
    });
    const { featureVectors } = fe.generateFeatureVectors(candles);
    const snapMap = new Map(featureVectors.map((fv) => [fv.timestamp_us, fv]));

    const pe = new PatternEngine(new PatternEngineConfig());
    const matches = pe.processBatch(candles);

    const candBuilder = new MetaLabelCandidateBuilder();
    const candById = new Map(candBuilder.buildCandidateBatch(matches).map((c) => [c.candidate_id, c]));

    const seCfg = new StatisticalEngineConfig();
    const se = new StatisticalEngine(seCfg);
    const samples = se.generateDataset(matches, candles, snapMap, [5], {
      feature_set_version: CANDLE_OHLCV_STATS_V1,
    });

    const wfCfg = {
      min_train_candles: 160,
      val_window_candles: 100,
      max_horizon: 15 as const,
      min_train_samples: 8,
    };

    const wfLong = se.runExpandingWalkForward({
      samples,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: datasetId,
      feature_set_version: CANDLE_OHLCV_STATS_V1,
      walkForwardConfig: wfCfg,
      created_at_us: 0,
    });
    const wfShort = se.runExpandingWalkForward({
      samples,
      candles,
      direction: 'SHORT',
      horizon: 5,
      dataset_identity: datasetId,
      feature_set_version: CANDLE_OHLCV_STATS_V1,
      walkForwardConfig: wfCfg,
      created_at_us: 0,
    });

    expect(wfLong.evaluated_fold_count).toBeGreaterThanOrEqual(2);
    expect(wfShort.evaluated_fold_count).toBeGreaterThanOrEqual(2);

    const resolver = new InMemoryFeatureSnapshotResolver();
    const snapIdByTs = new Map<number, FeatureSnapshotIdentity>();
    for (let i = 0; i < featureVectors.length; i++) {
      const fv = featureVectors[i];
      const id: FeatureSnapshotIdentity = {
        feature_snapshot_id: fv.feature_set_id,
        feature_set_version: CANDLE_OHLCV_STATS_V1,
        dataset_identity: datasetId,
        instrument: fv.instrument,
        interval: fv.interval,
        candle_index: i,
        timestamp_us: fv.timestamp_us,
      };
      resolver.register(id);
      snapIdByTs.set(fv.timestamp_us, id);
    }

    const sb = new ResearchSignalBuilder(
      { p_meta_threshold: 0.0, min_predicted_return: -1.0 },
      resolver,
    );

    const buildForWf = (wf: typeof wfLong) => {
      const rMap = new Map(wf.ridge_predictions.map((rp) => [rp.candidate_id, rp]));
      return wf.logistic_predictions.map((lp) => {
        const c = candById.get(lp.candidate_id)!;
        const rp = rMap.get(lp.candidate_id)!;
        return sb.build({
          candidate: c,
          horizon: 5,
          feature_snapshot: snapIdByTs.get(c.candidate_timestamp_us)!,
          reference_price: Number.parseFloat(candles[c.candidate_candle_index].close),
          logistic_prediction: lp,
          ridge_prediction: rp,
          logistic_model_id: lp.model_id,
          ridge_model_id: rp.model_id,
        });
      });
    };

    const allSignals = [...buildForWf(wfLong), ...buildForWf(wfShort)];
    expect(allSignals.length).toBeGreaterThan(20);
    expect(allSignals.every((s) => s.status === 'ELIGIBLE')).toBe(true);

    // Phase 5-equivalent PaperExecutionEngine config (per S1 audit): ZERO_LATENCY + FIXED_BPS 1 bps + taker 5 bps
    const targetNotional = 10_000;
    const engEquiv = new PaperExecutionEngine(
      {
        latency_mode: 'ZERO_LATENCY',
        slippage_model: 'FIXED_BPS',
        fixed_slippage_bps: 1.0,
        taker_fee_bps: 5.0,
        target_notional_usdt: targetNotional,
      },
      resolver,
    );

    const outEquiv = engEquiv.run({
      admission_mode: 'FOLD_MANIFEST_SET',
      fold_manifests: [wfLong.manifest, wfShort.manifest],
      candles,
      signals: allSignals,
      dataset_identity: datasetId,
      signal_config_hash: sb.config.signal_config_hash,
    } as any);

    expect(outEquiv.result.eligible_signals).toBe(allSignals.length);
    expect(outEquiv.result.closed_positions).toBeGreaterThan(20);

    const sigById = new Map(allSignals.map((s) => [s.signal_id, s]));
    let maxAbsDelta = 0;
    let sumP5 = 0;
    let sumP6 = 0;
    let longCount = 0;
    let shortCount = 0;

    for (const pos of outEquiv.result.positions) {
      if (pos.exit_candle_index === null) continue;
      const sig = sigById.get(pos.signal_id)!;
      const i = sig.decision_candle_index;
      expect(pos.entry_candle_index).toBe(i + 1);
      expect(pos.exit_candle_index).toBe(i + 1 + pos.horizon);

      const dir = pos.direction === 'LONG_HYPOTHESIS' ? 'LONG' : 'SHORT';
      if (dir === 'LONG') longCount++;
      else shortCount++;

      const baseEntry = Number.parseFloat(candles[i + 1].open);
      const baseExit = Number.parseFloat(candles[i + 1 + pos.horizon].open);
      expect(pos.entry_base_price).toBe(baseEntry);
      expect(pos.exit_base_price).toBe(baseExit);

      const p5 = computeExecutableNetReturn(dir, baseEntry, baseExit, seCfg.cost);
      const p6NetRet = (pos.net_pnl as number) / targetNotional;
      const delta = Math.abs(p6NetRet - p5.net_return_exact);
      if (delta > maxAbsDelta) maxAbsDelta = delta;
      expect(delta).toBeLessThanOrEqual(1e-12);
      sumP5 += p5.net_return_exact;
      sumP6 += p6NetRet;
    }

    expect(longCount).toBeGreaterThan(5);
    expect(shortCount).toBeGreaterThan(5);
    expect(maxAbsDelta).toBeLessThanOrEqual(1e-12);
    expect(Math.abs(sumP6 / outEquiv.result.closed_positions - sumP5 / outEquiv.result.closed_positions)).toBeLessThanOrEqual(1e-12);

    // Non-zero latency case (FIXED_LATENCY 10ms on contiguous 1m data -> S1 audit: fill shifts to i + 2, exit to i + 2 + H)
    const engFixedLat = new PaperExecutionEngine(
      {
        latency_mode: 'FIXED_LATENCY',
        fixed_latency_us: 10_000,
        slippage_model: 'FIXED_BPS',
        fixed_slippage_bps: 1.0,
        taker_fee_bps: 5.0,
        target_notional_usdt: targetNotional,
      },
      resolver,
    );
    const outFixedLat = engFixedLat.run({
      admission_mode: 'FOLD_MANIFEST_SET',
      fold_manifests: [wfLong.manifest, wfShort.manifest],
      candles,
      signals: allSignals,
      dataset_identity: datasetId,
      signal_config_hash: sb.config.signal_config_hash,
    } as any);
    expect(outFixedLat.result.closed_positions).toBeGreaterThan(10);
    for (const pos of outFixedLat.result.positions) {
      const sig = sigById.get(pos.signal_id)!;
      expect(pos.entry_candle_index).toBe(sig.decision_candle_index + 2);
      if (pos.exit_candle_index !== null) {
        expect(pos.exit_candle_index).toBe(sig.decision_candle_index + 2 + pos.horizon);
      }
    }
  });
});
