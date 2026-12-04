import { createHash } from 'node:crypto';
import type {
  StatisticalEngineConfigOptions,
  ResearchCostConfig,
  TargetHorizon,
  ModelLineageMetadata,
} from '../types.js';

export const DEFAULT_FEE_BPS = 5.0 as const;
export const DEFAULT_FIXED_SLIPPAGE_BPS = 1.0 as const;
export const DEFAULT_SUPPORTED_HORIZONS: readonly TargetHorizon[] = [1, 5, 15, 60] as const;

export const DEFAULT_COST_CONFIG: Readonly<ResearchCostConfig> = {
  fee_bps: DEFAULT_FEE_BPS,
  slippage_model: 'FIXED_BPS',
  fixed_slippage_bps: DEFAULT_FIXED_SLIPPAGE_BPS,
  spread_bps: 2.0,
  volatility_multiplier: 0.1,
};

function sha256Canonical(obj: Record<string, unknown>): string {
  const keys = Object.keys(obj).sort();
  const ordered: Record<string, unknown> = {};
  for (const k of keys) {
    ordered[k] = obj[k];
  }
  return createHash('sha256').update(JSON.stringify(ordered)).digest('hex');
}

export class StatisticalEngineConfig {
  readonly engine_version: string;
  readonly cost: ResearchCostConfig;
  readonly supported_horizons: readonly TargetHorizon[];
  readonly logistic_learning_rate: number;
  readonly logistic_max_iterations: number;
  readonly logistic_tolerance: number;
  readonly logistic_lambda: number;
  readonly ridge_lambda: number;
  readonly solver_seed: number;

  private _configHash?: string;

  constructor(options?: StatisticalEngineConfigOptions) {
    this.engine_version = options?.engine_version ?? 'v1.0.0';
    this.cost = {
      ...DEFAULT_COST_CONFIG,
      ...options?.cost,
    };
    this.supported_horizons = options?.supported_horizons ?? [...DEFAULT_SUPPORTED_HORIZONS];
    this.logistic_learning_rate = options?.logistic_learning_rate ?? 0.1;
    this.logistic_max_iterations = options?.logistic_max_iterations ?? 1000;
    this.logistic_tolerance = options?.logistic_tolerance ?? 1e-6;
    this.logistic_lambda = options?.logistic_lambda ?? 1.0;
    this.ridge_lambda = options?.ridge_lambda ?? 1.0;
    this.solver_seed = options?.solver_seed ?? 42;
  }

  get configHash(): string {
    if (!this._configHash) {
      this._configHash = sha256Canonical({
        engine_version: this.engine_version,
        cost: this.cost,
        supported_horizons: this.supported_horizons,
        logistic_learning_rate: this.logistic_learning_rate,
        logistic_max_iterations: this.logistic_max_iterations,
        logistic_tolerance: this.logistic_tolerance,
        logistic_lambda: this.logistic_lambda,
        ridge_lambda: this.ridge_lambda,
        solver_seed: this.solver_seed,
      });
    }
    return this._configHash;
  }

  /**
   * Computes a deterministic model_id hash from model metadata.
   * Operational creation timestamp (created_at_us) is strictly excluded.
   */
  computeModelId(meta: Omit<ModelLineageMetadata, 'model_id' | 'created_at_us'>): string {
    const payload = [
      meta.model_type,
      meta.model_version,
      meta.dataset_identity,
      meta.feature_set_version,
      meta.direction,
      meta.horizon.toString(),
      JSON.stringify(meta.hyperparameters, Object.keys(meta.hyperparameters).sort()),
      meta.seed.toString(),
      meta.training_sample_count.toString(),
    ].join('||');

    return createHash('sha256').update(payload).digest('hex');
  }
}
