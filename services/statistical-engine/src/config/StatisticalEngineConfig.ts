import type {
  StatisticalEngineConfigOptions,
  ResolvedResearchCostConfig,
  LabelPricingMode,
  CostAccountingMode,
  TargetHorizon,
  ModelLineageMetadata,
} from '../types.js';
import { sha256Canonical } from '../utils/CanonicalSerializer.js';
import { ModelLineage } from '../lineage/ModelLineage.js';

export const DEFAULT_FEE_BPS = 5.0 as const;
export const DEFAULT_FIXED_SLIPPAGE_BPS = 1.0 as const;
export const DEFAULT_LATENCY_SLIPPAGE_BPS = 0.0 as const;
export const DEFAULT_COST_MODE: CostAccountingMode = 'ROUND_TRIP';
export const DEFAULT_LABEL_MODE: LabelPricingMode = 'EXECUTABLE_OPEN';
export const DEFAULT_INTERVAL_US = 60_000_000 as const;
export const DEFAULT_SUPPORTED_HORIZONS: readonly TargetHorizon[] = [1, 5, 15, 60] as const;

export const DEFAULT_COST_CONFIG: Readonly<ResolvedResearchCostConfig> = {
  fee_bps: DEFAULT_FEE_BPS,
  slippage_model: 'FIXED_BPS',
  cost_mode: DEFAULT_COST_MODE,
  fixed_slippage_bps: DEFAULT_FIXED_SLIPPAGE_BPS,
  latency_slippage_bps: DEFAULT_LATENCY_SLIPPAGE_BPS,
  spread_bps: 2.0,
  volatility_multiplier: 0.1,
};

export class StatisticalEngineConfig {
  readonly engine_version: string;
  readonly cost: Readonly<ResolvedResearchCostConfig>;
  readonly label_mode: LabelPricingMode;
  readonly interval_us: number;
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

    // R5: Resolve all optional cost/label fields to concrete values before hashing
    const resolvedCost: ResolvedResearchCostConfig = {
      fee_bps: options?.cost?.fee_bps ?? DEFAULT_COST_CONFIG.fee_bps,
      slippage_model: options?.cost?.slippage_model ?? DEFAULT_COST_CONFIG.slippage_model,
      cost_mode: options?.cost?.cost_mode ?? DEFAULT_COST_CONFIG.cost_mode,
      fixed_slippage_bps:
        options?.cost?.fixed_slippage_bps ?? DEFAULT_COST_CONFIG.fixed_slippage_bps,
      latency_slippage_bps:
        options?.cost?.latency_slippage_bps ?? DEFAULT_COST_CONFIG.latency_slippage_bps,
      spread_bps: options?.cost?.spread_bps ?? DEFAULT_COST_CONFIG.spread_bps,
      volatility_multiplier:
        options?.cost?.volatility_multiplier ?? DEFAULT_COST_CONFIG.volatility_multiplier,
    };

    this.cost = Object.freeze(resolvedCost);
    this.label_mode = options?.label_mode ?? DEFAULT_LABEL_MODE;
    this.interval_us = options?.interval_us ?? DEFAULT_INTERVAL_US;

    if (!Number.isSafeInteger(this.interval_us) || this.interval_us <= 0) {
      throw new Error(
        `StatisticalEngineConfig: invalid interval_us (${String(this.interval_us)})`,
      );
    }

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
        label_mode: this.label_mode,
        interval_us: this.interval_us,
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
   * Delegates to ModelLineage.computeModelId (single source of truth).
   */
  computeModelId(meta: Omit<ModelLineageMetadata, 'model_id' | 'created_at_us'>): string {
    return ModelLineage.computeModelId(meta);
  }
}
