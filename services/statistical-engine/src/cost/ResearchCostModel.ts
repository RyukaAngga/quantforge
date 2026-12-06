import type {
  ResearchCostConfig,
  ResolvedResearchCostConfig,
  HypothesisDirection,
  ExecutableNetReturnResult,
} from '../types.js';
import { DEFAULT_COST_CONFIG } from '../config/StatisticalEngineConfig.js';

/**
 * Resolves a partial ResearchCostConfig into concrete defaults (R5).
 */
export function resolveResearchCostConfig(
  config?: Partial<ResearchCostConfig>,
): ResolvedResearchCostConfig {
  return {
    fee_bps: config?.fee_bps ?? DEFAULT_COST_CONFIG.fee_bps,
    slippage_model: config?.slippage_model ?? DEFAULT_COST_CONFIG.slippage_model,
    cost_mode: config?.cost_mode ?? DEFAULT_COST_CONFIG.cost_mode,
    fixed_slippage_bps: config?.fixed_slippage_bps ?? DEFAULT_COST_CONFIG.fixed_slippage_bps,
    latency_slippage_bps:
      config?.latency_slippage_bps ?? DEFAULT_COST_CONFIG.latency_slippage_bps,
    spread_bps: config?.spread_bps ?? DEFAULT_COST_CONFIG.spread_bps,
    volatility_multiplier:
      config?.volatility_multiplier ?? DEFAULT_COST_CONFIG.volatility_multiplier,
  };
}

/**
 * R2 / E4: Single shared executable round-trip net return function (D2, D3, R2, E4).
 *
 * CONTRACT:
 *  - `gross_return` is the simple gross return computed on FILL prices (`entry_fill_price`,
 *    `exit_fill_price`) and serves as the basis for `net_return_exact` and binary meta-label M_t.
 *  - `log_gross_return` is the directional log return computed on BASE prices (`baseEntry`,
 *    `baseExit`, prior to slippage) and serves as the continuous regression target for Ridge.
 *  - Fees are charged on fill prices (unit notional V_target = 1):
 *      LONG:  P_in = baseEntry * (1 + s), P_out = baseExit * (1 - s), gross = (P_out - P_in) / P_in
 *      SHORT: P_in = baseEntry * (1 - s), P_out = baseExit * (1 + s), gross = (P_in - P_out) / P_in
 *      entry_fee_rate = c_fee
 *      exit_fee_rate  = (P_out / P_in) * c_fee
 *      net_return_exact = gross - entry_fee_rate - exit_fee_rate
 *  - Strict input/output validation (E4): throws on invalid direction, non-finite or negative sigma_i,
 *    or any non-finite intermediate/output value (ZERO silent fallback to 0 or null).
 *
 * Designed to be imported directly by Phase 6 paper execution when consolidated.
 */
export function computeExecutableNetReturn(
  direction: HypothesisDirection,
  baseEntry: number,
  baseExit: number,
  costConfig?: Partial<ResearchCostConfig>,
  sigma_i?: number,
): ExecutableNetReturnResult {
  if (direction !== 'LONG' && direction !== 'SHORT') {
    throw new Error(
      `INVALID_DIRECTION: expected 'LONG' | 'SHORT' (received: ${String(direction)})`,
    );
  }
  if (typeof baseEntry !== 'number' || !Number.isFinite(baseEntry) || baseEntry <= 0) {
    throw new Error(
      `INVALID_BASE_ENTRY_PRICE: expected finite positive number (received: ${String(baseEntry)})`,
    );
  }
  if (typeof baseExit !== 'number' || !Number.isFinite(baseExit) || baseExit <= 0) {
    throw new Error(
      `INVALID_BASE_EXIT_PRICE: expected finite positive number (received: ${String(baseExit)})`,
    );
  }
  if (
    sigma_i !== undefined &&
    (typeof sigma_i !== 'number' || !Number.isFinite(sigma_i) || sigma_i < 0)
  ) {
    throw new Error(
      `INVALID_SIGMA_INPUT: expected finite non-negative number when provided (received: ${String(sigma_i)})`,
    );
  }

  const resolved = resolveResearchCostConfig(costConfig);
  const model = new ResearchCostModel(resolved);

  const slipRate = model.calculatePerLegSlippageRate(sigma_i);
  const feeRate = model.calculatePerLegFeeRate();

  const entryFill =
    direction === 'LONG' ? baseEntry * (1.0 + slipRate) : baseEntry * (1.0 - slipRate);
  const exitFill =
    direction === 'LONG' ? baseExit * (1.0 - slipRate) : baseExit * (1.0 + slipRate);

  if (!Number.isFinite(entryFill) || entryFill <= 0 || !Number.isFinite(exitFill) || exitFill <= 0) {
    throw new Error(
      `INVALID_FILL_PRICE: non-positive or non-finite fill price computed (entry=${entryFill}, exit=${exitFill})`,
    );
  }

  const grossReturn =
    direction === 'LONG'
      ? (exitFill - entryFill) / entryFill
      : (entryFill - exitFill) / entryFill;

  const entryFeeRate = feeRate;
  const exitFeeRate = (exitFill / entryFill) * feeRate;
  const netReturnExact = grossReturn - entryFeeRate - exitFeeRate;

  const logRatio = Math.log(baseExit / baseEntry);
  const logGrossReturn = direction === 'LONG' ? logRatio : -logRatio;

  if (
    !Number.isFinite(entryFeeRate) ||
    !Number.isFinite(exitFeeRate) ||
    !Number.isFinite(grossReturn) ||
    !Number.isFinite(netReturnExact) ||
    !Number.isFinite(logGrossReturn)
  ) {
    throw new Error(
      `NON_FINITE_COMPUTATION_ERROR: computed non-finite executable return (gross=${grossReturn}, net=${netReturnExact}, log=${logGrossReturn})`,
    );
  }

  return {
    entry_fill_price: entryFill,
    exit_fill_price: exitFill,
    gross_return: grossReturn,
    entry_fee_rate: entryFeeRate,
    exit_fee_rate: exitFeeRate,
    net_return_exact: netReturnExact,
    log_gross_return: logGrossReturn,
  };
}

/**
 * ResearchCostModel — Phase 5 / 5.1 System 2 Deterministic Cost Calculator.
 *
 * CONTRACT (D2, D3, R2, R5):
 *  - Per-leg fee: fee_bps / 10,000 (default 5.0 bps = 0.0005).
 *  - Per-leg slippage:
 *      FIXED_BPS: (fixed_slippage_bps + latency_slippage_bps) / 10,000
 *      HALF_SPREAD_PLUS_VOLATILITY: (spread_bps / 20,000) + alpha * sigma + latency_slippage_bps / 10,000
 *  - R5: calculateTotalCost() preserves legacy single-leg semantics (6 bps default) so existing
 *    callers do not silently change meaning; calculateRoundTripCost() returns explicit round-trip cost
 *    (12 bps default, or single-leg when cost_mode === 'LEGACY_ONE_WAY').
 */
export class ResearchCostModel {
  readonly config: Readonly<ResolvedResearchCostConfig>;

  constructor(config?: Partial<ResearchCostConfig>) {
    this.config = Object.freeze(resolveResearchCostConfig(config));
  }

  calculatePerLegFeeRate(): number {
    const fee = this.config.fee_bps / 10_000;
    if (!Number.isFinite(fee) || fee < 0 || fee >= 1.0) {
      throw new Error(`INVALID_FEE_RATE: fee_bps=${this.config.fee_bps} yields out-of-bounds rate ${fee}`);
    }
    return fee;
  }

  calculatePerLegSlippageRate(pastVolatility?: number): number {
    const latencyBps =
      this.config.cost_mode === 'LEGACY_ONE_WAY' ? 0.0 : this.config.latency_slippage_bps;
    let slippage = 0;

    if (this.config.slippage_model === 'FIXED_BPS') {
      slippage = (this.config.fixed_slippage_bps + latencyBps) / 10_000;
    } else if (this.config.slippage_model === 'HALF_SPREAD_PLUS_VOLATILITY') {
      const sigma =
        pastVolatility !== undefined && Number.isFinite(pastVolatility) ? pastVolatility : 0.0;
      slippage =
        this.config.spread_bps / 20_000 +
        this.config.volatility_multiplier * sigma +
        latencyBps / 10_000;
    }

    if (!Number.isFinite(slippage) || slippage < 0 || slippage >= 1.0) {
      throw new Error(`INVALID_SLIPPAGE_RATE: computed per-leg slippage ${slippage} out of [0, 1)`);
    }
    return slippage;
  }

  /**
   * Explicit round-trip cost (D3, R5).
   * Returns 2 * (fee + slippage) in ROUND_TRIP mode (12 bps default),
   * or 1 * (fee + slippage_no_latency) in LEGACY_ONE_WAY mode (6 bps).
   */
  calculateRoundTripCost(pastVolatility?: number): number {
    const perLeg = this.calculatePerLegFeeRate() + this.calculatePerLegSlippageRate(pastVolatility);
    return this.config.cost_mode === 'LEGACY_ONE_WAY' ? perLeg : 2.0 * perLeg;
  }

  /**
   * Legacy single-leg cost (preserved unchanged per R5: default 6 bps = 0.0006).
   * Default Phase 5.1 MetaLabelBuilder does NOT call this method (uses computeExecutableNetReturn).
   */
  calculateTotalCost(pastVolatility?: number): number {
    const fee = this.config.fee_bps / 10_000;
    let slippage = 0;

    if (this.config.slippage_model === 'FIXED_BPS') {
      slippage = this.config.fixed_slippage_bps / 10_000;
    } else if (this.config.slippage_model === 'HALF_SPREAD_PLUS_VOLATILITY') {
      const sigma =
        pastVolatility !== undefined && Number.isFinite(pastVolatility) ? pastVolatility : 0.0;
      slippage = this.config.spread_bps / 20_000 + this.config.volatility_multiplier * sigma;
    }

    return fee + slippage;
  }
}
