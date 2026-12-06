import type {
  ModelLineageMetadata,
  HypothesisDirection,
  TargetHorizon,
  LabelPricingMode,
  CostAccountingMode,
} from '../types.js';
import { sha256Canonical } from '../utils/CanonicalSerializer.js';

export const MODEL_ID_SCHEMA_VERSION = 'v2.0.0' as const;

export interface ComputeModelIdParams {
  model_id_schema_version?: string;
  model_type: 'LOGISTIC_META' | 'RIDGE_RETURN';
  model_version: string;
  dataset_identity: string;
  feature_set_version: string;
  horizon: TargetHorizon;
  direction: HypothesisDirection;
  hyperparameters: Record<string, number | string>;
  seed: number;
  training_sample_count: number;
  fold_index?: number;
  train_start_candle_index?: number;
  train_end_candle_index?: number;
  val_start_candle_index?: number;
  val_end_candle_index?: number;
  purge_candles?: number;
  label_mode?: LabelPricingMode;
  cost_mode?: CostAccountingMode;
}

/**
 * ModelLineage — Phase 5 / 5.1 System 2 Model & Dataset Lineage Tracker.
 *
 * CONTRACT (P11, D1, R5):
 *  - Deterministic SHA-256 model_id built via single CanonicalSerializer.
 *  - Includes model_id_schema_version, explicit dataset_identity, hyperparameters, seed,
 *    and fold metadata (fold_index, train/val windows, purge_candles, label_mode, cost_mode).
 *  - Operational created_at_us is strictly EXCLUDED from model_id hash.
 */
export class ModelLineage {
  static computeModelId(params: ComputeModelIdParams): string {
    const schemaVersion = params.model_id_schema_version ?? MODEL_ID_SCHEMA_VERSION;
    const payload: Record<string, unknown> = {
      model_id_schema_version: schemaVersion,
      model_type: params.model_type,
      model_version: params.model_version,
      dataset_identity: params.dataset_identity,
      feature_set_version: params.feature_set_version,
      direction: params.direction,
      horizon: params.horizon,
      hyperparameters: params.hyperparameters,
      seed: params.seed,
      training_sample_count: params.training_sample_count,
    };

    if (params.fold_index !== undefined) {
      payload['fold_index'] = params.fold_index;
      payload['train_start_candle_index'] = params.train_start_candle_index ?? null;
      payload['train_end_candle_index'] = params.train_end_candle_index ?? null;
      payload['val_start_candle_index'] = params.val_start_candle_index ?? null;
      payload['val_end_candle_index'] = params.val_end_candle_index ?? null;
      payload['purge_candles'] = params.purge_candles ?? null;
      payload['label_mode'] = params.label_mode ?? null;
      payload['cost_mode'] = params.cost_mode ?? null;
    }

    return sha256Canonical(payload);
  }

  static buildMetadata(params: ComputeModelIdParams, created_at_us = 0): ModelLineageMetadata {
    const schemaVersion = params.model_id_schema_version ?? MODEL_ID_SCHEMA_VERSION;
    const model_id = this.computeModelId({ ...params, model_id_schema_version: schemaVersion });
    return {
      model_id,
      model_id_schema_version: schemaVersion,
      ...params,
      created_at_us,
    };
  }
}
