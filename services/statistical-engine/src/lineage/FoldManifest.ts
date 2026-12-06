import type {
  FoldManifest,
  FoldManifestEntry,
  FoldModelValidityCheckInput,
  FoldModelValidityVerifier,
  FoldValidityResult,
  HypothesisDirection,
  TargetHorizon,
  LabelPricingMode,
  CostAccountingMode,
  ResolvedExpandingWalkForwardConfig,
} from '../types.js';
import { sha256Canonical } from '../utils/CanonicalSerializer.js';
import { FOLD_SCHEMA_VERSION } from '../validation/ExpandingWalkForward.js';
import { MODEL_ID_SCHEMA_VERSION } from './ModelLineage.js';

export interface BuildFoldManifestParams {
  readonly dataset_identity: string;
  readonly feature_set_version: string;
  readonly engine_config_hash: string;
  readonly label_mode: LabelPricingMode;
  readonly cost_mode: CostAccountingMode;
  readonly direction: HypothesisDirection;
  readonly horizon: TargetHorizon;
  readonly walk_forward_config: ResolvedExpandingWalkForwardConfig;
  readonly total_candles: number;
  readonly folds: readonly FoldManifestEntry[];
}

/**
 * Builds a canonical, deterministically ordered and hashed FoldManifest per (direction, horizon).
 */
export function buildFoldManifest(params: BuildFoldManifestParams): Readonly<FoldManifest> {
  const sortedFolds = [...params.folds].sort((a, b) => a.fold_index - b.fold_index);
  const resolvedWfConfig: ResolvedExpandingWalkForwardConfig = {
    max_horizon: params.walk_forward_config.max_horizon,
    min_train_candles: params.walk_forward_config.min_train_candles,
    val_window_candles: params.walk_forward_config.val_window_candles,
    min_train_samples: params.walk_forward_config.min_train_samples,
    label_mode: params.walk_forward_config.label_mode,
  };

  const manifestWithoutHash = {
    fold_schema_version: FOLD_SCHEMA_VERSION,
    model_id_schema_version: MODEL_ID_SCHEMA_VERSION,
    dataset_identity: params.dataset_identity,
    feature_set_version: params.feature_set_version,
    engine_config_hash: params.engine_config_hash,
    label_mode: params.label_mode,
    cost_mode: params.cost_mode,
    direction: params.direction,
    horizon: params.horizon,
    walk_forward_config: resolvedWfConfig,
    total_candles: params.total_candles,
    folds: sortedFolds,
  };

  const fold_manifest_hash = sha256Canonical(manifestWithoutHash);

  return Object.freeze({
    ...manifestWithoutHash,
    walk_forward_config: Object.freeze(resolvedWfConfig),
    folds: Object.freeze(sortedFolds.map((f) => Object.freeze({ ...f, window: Object.freeze({ ...f.window }) }))),
    fold_manifest_hash,
  });
}

/**
 * Creates a read-only FoldModelValidityVerifier for downstream Phase 6 signal/admission checks.
 */
export function createFoldModelValidityVerifier(
  manifest: FoldManifest,
): FoldModelValidityVerifier {
  return {
    verify(input: FoldModelValidityCheckInput): FoldValidityResult {
      if (input.direction !== manifest.direction) {
        return { valid: false, fold_index: null, reason: 'FOLD_MANIFEST_DIRECTION_MISMATCH' };
      }
      if (input.horizon !== manifest.horizon) {
        return { valid: false, fold_index: null, reason: 'FOLD_MANIFEST_HORIZON_MISMATCH' };
      }

      const covering = manifest.folds.filter(
        (f) =>
          input.decision_candle_index >= f.window.val_start_candle_index &&
          input.decision_candle_index <= f.window.val_end_candle_index,
      );

      if (covering.length === 0) {
        return { valid: false, fold_index: null, reason: 'NO_COVERING_FOLD' };
      }
      if (covering.length > 1) {
        return { valid: false, fold_index: null, reason: 'AMBIGUOUS_OVERLAPPING_FOLD' };
      }

      const entry = covering[0];
      if (entry.status !== 'EVALUATED') {
        return { valid: false, fold_index: entry.fold_index, reason: 'FOLD_NOT_EVALUATED' };
      }

      if (
        input.decision_timestamp_us < entry.window.val_start_timestamp_us ||
        input.decision_timestamp_us > entry.window.val_end_timestamp_us
      ) {
        return {
          valid: false,
          fold_index: entry.fold_index,
          reason: 'DECISION_TIMESTAMP_OUT_OF_FOLD_WINDOW',
        };
      }

      if (
        input.logistic_model_id === null ||
        input.ridge_model_id === null ||
        input.logistic_model_id !== entry.logistic_model_id ||
        input.ridge_model_id !== entry.ridge_model_id
      ) {
        return {
          valid: false,
          fold_index: entry.fold_index,
          reason: 'MODEL_ID_MISMATCH_FOR_FOLD',
        };
      }

      return { valid: true, fold_index: entry.fold_index, reason: null };
    },
  };
}
