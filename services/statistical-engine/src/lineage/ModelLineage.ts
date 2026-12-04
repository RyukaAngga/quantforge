import { createHash } from 'node:crypto';
import type { ModelLineageMetadata, HypothesisDirection, TargetHorizon } from '../types.js';

/**
 * ModelLineage — Phase 5 System 2 Model & Dataset Lineage Tracker.
 *
 * CONTRACT:
 *  - P11: Deterministic model identity includes seed explicitly.
 *  - Operational created_at_us timestamp is stored in metadata but strictly EXCLUDED from hash.
 *  - Identical model parameters, dataset identity, and config produce 100% byte-identical model_id.
 */
export class ModelLineage {
  /**
   * Computes a canonical SHA-256 model_id string.
   */
  static computeModelId(params: {
    model_type: 'LOGISTIC_META' | 'RIDGE_RETURN';
    model_version: string;
    dataset_identity: string;
    feature_set_version: string;
    horizon: TargetHorizon;
    direction: HypothesisDirection;
    hyperparameters: Record<string, number | string>;
    seed: number;
    training_sample_count: number;
  }): string {
    const hyperJson = JSON.stringify(
      params.hyperparameters,
      Object.keys(params.hyperparameters).sort(),
    );

    const payload = [
      params.model_type,
      params.model_version,
      params.dataset_identity,
      params.feature_set_version,
      params.direction,
      params.horizon.toString(),
      hyperJson,
      params.seed.toString(),
      params.training_sample_count.toString(),
    ].join('||');

    return createHash('sha256').update(payload).digest('hex');
  }

  /**
   * Builds a complete ModelLineageMetadata DTO.
   */
  static buildMetadata(
    params: {
      model_type: 'LOGISTIC_META' | 'RIDGE_RETURN';
      model_version: string;
      dataset_identity: string;
      feature_set_version: string;
      horizon: TargetHorizon;
      direction: HypothesisDirection;
      hyperparameters: Record<string, number | string>;
      seed: number;
      training_sample_count: number;
    },
    created_at_us: number,
  ): ModelLineageMetadata {
    const model_id = this.computeModelId(params);
    return {
      model_id,
      ...params,
      created_at_us,
    };
  }
}
