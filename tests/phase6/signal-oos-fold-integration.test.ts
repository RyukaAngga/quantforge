/**
 * QuantForge Phase 6a — End-to-End OOS FoldManifest -> ResearchSignalBuilder Integration Tests
 *
 * Verifies Phase 5.1 / 5.2b -> Phase 6a reconciliation:
 *  - Only out-of-sample ExpandingWalkForward models verified by FoldModelValidityVerifier
 *    can produce ELIGIBLE ResearchSignals.
 *  - In-sample legacy models, wrong-fold models, initial-train-window candidates, and
 *    mismatched prediction fold_index/model_id are explicitly rejected.
 *  - Two independent runs and permuted input orders produce identical signal_manifest_hash
 *    with zero wall-clock (Date.now) dependency.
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
  createFoldModelValidityVerifier,
} from '@quantforge/statistical-engine';
import {
  ResearchSignalBuilder,
  InMemoryFeatureSnapshotResolver,
  computeSignalManifestHash,
} from '../../services/signal-engine/src/index.js';
import type {
  FeatureSnapshotIdentity,
  SignalBuildInput,
} from '../../services/signal-engine/src/index.js';

const INTERVAL_US = 60_000_000;
const DATASET_ID = 'phase6a_oos_integration_synth_v1';

function buildDeterministicCandles(count: number, seed = 601): CanonicalCandleEvent[] {
  const rng = new SeededRng(seed);
  const baseUs = Date.UTC(2025, 0, 1, 0, 0, 0) * 1000;
  let price = 50_000;
  return Array.from({ length: count }, (_, i) => {
    const startUs = baseUs + i * INTERVAL_US;
    const endUs = startUs + INTERVAL_US;
    const close = Math.max(100, price * Math.exp((rng.nextFloat() - 0.5) * 0.008));
    const high = Math.max(price, close) * 1.0015;
    const low = Math.min(price, close) * 0.9985;
    const open = price;
    price = close;
    const vol = 10 + rng.nextFloat() * 15;
    return {
      event_id: `kline_BTC/USDT_1m_${startUs}`,
      provider: 'exchange_kline_csv',
      instrument: 'BTC/USDT',
      event_type: 'CANDLE',
      timestamps: {
        event_time: endUs,
        receive_time: endUs + 100,
        process_time: endUs + 200,
      },
      is_synthetic: true,
      interval: '1m',
      start_time: startUs,
      end_time: endUs,
      open: open.toFixed(2),
      high: high.toFixed(2),
      low: low.toFixed(2),
      close: close.toFixed(2),
      volume: vol.toFixed(5),
      quote_volume: (vol * close).toFixed(2),
      trade_count: 42,
      is_closed: true,
    };
  });
}

function runOosPipelineFixture() {
  const candles = buildDeterministicCandles(480, 601);
  const fe = new FeatureEngine({
    normalizer: { window: 25, epsilon: 1e-12, clip_min: -10, clip_max: 10 },
  });
  const { featureVectors } = fe.generateFeatureVectors(candles);
  const snapMap = new Map(featureVectors.map((fv) => [fv.timestamp_us, fv]));

  const pe = new PatternEngine(new PatternEngineConfig());
  const matches = pe.processBatch(candles);

  const candBuilder = new MetaLabelCandidateBuilder();
  const candidates = candBuilder.buildCandidateBatch(matches);
  const candById = new Map(candidates.map((c) => [c.candidate_id, c]));

  const se = new StatisticalEngine(new StatisticalEngineConfig());
  const samples = se.generateDataset(matches, candles, snapMap, [5], {
    feature_set_version: CANDLE_OHLCV_STATS_V1,
  });

  const wf = se.runExpandingWalkForward({
    samples,
    candles,
    direction: 'LONG',
    horizon: 5,
    dataset_identity: DATASET_ID,
    feature_set_version: CANDLE_OHLCV_STATS_V1,
    walkForwardConfig: {
      min_train_candles: 160,
      val_window_candles: 100,
      max_horizon: 15,
      min_train_samples: 10,
    },
    created_at_us: 0,
  });

  const resolver = new InMemoryFeatureSnapshotResolver();
  const snapIdentityByTs = new Map<number, FeatureSnapshotIdentity>();
  for (let i = 0; i < featureVectors.length; i++) {
    const fv = featureVectors[i];
    const identity: FeatureSnapshotIdentity = {
      feature_snapshot_id: fv.feature_set_id,
      feature_set_version: CANDLE_OHLCV_STATS_V1,
      dataset_identity: DATASET_ID,
      instrument: fv.instrument,
      interval: fv.interval,
      candle_index: i,
      timestamp_us: fv.timestamp_us,
    };
    resolver.register(identity);
    snapIdentityByTs.set(fv.timestamp_us, identity);
  }

  const ridgeByCandId = new Map(wf.ridge_predictions.map((rp) => [rp.candidate_id, rp]));
  const verifier = createFoldModelValidityVerifier(wf.manifest);

  const buildInputs: SignalBuildInput[] = wf.logistic_predictions.map((lp) => {
    const cand = candById.get(lp.candidate_id)!;
    const rp = ridgeByCandId.get(lp.candidate_id)!;
    const snap = snapIdentityByTs.get(cand.candidate_timestamp_us)!;
    return {
      candidate: cand,
      horizon: 5,
      feature_snapshot: snap,
      reference_price: Number.parseFloat(candles[cand.candidate_candle_index].close),
      logistic_prediction: lp,
      ridge_prediction: rp,
      logistic_model_id: lp.model_id,
      ridge_model_id: rp.model_id,
    };
  });

  return { candles, samples, se, wf, resolver, verifier, candById, snapIdentityByTs, buildInputs };
}

describe('Phase 6a — OOS FoldManifest -> ResearchSignalBuilder Integration', () => {
  it('(1) admits valid OOS fold-verified predictions as ELIGIBLE and produces permutation-invariant manifest hash', () => {
    const fx = runOosPipelineFixture();
    expect(fx.wf.evaluated_fold_count).toBeGreaterThanOrEqual(2);
    expect(fx.buildInputs.length).toBeGreaterThan(10);

    // Permissive thresholds to verify OOS admission end-to-end
    const builder = new ResearchSignalBuilder(
      {
        p_meta_threshold: 0.0,
        min_predicted_return: -1.0,
        max_stale_tolerance_us: 0,
      },
      fx.resolver,
      fx.verifier,
    );

    const results = fx.buildInputs.map((inp) => builder.buildWithDiagnostics(inp));
    for (const r of results) {
      expect(r.signal.status).toBe('ELIGIBLE');
      expect(r.signal.rejection_reason).toBeNull();
      expect(r.diagnostics.fold_validity?.valid).toBe(true);
      expect(r.diagnostics.fold_validity?.reason).toBeNull();
      expect(Object.isFrozen(r.signal)).toBe(true);
      expect(Object.isFrozen(r.diagnostics)).toBe(true);
      expect(Object.isFrozen(r.diagnostics.fold_validity)).toBe(true);
    }

    const signals = results.map((r) => r.signal);
    const hashForward = computeSignalManifestHash(signals);
    const hashReversed = computeSignalManifestHash([...signals].reverse());
    expect(hashForward).toBe(hashReversed);

    // Independent second pipeline run produces byte-identical manifest hash
    const fx2 = runOosPipelineFixture();
    const builder2 = new ResearchSignalBuilder(
      { p_meta_threshold: 0.0, min_predicted_return: -1.0, max_stale_tolerance_us: 0 },
      fx2.resolver,
      fx2.verifier,
    );
    const hashRun2 = computeSignalManifestHash(builder2.buildBatch(fx2.buildInputs));
    expect(hashRun2).toBe(hashForward);
  });

  it('(2) rejects in-sample legacy models and cross-fold models with INVALID_MODEL_FOLD_VALIDITY even at p_meta=0.99', () => {
    const fx = runOosPipelineFixture();
    const legacyLog = fx.se.fitAndEvaluateLogistic(fx.samples, 'LONG', 5, DATASET_ID, 0);
    const legacyRidge = fx.se.fitAndEvaluateRidge(fx.samples, 'LONG', 5, DATASET_ID, 0);

    const builder = new ResearchSignalBuilder(
      { p_meta_threshold: 0.5, min_predicted_return: 0.0 },
      fx.resolver,
      fx.verifier,
    );

    const base = fx.buildInputs[0];
    // (a) In-sample legacy model IDs forced with extreme high scores
    const inSampleRes = builder.buildWithDiagnostics({
      ...base,
      logistic_model_id: legacyLog.lineage.model_id,
      ridge_model_id: legacyRidge.lineage.model_id,
      logistic_prediction: {
        ...base.logistic_prediction!,
        p_meta: 0.99,
        model_id: legacyLog.lineage.model_id,
      },
      ridge_prediction: {
        ...base.ridge_prediction!,
        predicted_return: 0.05,
        model_id: legacyRidge.lineage.model_id,
      },
    });
    expect(inSampleRes.signal.status).toBe('REJECTED');
    expect(inSampleRes.signal.rejection_reason).toBe('INVALID_MODEL_FOLD_VALIDITY');
    expect(inSampleRes.diagnostics.fold_validity?.valid).toBe(false);
    expect(inSampleRes.diagnostics.fold_validity?.reason).toBe('MODEL_ID_MISMATCH_FOR_FOLD');

    // (b) Cross-fold leakage: apply fold 1's model IDs to a fold 0 candidate
    const fold0 = fx.wf.manifest.folds.find((f) => f.status === 'EVALUATED')!;
    const fold1 = fx.wf.manifest.folds.find(
      (f) => f.status === 'EVALUATED' && f.fold_index > fold0.fold_index,
    )!;
    const fold0Input = fx.buildInputs.find(
      (inp) => inp.logistic_prediction?.fold_index === fold0.fold_index,
    )!;
    const crossFoldRes = builder.buildWithDiagnostics({
      ...fold0Input,
      logistic_model_id: fold1.logistic_model_id,
      ridge_model_id: fold1.ridge_model_id,
      logistic_prediction: {
        ...fold0Input.logistic_prediction!,
        p_meta: 0.99,
        model_id: fold1.logistic_model_id!,
        fold_index: fold1.fold_index,
      },
      ridge_prediction: {
        ...fold0Input.ridge_prediction!,
        predicted_return: 0.05,
        model_id: fold1.ridge_model_id!,
        fold_index: fold1.fold_index,
      },
    });
    expect(crossFoldRes.signal.status).toBe('REJECTED');
    expect(crossFoldRes.signal.rejection_reason).toBe('INVALID_MODEL_FOLD_VALIDITY');
    expect(crossFoldRes.diagnostics.fold_validity?.reason).toBe('MODEL_ID_MISMATCH_FOR_FOLD');

    // (c) Candidate inside initial training window (outside any OOS validation fold) -> NO_COVERING_FOLD
    const trainWindowCand = [...fx.candById.values()].find(
      (c) => c.direction === 'LONG' && c.candidate_candle_index < fold0.window.val_start_candle_index,
    )!;
    const trainSnap = fx.snapIdentityByTs.get(trainWindowCand.candidate_timestamp_us)!;
    const trainWinRes = builder.buildWithDiagnostics({
      candidate: trainWindowCand,
      horizon: 5,
      feature_snapshot: trainSnap,
      reference_price: Number.parseFloat(fx.candles[trainWindowCand.candidate_candle_index].close),
      logistic_model_id: fold0.logistic_model_id,
      ridge_model_id: fold0.ridge_model_id,
      logistic_prediction: {
        candidate_id: trainWindowCand.candidate_id,
        direction: 'LONG',
        horizon: 5,
        timestamp_us: trainWindowCand.candidate_timestamp_us,
        p_meta: 0.95,
        actual_label: 1,
        fold_index: fold0.fold_index,
        model_id: fold0.logistic_model_id!,
      },
      ridge_prediction: {
        candidate_id: trainWindowCand.candidate_id,
        direction: 'LONG',
        horizon: 5,
        timestamp_us: trainWindowCand.candidate_timestamp_us,
        predicted_return: 0.03,
        actual_return: 0.03,
        fold_index: fold0.fold_index,
        model_id: fold0.ridge_model_id!,
      },
    });
    expect(trainWinRes.signal.status).toBe('REJECTED');
    expect(trainWinRes.signal.rejection_reason).toBe('INVALID_MODEL_FOLD_VALIDITY');
    expect(trainWinRes.diagnostics.fold_validity?.reason).toBe('NO_COVERING_FOLD');
  });

  it('(3) rejects prediction model_id / fold_index tampering with INVALID_DATA_LINEAGE or INVALID_MODEL_FOLD_VALIDITY', () => {
    const fx = runOosPipelineFixture();
    const builder = new ResearchSignalBuilder(
      { p_meta_threshold: 0.0, min_predicted_return: -1.0 },
      fx.resolver,
      fx.verifier,
    );
    const base = fx.buildInputs[0];

    // Prediction carries a different model_id than SignalBuildInput.logistic_model_id -> INVALID_DATA_LINEAGE
    const tamperedModelId = builder.build({
      ...base,
      logistic_prediction: {
        ...base.logistic_prediction!,
        model_id: 'tampered_model_id_xyz',
      },
    });
    expect(tamperedModelId.status).toBe('REJECTED');
    expect(tamperedModelId.rejection_reason).toBe('INVALID_DATA_LINEAGE');

    // Logistic and Ridge predictions claim different fold_index -> INVALID_DATA_LINEAGE
    const splitFoldPreds = builder.build({
      ...base,
      ridge_prediction: {
        ...base.ridge_prediction!,
        fold_index: (base.logistic_prediction!.fold_index ?? 0) + 1,
      },
    });
    expect(splitFoldPreds.status).toBe('REJECTED');
    expect(splitFoldPreds.rejection_reason).toBe('INVALID_DATA_LINEAGE');

    // Both predictions claim wrong fold_index vs covering fold -> INVALID_MODEL_FOLD_VALIDITY
    const wrongFoldClaim = builder.build({
      ...base,
      logistic_prediction: {
        ...base.logistic_prediction!,
        fold_index: (base.logistic_prediction!.fold_index ?? 0) + 99,
      },
      ridge_prediction: {
        ...base.ridge_prediction!,
        fold_index: (base.ridge_prediction!.fold_index ?? 0) + 99,
      },
    });
    expect(wrongFoldClaim.status).toBe('REJECTED');
    expect(wrongFoldClaim.rejection_reason).toBe('INVALID_MODEL_FOLD_VALIDITY');
  });
});
