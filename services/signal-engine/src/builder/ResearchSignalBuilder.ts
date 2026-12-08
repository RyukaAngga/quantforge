/**
 * QuantForge Phase 6a — Deterministic ResearchSignalBuilder.
 *
 * Contract references:
 *  - P6-R19, P6-R25 : Deterministic model-encoded signal_id with nullable model IDs
 *  - P6-R20         : Immutable reference_price = P_close[decision_candle_index]
 *  - P6-R23, P6-R65 : Source-verified directional Ridge semantics (y_hat >= min_predicted_return
 *                     for both LONG_HYPOTHESIS and SHORT_HYPOTHESIS; zero sign flip)
 *  - P6-R37         : Deterministic freshness (delta_t_stale = t_decision - t_snapshot >= 0)
 *  - P6-R48, P6-R57 : Feature snapshot identity & candle alignment metadata
 *  - P6-R51, P6-R59 : Safe integer timestamp validation
 *  - P6-R54, P6-R58 : Deep immutability (defensive copying + recursive Object.freeze)
 *  - P6-R60         : Explicit numerical validation for p_meta, predicted_return, reference_price
 *  - P6-R63         : Optional authoritative FeatureSnapshotResolver validation
 *  - F-01..F-04, F-07: Unconditional candle-index validation, runtime horizon allowlist {1,5,15,60},
 *                      prediction-to-candidate lineage checks, buildWithDiagnostics() companion
 *                      for non-finite/missing model-output attribution, and -0 normalization.
 */

import type {
  FoldModelValidityVerifier,
  FoldValidityResult,
  HypothesisDirection,
  TargetHorizon,
} from '@quantforge/statistical-engine';
import type {
  DiagnosticModelSource,
  FeatureSnapshotResolver,
  ModelOutputDiagnosticStatus,
  ReferencePriceDiagnosticStatus,
  ResearchSignal,
  SignalBuildDiagnostics,
  SignalBuildInput,
  SignalBuildWithDiagnosticsResult,
  SignalDirection,
  SignalEngineConfig,
  SignalEngineConfigOptions,
  SignalIdentityPayload,
  SignalRejectionReason,
  SignalStatus,
} from '../types.js';
import { createSignalEngineConfig } from '../config/SignalEngineConfig.js';
import {
  assertSafeCandleIndex,
  assertSafeTimestamp,
  canonicalSerialize,
  deepFreeze,
  sha256Hex,
} from '../utils/CanonicalSerializer.js';

const ALLOWED_HORIZONS: ReadonlySet<number> = new Set<number>([1, 5, 15, 60]);

function assertAllowedHorizon(horizon: TargetHorizon): TargetHorizon {
  if (typeof horizon !== 'number' || !ALLOWED_HORIZONS.has(horizon)) {
    throw new Error(
      `INVALID_HORIZON: horizon must be one of {1, 5, 15, 60} (received: ${String(horizon)})`,
    );
  }
  return horizon;
}

function mapDirection(direction: HypothesisDirection): SignalDirection {
  if (direction === 'LONG') {
    return 'LONG_HYPOTHESIS';
  }
  if (direction === 'SHORT') {
    return 'SHORT_HYPOTHESIS';
  }
  throw new Error(
    `ResearchSignalBuilder: unsupported candidate direction (${String(direction)})`,
  );
}

function normalizeNullableFinite(value: number | null): number | null {
  if (value === null || typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  return Object.is(value, -0) ? 0 : value;
}

function assertReferencePriceInputIsNumber(value: unknown): number {
  if (typeof value !== 'number') {
    throw new Error(
      `INVALID_REFERENCE_PRICE_INPUT: SignalBuildInput.reference_price must be a number (received: ${value === null ? 'null' : typeof value})`,
    );
  }
  return value;
}

function classifyReferencePrice(value: number): ReferencePriceDiagnosticStatus {
  if (Number.isNaN(value)) {
    return 'NON_FINITE_NAN';
  }
  if (value === Number.POSITIVE_INFINITY) {
    return 'NON_FINITE_POS_INF';
  }
  if (value === Number.NEGATIVE_INFINITY) {
    return 'NON_FINITE_NEG_INF';
  }
  if (value <= 0) {
    return 'NON_POSITIVE';
  }
  return 'VALID';
}

function classifyPMeta(value: number | null): ModelOutputDiagnosticStatus {
  if (value === null) {
    return 'MISSING';
  }
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return 'NON_FINITE_NAN';
  }
  if (value === Number.POSITIVE_INFINITY) {
    return 'NON_FINITE_POS_INF';
  }
  if (value === Number.NEGATIVE_INFINITY) {
    return 'NON_FINITE_NEG_INF';
  }
  if (value < 0.0 || value > 1.0) {
    return 'OUT_OF_RANGE';
  }
  return 'VALID';
}

function classifyPredictedReturn(
  value: number | null,
): ModelOutputDiagnosticStatus {
  if (value === null) {
    return 'MISSING';
  }
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return 'NON_FINITE_NAN';
  }
  if (value === Number.POSITIVE_INFINITY) {
    return 'NON_FINITE_POS_INF';
  }
  if (value === Number.NEGATIVE_INFINITY) {
    return 'NON_FINITE_NEG_INF';
  }
  return 'VALID';
}

export class ResearchSignalBuilder {
  public readonly config: Readonly<SignalEngineConfig>;
  private readonly resolver: FeatureSnapshotResolver | null;
  private readonly foldValidityVerifier: FoldModelValidityVerifier | null;

  constructor(
    options?: SignalEngineConfigOptions | SignalEngineConfig,
    resolver?: FeatureSnapshotResolver,
    foldValidityVerifier?: FoldModelValidityVerifier,
  ) {
    this.config = createSignalEngineConfig(
      options
        ? {
            p_meta_threshold: options.p_meta_threshold,
            min_predicted_return: options.min_predicted_return,
            max_stale_tolerance_us: options.max_stale_tolerance_us,
            engine_version: options.engine_version,
          }
        : undefined,
    );
    this.resolver = resolver ?? null;
    this.foldValidityVerifier = foldValidityVerifier ?? null;
  }

  /**
   * Builds a single deeply immutable ResearchSignal together with a deeply immutable
   * diagnostics companion artifact attributing invalid or missing model outputs (F-04).
   */
  public buildWithDiagnostics(
    input: SignalBuildInput,
  ): Readonly<SignalBuildWithDiagnosticsResult> {
    const { candidate, feature_snapshot } = input;

    // F-03: Runtime horizon allowlist enforcement {1, 5, 15, 60}
    const horizon = assertAllowedHorizon(input.horizon);

    // P6-R69: Runtime input guard — SignalBuildInput.reference_price MUST be typeof 'number'
    // (null, undefined, and non-numbers throw INVALID_REFERENCE_PRICE_INPUT before signal construction)
    const rawReferencePrice = assertReferencePriceInputIsNumber(
      input.reference_price,
    );

    // P6-R51, P6-R59, F-07: Safe timestamp validation + -0 normalization
    const decisionTimestampUs = assertSafeTimestamp(
      candidate.candidate_timestamp_us,
      'decision_timestamp_us',
    );
    const snapshotTimestampUs = assertSafeTimestamp(
      feature_snapshot.timestamp_us,
      'feature_snapshot_timestamp_us',
    );

    // F-02, F-07: Unconditional non-negative safe-integer candle index validation
    const decisionCandleIndex = assertSafeCandleIndex(
      candidate.candidate_candle_index,
      'candidate.candidate_candle_index',
    );
    const snapshotCandleIndex = assertSafeCandleIndex(
      feature_snapshot.candle_index,
      'feature_snapshot.candle_index',
    );

    const direction = mapDirection(candidate.direction);

    // P6-R19, P6-R25: Deterministic signal_id encoding nullable model IDs
    const identityPayload: SignalIdentityPayload = {
      candidate_id: candidate.candidate_id,
      horizon,
      direction,
      logistic_model_id: input.logistic_model_id,
      ridge_model_id: input.ridge_model_id,
      signal_config_hash: this.config.signal_config_hash,
    };
    const identityHash12 = sha256Hex(canonicalSerialize(identityPayload)).slice(
      0,
      12,
    );
    const signalId = `sig_${candidate.candidate_id}_H${horizon}_${direction.slice(0, 1)}_${identityHash12}`;

    const rawPMeta =
      input.logistic_prediction === null ? null : input.logistic_prediction.p_meta;
    const rawPredictedReturn =
      input.ridge_prediction === null
        ? null
        : input.ridge_prediction.predicted_return;

    const referencePriceStatus = classifyReferencePrice(rawReferencePrice);
    const logisticOutputStatus = classifyPMeta(rawPMeta);
    const ridgeOutputStatus = classifyPredictedReturn(rawPredictedReturn);

    const isPMetaInvalid =
      logisticOutputStatus !== 'VALID' && logisticOutputStatus !== 'MISSING';
    const isPredictedReturnInvalid =
      ridgeOutputStatus !== 'VALID' && ridgeOutputStatus !== 'MISSING';

    const storedReferencePrice = normalizeNullableFinite(rawReferencePrice);
    const storedPMeta = normalizeNullableFinite(rawPMeta);
    const storedPredictedReturn = normalizeNullableFinite(rawPredictedReturn);

    const foldValidity: FoldValidityResult | undefined =
      this.foldValidityVerifier !== null
        ? this.foldValidityVerifier.verify({
            direction: candidate.direction,
            horizon,
            decision_candle_index: decisionCandleIndex,
            decision_timestamp_us: decisionTimestampUs,
            logistic_model_id: input.logistic_model_id,
            ridge_model_id: input.ridge_model_id,
          })
        : undefined;

    const rejectionReason = this.evaluateRejectionReason({
      input,
      horizon,
      decisionTimestampUs,
      snapshotTimestampUs,
      decisionCandleIndex,
      snapshotCandleIndex,
      referencePriceStatus,
      isPMetaInvalid,
      isPredictedReturnInvalid,
      storedPMeta,
      storedPredictedReturn,
      foldValidity,
    });

    const status: SignalStatus =
      rejectionReason === null ? 'ELIGIBLE' : 'REJECTED';

    const responsibleModels: DiagnosticModelSource[] = [];
    if (rejectionReason === 'INVALID_MODEL_OUTPUT') {
      if (isPMetaInvalid) responsibleModels.push('LOGISTIC');
      if (isPredictedReturnInvalid) responsibleModels.push('RIDGE');
    } else if (rejectionReason === 'MISSING_PREDICTION') {
      if (logisticOutputStatus === 'MISSING') responsibleModels.push('LOGISTIC');
      if (ridgeOutputStatus === 'MISSING') responsibleModels.push('RIDGE');
    }

    // P6-R54, P6-R58, P6-R69: Finite reference_price preserved verbatim (-0 -> 0),
    // non-finite numeric stored as null; defensive copy of array + P6-R18 serializability check + recursive freeze.
    const signal: ResearchSignal = {
      signal_id: signalId,
      candidate_id: candidate.candidate_id,
      match_id: candidate.match_id,
      pattern_id: candidate.pattern_id,
      instrument: candidate.instrument,
      interval: candidate.interval,
      direction,
      horizon,
      decision_timestamp_us: decisionTimestampUs,
      decision_candle_index: decisionCandleIndex,
      feature_snapshot_id: feature_snapshot.feature_snapshot_id,
      feature_set_version: feature_snapshot.feature_set_version,
      feature_snapshot_candle_index: snapshotCandleIndex,
      feature_snapshot_timestamp_us: snapshotTimestampUs,
      reference_price: storedReferencePrice,
      p_meta: storedPMeta,
      predicted_return: storedPredictedReturn,
      logistic_model_id: input.logistic_model_id,
      ridge_model_id: input.ridge_model_id,
      status,
      rejection_reason: rejectionReason,
      signal_config_hash: this.config.signal_config_hash,
      engine_version: this.config.engine_version,
      source_event_ids: [...candidate.source_event_ids],
    };

    // §21 / P6-R69 Builder Canonical-Serializability Guarantee:
    // Every emitted ResearchSignal MUST be canonically serializable under P6-R18.
    // Fail before emission if any field violates canonical serialization constraints.
    canonicalSerialize(signal);

    const diagnostics: SignalBuildDiagnostics =
      foldValidity !== undefined
        ? {
            reference_price_status: referencePriceStatus,
            logistic_output_status: logisticOutputStatus,
            ridge_output_status: ridgeOutputStatus,
            responsible_models: responsibleModels,
            fold_validity: { ...foldValidity },
          }
        : {
            reference_price_status: referencePriceStatus,
            logistic_output_status: logisticOutputStatus,
            ridge_output_status: ridgeOutputStatus,
            responsible_models: responsibleModels,
          };

    return deepFreeze({
      signal,
      diagnostics,
    });
  }

  /**
   * Builds a single deeply immutable ResearchSignal from System 1 + System 2 evidence.
   */
  public build(input: SignalBuildInput): Readonly<ResearchSignal> {
    return this.buildWithDiagnostics(input).signal;
  }

  /**
   * Builds a batch of ResearchSignals preserving 1:1 input cardinality.
   */
  public buildBatch(
    inputs: readonly SignalBuildInput[],
  ): readonly Readonly<ResearchSignal>[] {
    return inputs.map((item) => this.build(item));
  }

  private evaluateRejectionReason(params: {
    input: SignalBuildInput;
    horizon: TargetHorizon;
    decisionTimestampUs: number;
    snapshotTimestampUs: number;
    decisionCandleIndex: number;
    snapshotCandleIndex: number;
    referencePriceStatus: ReferencePriceDiagnosticStatus;
    isPMetaInvalid: boolean;
    isPredictedReturnInvalid: boolean;
    storedPMeta: number | null;
    storedPredictedReturn: number | null;
    foldValidity: FoldValidityResult | undefined;
  }): SignalRejectionReason | null {
    const {
      input,
      horizon,
      decisionTimestampUs,
      snapshotTimestampUs,
      decisionCandleIndex,
      snapshotCandleIndex,
      referencePriceStatus,
      isPMetaInvalid,
      isPredictedReturnInvalid,
      storedPMeta,
      storedPredictedReturn,
      foldValidity,
    } = params;
    const { candidate, feature_snapshot } = input;

    // 1. Reference price validation (P6-R20, P6-R60)
    if (referencePriceStatus !== 'VALID') {
      return 'INVALID_REFERENCE_PRICE';
    }

    // 2. Authoritative FeatureSnapshotResolver check if injected (P6-R63)
    if (this.resolver !== null) {
      const resolved = this.resolver.resolve(
        feature_snapshot.feature_snapshot_id,
      );
      if (resolved === null) {
        return 'INVALID_FEATURE_SNAPSHOT_REFERENCE';
      }
      if (resolved.dataset_identity !== feature_snapshot.dataset_identity) {
        return 'INVALID_DATASET_LINEAGE';
      }
      if (
        resolved.candle_index !== decisionCandleIndex ||
        resolved.candle_index !== snapshotCandleIndex
      ) {
        return 'FEATURE_CANDLE_MISALIGNMENT';
      }
      if (
        resolved.instrument !== candidate.instrument ||
        resolved.interval !== candidate.interval ||
        resolved.timestamp_us !== snapshotTimestampUs ||
        resolved.feature_set_version !== feature_snapshot.feature_set_version
      ) {
        return 'INVALID_DATA_LINEAGE';
      }
    }

    // 3. Causality check (P6-R37): snapshot timestamp must not be in the future
    if (snapshotTimestampUs > decisionTimestampUs) {
      return 'INVALID_DATA_LINEAGE';
    }

    // 4. Candle alignment check (P6-R48)
    if (snapshotCandleIndex !== decisionCandleIndex) {
      return 'FEATURE_CANDLE_MISALIGNMENT';
    }

    // 5. Stream alignment check (P6-R63)
    if (
      feature_snapshot.instrument !== candidate.instrument ||
      feature_snapshot.interval !== candidate.interval
    ) {
      return 'INVALID_DATA_LINEAGE';
    }

    // 6. Freshness check (P6-R37)
    const staleUs = decisionTimestampUs - snapshotTimestampUs;
    if (staleUs > this.config.max_stale_tolerance_us) {
      return 'FEATURE_SNAPSHOT_STALE';
    }

    // 7. Prediction-to-candidate lineage consistency (F-03 + Phase 5.1 OOS prediction model_id/fold parity)
    if (input.logistic_prediction !== null) {
      if (
        input.logistic_prediction.candidate_id !== candidate.candidate_id ||
        input.logistic_prediction.direction !== candidate.direction ||
        input.logistic_prediction.horizon !== horizon ||
        (input.logistic_prediction.model_id !== undefined &&
          input.logistic_prediction.model_id !== input.logistic_model_id)
      ) {
        return 'INVALID_DATA_LINEAGE';
      }
    }
    if (input.ridge_prediction !== null) {
      if (
        input.ridge_prediction.candidate_id !== candidate.candidate_id ||
        input.ridge_prediction.direction !== candidate.direction ||
        input.ridge_prediction.horizon !== horizon ||
        (input.ridge_prediction.model_id !== undefined &&
          input.ridge_prediction.model_id !== input.ridge_model_id)
      ) {
        return 'INVALID_DATA_LINEAGE';
      }
    }
    if (
      input.logistic_prediction !== null &&
      input.ridge_prediction !== null &&
      input.logistic_prediction.fold_index !== undefined &&
      input.ridge_prediction.fold_index !== undefined &&
      input.logistic_prediction.fold_index !== input.ridge_prediction.fold_index
    ) {
      return 'INVALID_DATA_LINEAGE';
    }

    // 8. Explicit numerical validation of model outputs (P6-R60)
    if (isPMetaInvalid || isPredictedReturnInvalid) {
      return 'INVALID_MODEL_OUTPUT';
    }

    // 9. Missing predictions guard
    if (storedPMeta === null || storedPredictedReturn === null) {
      return 'MISSING_PREDICTION';
    }

    // 9b. Phase 5.1 / 5.2b OOS FoldModelValidityVerifier guard (rejects in-sample, wrong-fold, or out-of-window models)
    if (foldValidity !== undefined) {
      if (!foldValidity.valid) {
        return 'INVALID_MODEL_FOLD_VALIDITY';
      }
      if (
        foldValidity.fold_index !== null &&
        ((input.logistic_prediction?.fold_index !== undefined &&
          input.logistic_prediction.fold_index !== foldValidity.fold_index) ||
          (input.ridge_prediction?.fold_index !== undefined &&
            input.ridge_prediction.fold_index !== foldValidity.fold_index))
      ) {
        return 'INVALID_MODEL_FOLD_VALIDITY';
      }
    }

    // 10. Threshold evaluation (P6-R23, P6-R65 — directional Ridge, zero sign flip)
    if (storedPMeta < this.config.p_meta_threshold) {
      return 'P_META_BELOW_THRESHOLD';
    }
    if (storedPredictedReturn < this.config.min_predicted_return) {
      return 'PREDICTED_RETURN_BELOW_MIN';
    }

    return null;
  }
}
