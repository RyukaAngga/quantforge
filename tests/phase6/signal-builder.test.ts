/**
 * QuantForge Phase 6 — ResearchSignalBuilder, FeatureSnapshotResolver & SignalManifest Tests
 *
 * Covers:
 *  - Cardinality & unique-ID batch preservation
 *  - Directional predicted_return >= min_predicted_return for LONG & SHORT (P6-R23, P6-R65)
 *  - Exact signal_id hash payload completeness & nullable model IDs (P6-R19, P6-R25)
 *  - Immutable reference_price = P_close[i] & non-finite manifest boundary (P6-R20, F-01)
 *  - Unconditional candle-index safe-integer validation with & without resolver (F-02)
 *  - Prediction-to-candidate lineage consistency (ID, direction, horizon) & allowed horizons (F-03)
 *  - Missing vs invalid model output diagnostics & responsible-model attribution (F-04)
 *  - Deterministic duplicate snapshot registration (idempotent identical vs conflicting throw, F-05)
 *  - Duplicate signal_id rejection & permutation invariance in SignalManifest (F-06)
 *  - Negative-zero boundary normalization (F-07)
 *  - Deterministic freshness & causality (P6-R37), deep immutability (P6-R54, R58),
 *    canonical 3-key manifest ordering incl. secondary decision_candle_index (P6-R43, R66)
 */

import { describe, it, expect } from 'vitest';
import type { TargetHorizon } from '@quantforge/statistical-engine';
import {
  ResearchSignalBuilder,
  InMemoryFeatureSnapshotResolver,
  sortSignalsCanonically,
  computeSignalManifestHash,
  canonicalSerialize,
  sha256Hex,
  TimestampOverflowError,
  type ResearchSignal,
  type SignalBuildInput,
  type SignalIdentityPayload,
} from '@quantforge/signal-engine';
import {
  DEFAULT_LOGISTIC_MODEL_ID,
  DEFAULT_RIDGE_MODEL_ID,
  ONE_MINUTE_US,
  makeCandle,
  makeCandidate,
  makeFeatureSnapshot,
  makeLogisticPrediction,
  makeRidgePrediction,
} from './helpers/test-fixtures.js';

function makeValidInput(
  overrides?: Partial<SignalBuildInput>,
  candleIndex: number = 25,
): SignalBuildInput {
  const candle = makeCandle({
    index: candleIndex,
    open: 50_000 + candleIndex * 10,
    close: 50_005 + candleIndex * 10,
  });
  const candidate = makeCandidate(candleIndex, candle, 'LONG');
  const snapshot = makeFeatureSnapshot(candleIndex, candle);
  return {
    candidate,
    horizon: 5,
    feature_snapshot: snapshot,
    reference_price: Number(candle.close),
    logistic_prediction: makeLogisticPrediction(candidate, 5, 0.65),
    ridge_prediction: makeRidgePrediction(candidate, 5, 0.0025),
    logistic_model_id: DEFAULT_LOGISTIC_MODEL_ID,
    ridge_model_id: DEFAULT_RIDGE_MODEL_ID,
    ...overrides,
  };
}

describe('Phase 6 — ResearchSignalBuilder, Resolver & SignalManifest', () => {
  describe('eligibility, cardinality & directional Ridge semantics (P6-R23, P6-R65)', () => {
    it('builds ELIGIBLE LONG_HYPOTHESIS and SHORT_HYPOTHESIS signals using identical y_hat >= min_predicted_return rule', () => {
      const builder = new ResearchSignalBuilder({
        p_meta_threshold: 0.5,
        min_predicted_return: 0.0,
      });

      const candle = makeCandle({ index: 30, open: 50_300, close: 50_310 });
      const longCand = makeCandidate(30, candle, 'LONG');
      const shortCand = makeCandidate(30, candle, 'SHORT');
      const snap = makeFeatureSnapshot(30, candle);

      const longSig = builder.build({
        candidate: longCand,
        horizon: 5,
        feature_snapshot: snap,
        reference_price: Number(candle.close),
        logistic_prediction: makeLogisticPrediction(longCand, 5, 0.5),
        ridge_prediction: makeRidgePrediction(longCand, 5, 0.0),
        logistic_model_id: DEFAULT_LOGISTIC_MODEL_ID,
        ridge_model_id: DEFAULT_RIDGE_MODEL_ID,
      });

      const shortSig = builder.build({
        candidate: shortCand,
        horizon: 5,
        feature_snapshot: snap,
        reference_price: Number(candle.close),
        logistic_prediction: makeLogisticPrediction(shortCand, 5, 0.72),
        ridge_prediction: makeRidgePrediction(shortCand, 5, 0.0012),
        logistic_model_id: DEFAULT_LOGISTIC_MODEL_ID,
        ridge_model_id: DEFAULT_RIDGE_MODEL_ID,
      });

      const shortRejected = builder.build({
        candidate: shortCand,
        horizon: 5,
        feature_snapshot: snap,
        reference_price: Number(candle.close),
        logistic_prediction: makeLogisticPrediction(shortCand, 5, 0.72),
        ridge_prediction: makeRidgePrediction(shortCand, 5, -0.0001),
        logistic_model_id: DEFAULT_LOGISTIC_MODEL_ID,
        ridge_model_id: DEFAULT_RIDGE_MODEL_ID,
      });

      expect(longSig.direction).toBe('LONG_HYPOTHESIS');
      expect(longSig.status).toBe('ELIGIBLE');
      expect(longSig.rejection_reason).toBeNull();
      expect(longSig.reference_price).toBe(50_310);

      expect(shortSig.direction).toBe('SHORT_HYPOTHESIS');
      expect(shortSig.status).toBe('ELIGIBLE');
      expect(shortSig.rejection_reason).toBeNull();

      expect(shortRejected.status).toBe('REJECTED');
      expect(shortRejected.rejection_reason).toBe('PREDICTED_RETURN_BELOW_MIN');
    });

    it('preserves 1:1 batch cardinality across distinct mixed eligible and rejected candidates', () => {
      const builder = new ResearchSignalBuilder();
      const input1 = makeValidInput(undefined, 25);
      const input2Base = makeValidInput(undefined, 26);
      const input2 = {
        ...input2Base,
        logistic_prediction: makeLogisticPrediction(input2Base.candidate, 5, 0.49),
      };
      const input3Base = makeValidInput(undefined, 27);
      const input3 = {
        ...input3Base,
        ridge_prediction: makeRidgePrediction(input3Base.candidate, 5, -0.001),
      };

      const batch = builder.buildBatch([input1, input2, input3]);
      expect(batch).toHaveLength(3);
      expect(new Set(batch.map((s) => s.signal_id)).size).toBe(3);
      expect(batch[0].status).toBe('ELIGIBLE');
      expect(batch[1].status).toBe('REJECTED');
      expect(batch[1].rejection_reason).toBe('P_META_BELOW_THRESHOLD');
      expect(batch[2].status).toBe('REJECTED');
      expect(batch[2].rejection_reason).toBe('PREDICTED_RETURN_BELOW_MIN');
    });
  });

  describe('exact signal_id hash payload completeness & nullable model IDs (P6-R19, P6-R25)', () => {
    it('computes exact SHA-256 suffix from SignalIdentityPayload and changes on every single payload field mutation', () => {
      const builderA = new ResearchSignalBuilder({ p_meta_threshold: 0.5 });
      const builderB = new ResearchSignalBuilder({ p_meta_threshold: 0.6 });
      const base = makeValidInput();

      const sigBase = builderA.build(base);

      // Independently recompute authoritative SignalIdentityPayload hash
      const expectedPayload: SignalIdentityPayload = {
        candidate_id: base.candidate.candidate_id,
        horizon: base.horizon,
        direction: 'LONG_HYPOTHESIS',
        logistic_model_id: base.logistic_model_id,
        ridge_model_id: base.ridge_model_id,
        signal_config_hash: builderA.config.signal_config_hash,
      };
      const expectedHash12 = sha256Hex(canonicalSerialize(expectedPayload)).slice(0, 12);
      expect(sigBase.signal_id).toBe(
        `sig_${base.candidate.candidate_id}_H5_L_${expectedHash12}`,
      );

      // Mutate each individual SignalIdentityPayload field
      const diffCandidate = builderA.build({
        ...base,
        candidate: { ...base.candidate, candidate_id: 'mc_other' },
        logistic_prediction: {
          ...base.logistic_prediction!,
          candidate_id: 'mc_other',
        },
        ridge_prediction: {
          ...base.ridge_prediction!,
          candidate_id: 'mc_other',
        },
      });
      const diffHorizon = builderA.build({
        ...base,
        horizon: 15,
        logistic_prediction: { ...base.logistic_prediction!, horizon: 15 },
        ridge_prediction: { ...base.ridge_prediction!, horizon: 15 },
      });
      const diffDirection = builderA.build({
        ...base,
        candidate: { ...base.candidate, direction: 'SHORT' },
        logistic_prediction: { ...base.logistic_prediction!, direction: 'SHORT' },
        ridge_prediction: { ...base.ridge_prediction!, direction: 'SHORT' },
      });
      const diffLogisticId = builderA.build({
        ...base,
        logistic_model_id: 'mdl_logistic_alt',
      });
      const diffRidgeId = builderA.build({
        ...base,
        ridge_model_id: 'mdl_ridge_alt',
      });
      const diffConfigHash = builderB.build(base);
      const nullLogisticOnly = builderA.build({
        ...base,
        logistic_model_id: null,
      });
      const nullRidgeOnly = builderA.build({
        ...base,
        ridge_model_id: null,
      });
      const nullBoth = builderA.build({
        ...base,
        logistic_model_id: null,
        ridge_model_id: null,
      });

      const allIds = new Set([
        sigBase.signal_id,
        diffCandidate.signal_id,
        diffHorizon.signal_id,
        diffDirection.signal_id,
        diffLogisticId.signal_id,
        diffRidgeId.signal_id,
        diffConfigHash.signal_id,
        nullLogisticOnly.signal_id,
        nullRidgeOnly.signal_id,
        nullBoth.signal_id,
      ]);
      expect(allIds.size).toBe(10);
      expect(nullBoth.logistic_model_id).toBeNull();
      expect(nullBoth.ridge_model_id).toBeNull();
      expect(nullBoth.status).toBe('ELIGIBLE');
    });
  });

  describe('unconditional candle-index validation (F-02) & -0 normalization (F-07)', () => {
    const invalidCandleIndices = [
      -1,
      -100,
      2.5,
      0.1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
    ];

    for (const badIdx of invalidCandleIndices) {
      it(`throws INVALID_CANDLE_INDEX without resolver for candidate_candle_index = ${String(badIdx)}`, () => {
        const builder = new ResearchSignalBuilder();
        const base = makeValidInput();
        expect(() =>
          builder.build({
            ...base,
            candidate: { ...base.candidate, candidate_candle_index: badIdx },
          }),
        ).toThrow(/INVALID_CANDLE_INDEX/);
      });

      it(`throws INVALID_CANDLE_INDEX without resolver for feature_snapshot.candle_index = ${String(badIdx)}`, () => {
        const builder = new ResearchSignalBuilder();
        const base = makeValidInput();
        expect(() =>
          builder.build({
            ...base,
            feature_snapshot: { ...base.feature_snapshot, candle_index: badIdx },
          }),
        ).toThrow(/INVALID_CANDLE_INDEX/);
      });
    }

    it('normalizes -0 timestamps and -0 candle indices to +0', () => {
      const builder = new ResearchSignalBuilder();
      const base = makeValidInput();
      const sig = builder.build({
        ...base,
        candidate: {
          ...base.candidate,
          candidate_timestamp_us: -0,
          candidate_candle_index: -0,
        },
        feature_snapshot: {
          ...base.feature_snapshot,
          timestamp_us: -0,
          candle_index: -0,
        },
      });

      expect(Object.is(sig.decision_timestamp_us, 0)).toBe(true);
      expect(Object.is(sig.decision_candle_index, 0)).toBe(true);
      expect(Object.is(sig.feature_snapshot_timestamp_us, 0)).toBe(true);
      expect(Object.is(sig.feature_snapshot_candle_index, 0)).toBe(true);
      expect(sig.status).toBe('ELIGIBLE');
    });
  });

  describe('prediction lineage consistency & allowed horizon set (F-03)', () => {
    it('accepts all four allowed TargetHorizon values {1, 5, 15, 60} and throws on invalid runtime horizon', () => {
      const builder = new ResearchSignalBuilder();
      for (const h of [1, 5, 15, 60] as const) {
        const base = makeValidInput();
        const sig = builder.build({
          ...base,
          horizon: h,
          logistic_prediction: makeLogisticPrediction(base.candidate, h, 0.7),
          ridge_prediction: makeRidgePrediction(base.candidate, h, 0.002),
        });
        expect(sig.status).toBe('ELIGIBLE');
        expect(sig.horizon).toBe(h);
      }

      for (const badH of [0, 3, 30, -5, Number.NaN]) {
        const base = makeValidInput();
        expect(() =>
          builder.build({
            ...base,
            horizon: badH as unknown as TargetHorizon,
          }),
        ).toThrow(/INVALID_HORIZON/);
      }
    });

    it('rejects candidate_id, direction, or horizon mismatch between candidate and Logistic/Ridge predictions', () => {
      const builder = new ResearchSignalBuilder();
      const base = makeValidInput();

      // Logistic mismatches
      expect(
        builder.build({
          ...base,
          logistic_prediction: {
            ...base.logistic_prediction!,
            candidate_id: 'mc_wrong',
          },
        }),
      ).toMatchObject({
        status: 'REJECTED',
        rejection_reason: 'INVALID_DATA_LINEAGE',
      });

      expect(
        builder.build({
          ...base,
          logistic_prediction: {
            ...base.logistic_prediction!,
            direction: 'SHORT',
          },
        }),
      ).toMatchObject({
        status: 'REJECTED',
        rejection_reason: 'INVALID_DATA_LINEAGE',
      });

      expect(
        builder.build({
          ...base,
          logistic_prediction: {
            ...base.logistic_prediction!,
            horizon: 15,
          },
        }),
      ).toMatchObject({
        status: 'REJECTED',
        rejection_reason: 'INVALID_DATA_LINEAGE',
      });

      // Ridge mismatches (prevents silent directional flip!)
      expect(
        builder.build({
          ...base,
          ridge_prediction: {
            ...base.ridge_prediction!,
            candidate_id: 'mc_wrong',
          },
        }),
      ).toMatchObject({
        status: 'REJECTED',
        rejection_reason: 'INVALID_DATA_LINEAGE',
      });

      expect(
        builder.build({
          ...base,
          ridge_prediction: {
            ...base.ridge_prediction!,
            direction: 'SHORT',
          },
        }),
      ).toMatchObject({
        status: 'REJECTED',
        rejection_reason: 'INVALID_DATA_LINEAGE',
      });

      expect(
        builder.build({
          ...base,
          ridge_prediction: {
            ...base.ridge_prediction!,
            horizon: 60,
          },
        }),
      ).toMatchObject({
        status: 'REJECTED',
        rejection_reason: 'INVALID_DATA_LINEAGE',
      });
    });
  });

  describe('freshness, causality, builder without resolver, and duplicate snapshot registration (P6-R37, R48, R57, R63, F-05)', () => {
    it('enforces freshness boundary, stale rejection, future snapshot causality, and alignment WITHOUT injected resolver', () => {
      const builder = new ResearchSignalBuilder({
        max_stale_tolerance_us: 300_000_000,
      });
      const base = makeValidInput();
      const tDec = base.candidate.candidate_timestamp_us;

      expect(
        builder.build({
          ...base,
          feature_snapshot: {
            ...base.feature_snapshot,
            timestamp_us: tDec - 300_000_000,
          },
        }).status,
      ).toBe('ELIGIBLE');

      expect(
        builder.build({
          ...base,
          feature_snapshot: {
            ...base.feature_snapshot,
            timestamp_us: tDec - 300_000_001,
          },
        }),
      ).toMatchObject({
        status: 'REJECTED',
        rejection_reason: 'FEATURE_SNAPSHOT_STALE',
      });

      expect(
        builder.build({
          ...base,
          feature_snapshot: {
            ...base.feature_snapshot,
            timestamp_us: tDec + 1,
          },
        }),
      ).toMatchObject({
        status: 'REJECTED',
        rejection_reason: 'INVALID_DATA_LINEAGE',
      });

      // Candle misalignment WITHOUT resolver
      expect(
        builder.build({
          ...base,
          feature_snapshot: { ...base.feature_snapshot, candle_index: 24 },
        }),
      ).toMatchObject({
        status: 'REJECTED',
        rejection_reason: 'FEATURE_CANDLE_MISALIGNMENT',
      });

      // Instrument & interval stream mismatch WITHOUT resolver
      expect(
        builder.build({
          ...base,
          feature_snapshot: { ...base.feature_snapshot, instrument: 'ETH/USDT' },
        }),
      ).toMatchObject({
        status: 'REJECTED',
        rejection_reason: 'INVALID_DATA_LINEAGE',
      });

      expect(
        builder.build({
          ...base,
          feature_snapshot: { ...base.feature_snapshot, interval: '5m' },
        }),
      ).toMatchObject({
        status: 'REJECTED',
        rejection_reason: 'INVALID_DATA_LINEAGE',
      });
    });

    it('handles resolver validation (unknown ID, dataset, candle, stream/version) and deterministic duplicate registration (F-05)', () => {
      const base = makeValidInput();
      const resolver = new InMemoryFeatureSnapshotResolver([base.feature_snapshot]);

      // Identical re-registration is idempotent
      resolver.register({ ...base.feature_snapshot });
      expect(resolver.size).toBe(1);

      // Conflicting duplicate registration throws explicitly and preserves original entry
      expect(() =>
        resolver.register({
          ...base.feature_snapshot,
          dataset_identity: 'dataset_conflict',
        }),
      ).toThrow(/CONFLICTING_FEATURE_SNAPSHOT_REGISTRATION/);
      expect(
        resolver.resolve(base.feature_snapshot.feature_snapshot_id)?.dataset_identity,
      ).toBe(base.feature_snapshot.dataset_identity);

      expect(resolver.resolve('')).toBeNull();

      const builder = new ResearchSignalBuilder(undefined, resolver);
      expect(builder.build(base).status).toBe('ELIGIBLE');

      expect(
        builder.build({
          ...base,
          feature_snapshot: {
            ...base.feature_snapshot,
            feature_snapshot_id: 'fsnap_unknown_999',
          },
        }),
      ).toMatchObject({
        status: 'REJECTED',
        rejection_reason: 'INVALID_FEATURE_SNAPSHOT_REFERENCE',
      });

      expect(
        builder.build({
          ...base,
          feature_snapshot: {
            ...base.feature_snapshot,
            dataset_identity: 'dataset_tampered',
          },
        }),
      ).toMatchObject({
        status: 'REJECTED',
        rejection_reason: 'INVALID_DATASET_LINEAGE',
      });

      expect(
        builder.build({
          ...base,
          feature_snapshot: { ...base.feature_snapshot, candle_index: 24 },
        }),
      ).toMatchObject({
        status: 'REJECTED',
        rejection_reason: 'FEATURE_CANDLE_MISALIGNMENT',
      });

      expect(
        builder.build({
          ...base,
          feature_snapshot: {
            ...base.feature_snapshot,
            feature_set_version: 'v9.9.9',
          },
        }),
      ).toMatchObject({
        status: 'REJECTED',
        rejection_reason: 'INVALID_DATA_LINEAGE',
      });
    });

    it('defensively freezes snapshots stored inside InMemoryFeatureSnapshotResolver', () => {
      const base = makeValidInput();
      const mutableSnap = { ...base.feature_snapshot };
      const resolver = new InMemoryFeatureSnapshotResolver([mutableSnap]);

      (mutableSnap as { dataset_identity: string }).dataset_identity = 'MUTATED';
      const resolved = resolver.resolve(base.feature_snapshot.feature_snapshot_id);
      expect(resolved).not.toBeNull();
      expect(resolved?.dataset_identity).toBe(base.feature_snapshot.dataset_identity);
      expect(Object.isFrozen(resolved)).toBe(true);
    });
  });

  describe('missing vs invalid model output diagnostics (F-04) & rejected-signal manifest serialization (F-01)', () => {
    it('attributes invalid vs missing model outputs to exact responsible model(s) via buildWithDiagnostics', () => {
      const builder = new ResearchSignalBuilder();
      const base = makeValidInput();

      // 1. Logistic NaN + Ridge valid -> LOGISTIC responsible
      const resLogNaN = builder.buildWithDiagnostics({
        ...base,
        logistic_prediction: makeLogisticPrediction(base.candidate, 5, Number.NaN),
      });
      expect(resLogNaN.signal.status).toBe('REJECTED');
      expect(resLogNaN.signal.rejection_reason).toBe('INVALID_MODEL_OUTPUT');
      expect(resLogNaN.signal.p_meta).toBeNull();
      expect(resLogNaN.signal.predicted_return).toBe(0.0025);
      expect(resLogNaN.diagnostics).toEqual({
        reference_price_status: 'VALID',
        logistic_output_status: 'NON_FINITE_NAN',
        ridge_output_status: 'VALID',
        responsible_models: ['LOGISTIC'],
      });
      expect(Object.isFrozen(resLogNaN.diagnostics)).toBe(true);

      // 2. Logistic NaN + Ridge missing (null) -> both stored fields null, still attributed strictly to LOGISTIC
      const resLogNaNRidgeMissing = builder.buildWithDiagnostics({
        ...base,
        logistic_prediction: makeLogisticPrediction(base.candidate, 5, Number.NaN),
        ridge_prediction: null,
      });
      expect(resLogNaNRidgeMissing.signal.rejection_reason).toBe('INVALID_MODEL_OUTPUT');
      expect(resLogNaNRidgeMissing.signal.p_meta).toBeNull();
      expect(resLogNaNRidgeMissing.signal.predicted_return).toBeNull();
      expect(resLogNaNRidgeMissing.diagnostics.logistic_output_status).toBe('NON_FINITE_NAN');
      expect(resLogNaNRidgeMissing.diagnostics.ridge_output_status).toBe('MISSING');
      expect(resLogNaNRidgeMissing.diagnostics.responsible_models).toEqual(['LOGISTIC']);

      // 3. Logistic +Inf and Ridge -Inf -> both responsible
      const resBothInf = builder.buildWithDiagnostics({
        ...base,
        logistic_prediction: makeLogisticPrediction(base.candidate, 5, Number.POSITIVE_INFINITY),
        ridge_prediction: makeRidgePrediction(base.candidate, 5, Number.NEGATIVE_INFINITY),
      });
      expect(resBothInf.diagnostics.logistic_output_status).toBe('NON_FINITE_POS_INF');
      expect(resBothInf.diagnostics.ridge_output_status).toBe('NON_FINITE_NEG_INF');
      expect(resBothInf.diagnostics.responsible_models).toEqual(['LOGISTIC', 'RIDGE']);

      // 4. Out-of-range finite p_meta preserved verbatim (not null)
      const resOutOfRange = builder.buildWithDiagnostics({
        ...base,
        logistic_prediction: makeLogisticPrediction(base.candidate, 5, 1.05),
      });
      expect(resOutOfRange.signal.rejection_reason).toBe('INVALID_MODEL_OUTPUT');
      expect(resOutOfRange.signal.p_meta).toBe(1.05);
      expect(resOutOfRange.diagnostics.logistic_output_status).toBe('OUT_OF_RANGE');
      expect(resOutOfRange.diagnostics.responsible_models).toEqual(['LOGISTIC']);

      // 5. Genuinely missing predictions -> MISSING_PREDICTION with exact model attribution
      const resMissingRidge = builder.buildWithDiagnostics({
        ...base,
        ridge_prediction: null,
      });
      expect(resMissingRidge.signal.rejection_reason).toBe('MISSING_PREDICTION');
      expect(resMissingRidge.diagnostics.ridge_output_status).toBe('MISSING');
      expect(resMissingRidge.diagnostics.responsible_models).toEqual(['RIDGE']);

      const resMissingBoth = builder.buildWithDiagnostics({
        ...base,
        logistic_prediction: null,
        ridge_prediction: null,
      });
      expect(resMissingBoth.signal.rejection_reason).toBe('MISSING_PREDICTION');
      expect(resMissingBoth.diagnostics.responsible_models).toEqual(['LOGISTIC', 'RIDGE']);
    });

    it('enforces P6-R69 numerical matrix (100, 0, -10, -0, NaN, +Inf, -Inf), full manifest coverage, null!=0, runtime non-number guard, builder serializability, and strict P6-R18 on manual objects', () => {
      const builder = new ResearchSignalBuilder();

      // 1. Exact 7-row numerical matrix
      const rPos = builder.buildWithDiagnostics({ ...makeValidInput(undefined, 18), reference_price: 100 });
      expect(rPos.signal.reference_price).toBe(100);
      expect(rPos.signal.status).toBe('ELIGIBLE');
      expect(rPos.signal.rejection_reason).toBeNull();
      expect(rPos.diagnostics.reference_price_status).toBe('VALID');

      const rZero = builder.buildWithDiagnostics({ ...makeValidInput(undefined, 19), reference_price: 0 });
      expect(Object.is(rZero.signal.reference_price, 0)).toBe(true);
      expect(rZero.signal.status).toBe('REJECTED');
      expect(rZero.signal.rejection_reason).toBe('INVALID_REFERENCE_PRICE');
      expect(rZero.diagnostics.reference_price_status).toBe('NON_POSITIVE');

      const rNeg = builder.buildWithDiagnostics({ ...makeValidInput(undefined, 20), reference_price: -10 });
      expect(rNeg.signal.reference_price).toBe(-10);
      expect(rNeg.signal.status).toBe('REJECTED');
      expect(rNeg.signal.rejection_reason).toBe('INVALID_REFERENCE_PRICE');
      expect(rNeg.diagnostics.reference_price_status).toBe('NON_POSITIVE');

      const rNegZero = builder.buildWithDiagnostics({ ...makeValidInput(undefined, 21), reference_price: -0 });
      expect(Object.is(rNegZero.signal.reference_price, 0)).toBe(true);
      expect(rNegZero.signal.status).toBe('REJECTED');
      expect(rNegZero.signal.rejection_reason).toBe('INVALID_REFERENCE_PRICE');
      expect(rNegZero.diagnostics.reference_price_status).toBe('NON_POSITIVE');

      const rNaN = builder.buildWithDiagnostics({ ...makeValidInput(undefined, 22), reference_price: Number.NaN });
      expect(rNaN.signal.reference_price).toBeNull();
      expect(rNaN.signal.status).toBe('REJECTED');
      expect(rNaN.signal.rejection_reason).toBe('INVALID_REFERENCE_PRICE');
      expect(rNaN.diagnostics.reference_price_status).toBe('NON_FINITE_NAN');

      const rPosInf = builder.buildWithDiagnostics({ ...makeValidInput(undefined, 23), reference_price: Number.POSITIVE_INFINITY });
      expect(rPosInf.signal.reference_price).toBeNull();
      expect(rPosInf.signal.status).toBe('REJECTED');
      expect(rPosInf.signal.rejection_reason).toBe('INVALID_REFERENCE_PRICE');
      expect(rPosInf.diagnostics.reference_price_status).toBe('NON_FINITE_POS_INF');

      const rNegInf = builder.buildWithDiagnostics({ ...makeValidInput(undefined, 24), reference_price: Number.NEGATIVE_INFINITY });
      expect(rNegInf.signal.reference_price).toBeNull();
      expect(rNegInf.signal.status).toBe('REJECTED');
      expect(rNegInf.signal.rejection_reason).toBe('INVALID_REFERENCE_PRICE');
      expect(rNegInf.diagnostics.reference_price_status).toBe('NON_FINITE_NEG_INF');

      // 2. Runtime non-number / null guard throws INVALID_REFERENCE_PRICE_INPUT BEFORE constructing a signal
      for (const badRuntimeInput of [null, undefined, '100', {}]) {
        expect(() =>
          builder.build({
            ...makeValidInput(undefined, 25),
            reference_price: badRuntimeInput as unknown as number,
          }),
        ).toThrow(/INVALID_REFERENCE_PRICE_INPUT/);
      }

      // 3. §21 Builder Canonical-Serializability Guarantee: fail before emitting if any other field is non-serializable
      const badFieldInput = makeValidInput(undefined, 26);
      expect(() =>
        builder.build({
          ...badFieldInput,
          candidate: {
            ...badFieldInput.candidate,
            pattern_id: undefined as unknown as string,
          },
        }),
      ).toThrow(/CanonicalSerializer/);

      // 4. Full manifest coverage: eligible + finite-rejected + reference_price:null + model-output rejected
      const rejLogNaN = builder.build({
        ...makeValidInput(undefined, 27),
        logistic_prediction: makeLogisticPrediction(
          makeValidInput(undefined, 27).candidate,
          5,
          Number.NaN,
        ),
      });
      const rejOutOfRangePMeta = builder.build({
        ...makeValidInput(undefined, 28),
        logistic_prediction: makeLogisticPrediction(
          makeValidInput(undefined, 28).candidate,
          5,
          -0.05,
        ),
      });

      const fullManifestBatch: ResearchSignal[] = [
        rPos.signal,
        rZero.signal,
        rNeg.signal,
        rNegZero.signal,
        rNaN.signal,
        rPosInf.signal,
        rNegInf.signal,
        rejLogNaN,
        rejOutOfRangePMeta,
      ];
      const manifestHash = computeSignalManifestHash(fullManifestBatch);
      expect(manifestHash).toMatch(/^[0-9a-f]{64}$/);
      expect(computeSignalManifestHash([...fullManifestBatch].reverse())).toBe(
        manifestHash,
      );

      // 5. null is never equated to 0 in canonical manifest hashing
      const sameCandBase = makeValidInput(undefined, 29);
      const sigRefNull = builder.build({ ...sameCandBase, reference_price: Number.NaN });
      const sigRefZero = builder.build({ ...sameCandBase, reference_price: 0 });
      expect(computeSignalManifestHash([sigRefNull])).not.toBe(
        computeSignalManifestHash([sigRefZero]),
      );

      // 6. P6-R18 strict enforcement on manually crafted ResearchSignal objects
      for (const nonFinitePrice of [
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
      ]) {
        const manualNonFiniteRef: ResearchSignal = {
          ...rPos.signal,
          reference_price: nonFinitePrice,
        };
        expect(() => computeSignalManifestHash([manualNonFiniteRef])).toThrow(
          /NON_FINITE_SIGNAL_MANIFEST_ERROR/,
        );
      }

      // 7. P6-R18 non-exemption: reference_price: null does NOT exempt other non-finite fields
      const manualNullRefWithNaNPMeta: ResearchSignal = {
        ...rNaN.signal,
        p_meta: Number.NaN,
      };
      expect(() => computeSignalManifestHash([manualNullRefWithNaNPMeta])).toThrow(
        /CanonicalSerializer: non-finite number/,
      );

      const manualNullRefWithInfRet: ResearchSignal = {
        ...rNaN.signal,
        predicted_return: Number.POSITIVE_INFINITY,
      };
      expect(() => computeSignalManifestHash([manualNullRefWithInfRet])).toThrow(
        /CanonicalSerializer: non-finite number/,
      );
    });

    it('throws TIMESTAMP_OVERFLOW_ERROR on unsafe or negative timestamps', () => {
      const builder = new ResearchSignalBuilder();
      const base = makeValidInput();

      expect(() =>
        builder.build({
          ...base,
          candidate: { ...base.candidate, candidate_timestamp_us: -1 },
        }),
      ).toThrow(TimestampOverflowError);

      expect(() =>
        builder.build({
          ...base,
          feature_snapshot: {
            ...base.feature_snapshot,
            timestamp_us: Number.MAX_SAFE_INTEGER + 1,
          },
        }),
      ).toThrow(TimestampOverflowError);
    });
  });

  describe('deep immutability & defensive copying (P6-R54, P6-R58)', () => {
    it('isolates signal from post-build caller array mutation and freezes signal recursively', () => {
      const builder = new ResearchSignalBuilder();
      const base = makeValidInput();
      const callerEventIds = ['evt_1', 'evt_2'];
      const sig = builder.build({
        ...base,
        candidate: { ...base.candidate, source_event_ids: callerEventIds },
      });

      callerEventIds.push('evt_tampered');
      expect(sig.source_event_ids).toEqual(['evt_1', 'evt_2']);
      expect(Object.isFrozen(sig)).toBe(true);
      expect(Object.isFrozen(sig.source_event_ids)).toBe(true);

      expect(() => {
        (sig as { status: string }).status = 'REJECTED';
      }).toThrow(TypeError);
      expect(() => {
        (sig.source_event_ids as string[]).push('hack');
      }).toThrow(TypeError);
    });
  });

  describe('canonical manifest 3-key ordering, secondary candle_index & duplicate signal_id enforcement (P6-R43, R66, F-06)', () => {
    it('sorts canonically by timestamp ASC -> candle_index ASC -> UTF-16 signal_id ASC and hashes identically across permutations', () => {
      const builder = new ResearchSignalBuilder();
      const c10 = makeCandle({ index: 10 });
      const c11 = makeCandle({ index: 11, startTimeUs: c10.start_time + ONE_MINUTE_US });

      // Same timestamp & candle_index=10, different candidate_id casing: 'B' (66) < 'a' (97) in UTF-16
      const candUpperB = makeCandidate(10, c10, 'LONG', { candidate_id: 'B_cand' });
      const candLowerA = makeCandidate(10, c10, 'LONG', { candidate_id: 'a_cand' });
      // Same timestamp as c10, HIGHER candle_index=12, lexicographically SMALLER candidate_id ('0_high_idx')
      // Proves secondary sort key decision_candle_index ASC beats tertiary signal_id ASC!
      const candSameTsHigherIdx = makeCandidate(12, c10, 'LONG', {
        candidate_id: '0_high_idx',
        candidate_timestamp_us: c10.timestamps.event_time,
      });
      const candLater = makeCandidate(11, c11, 'SHORT', { candidate_id: '0_later' });

      const snap10 = makeFeatureSnapshot(10, c10);
      const snap12SameTs = makeFeatureSnapshot(12, c10, {
        candle_index: 12,
        timestamp_us: c10.timestamps.event_time,
      });
      const snap11 = makeFeatureSnapshot(11, c11);

      const sigUpperB = builder.build({
        candidate: candUpperB,
        horizon: 5,
        feature_snapshot: snap10,
        reference_price: Number(c10.close),
        logistic_prediction: makeLogisticPrediction(candUpperB, 5, 0.7),
        ridge_prediction: makeRidgePrediction(candUpperB, 5, 0.002),
        logistic_model_id: DEFAULT_LOGISTIC_MODEL_ID,
        ridge_model_id: DEFAULT_RIDGE_MODEL_ID,
      });

      const sigLowerA = builder.build({
        candidate: candLowerA,
        horizon: 5,
        feature_snapshot: snap10,
        reference_price: Number(c10.close),
        logistic_prediction: makeLogisticPrediction(candLowerA, 5, 0.7),
        ridge_prediction: makeRidgePrediction(candLowerA, 5, 0.002),
        logistic_model_id: DEFAULT_LOGISTIC_MODEL_ID,
        ridge_model_id: DEFAULT_RIDGE_MODEL_ID,
      });

      const sigSameTsHigherIdx = builder.build({
        candidate: candSameTsHigherIdx,
        horizon: 5,
        feature_snapshot: snap12SameTs,
        reference_price: Number(c10.close),
        logistic_prediction: makeLogisticPrediction(candSameTsHigherIdx, 5, 0.7),
        ridge_prediction: makeRidgePrediction(candSameTsHigherIdx, 5, 0.002),
        logistic_model_id: DEFAULT_LOGISTIC_MODEL_ID,
        ridge_model_id: DEFAULT_RIDGE_MODEL_ID,
      });

      const sigLater = builder.build({
        candidate: candLater,
        horizon: 5,
        feature_snapshot: snap11,
        reference_price: Number(c11.close),
        logistic_prediction: makeLogisticPrediction(candLater, 5, 0.7),
        ridge_prediction: makeRidgePrediction(candLater, 5, 0.002),
        logistic_model_id: DEFAULT_LOGISTIC_MODEL_ID,
        ridge_model_id: DEFAULT_RIDGE_MODEL_ID,
      });

      const perm1: ResearchSignal[] = [
        sigLater,
        sigSameTsHigherIdx,
        sigLowerA,
        sigUpperB,
      ];
      const perm2: ResearchSignal[] = [
        sigUpperB,
        sigLater,
        sigLowerA,
        sigSameTsHigherIdx,
      ];

      const sorted1 = sortSignalsCanonically(perm1);
      expect(perm1[0]).toBe(sigLater);

      // Exact 3-key order:
      // 1. ts=c10, idx=10, 'B_cand'
      // 2. ts=c10, idx=10, 'a_cand'
      // 3. ts=c10, idx=12, '0_high_idx' (secondary key candle_index=12 > 10 despite '0' < 'B')
      // 4. ts=c11, idx=11, '0_later' (primary key ts=c11 > c10)
      expect(sorted1.map((s) => s.candidate_id)).toEqual([
        'B_cand',
        'a_cand',
        '0_high_idx',
        '0_later',
      ]);

      const hash1 = computeSignalManifestHash(perm1);
      const hash2 = computeSignalManifestHash(perm2);
      expect(hash1).toMatch(/^[0-9a-f]{64}$/);
      expect(hash1).toBe(hash2);
    });

    it('rejects duplicate signal_id with conflicting payloads and exact duplicate signal_id deterministically (F-06)', () => {
      const builder = new ResearchSignalBuilder();
      const base = makeValidInput();

      const sigA = builder.build(base);
      const sigAConflict = builder.build({
        ...base,
        logistic_prediction: makeLogisticPrediction(base.candidate, 5, 0.99),
      });

      expect(sigA.signal_id).toBe(sigAConflict.signal_id);

      // Both permutations MUST throw DUPLICATE_CONFLICTING_SIGNAL_ID (never order-dependent hashes)
      expect(() => computeSignalManifestHash([sigA, sigAConflict])).toThrow(
        /DUPLICATE_CONFLICTING_SIGNAL_ID/,
      );
      expect(() => computeSignalManifestHash([sigAConflict, sigA])).toThrow(
        /DUPLICATE_CONFLICTING_SIGNAL_ID/,
      );

      // Exact duplicate signal_id throws DUPLICATE_SIGNAL_ID
      expect(() => computeSignalManifestHash([sigA, sigA])).toThrow(
        /DUPLICATE_SIGNAL_ID/,
      );
      expect(() => sortSignalsCanonically([sigA, sigA])).toThrow(
        /DUPLICATE_SIGNAL_ID/,
      );
    });
  });
});
