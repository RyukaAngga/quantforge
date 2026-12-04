import type { ResearchCostConfig } from '../types.js';
import { DEFAULT_COST_CONFIG } from '../config/StatisticalEngineConfig.js';

/**
 * ResearchCostModel — Phase 5 System 2 Research Cost Calculator.
 *
 * CONTRACT:
 *  - Calculates deterministic total research cost C = C_fee + C_slippage.
 *  - Baseline fee: 5 bps = 0.0005.
 *  - P9: Configurable slippage model:
 *      1. FIXED_BPS: fixed_slippage_bps / 10,000 (default 1 bps = 0.0001)
 *      2. HALF_SPREAD_PLUS_VOLATILITY: (spread_bps / 20,000) + alpha * sigma_past
 *  - Pure deterministic math; no execution engine or live exchange API calls.
 */
export class ResearchCostModel {
  readonly config: ResearchCostConfig;

  constructor(config?: Partial<ResearchCostConfig>) {
    this.config = {
      ...DEFAULT_COST_CONFIG,
      ...config,
    };
  }

  /**
   * Calculates total research cost C for a given candidate bar.
   *
   * @param pastVolatility Optional past-only volatility sigma_past (used if HALF_SPREAD_PLUS_VOLATILITY)
   */
  calculateTotalCost(pastVolatility?: number): number {
    const fee = this.config.fee_bps / 10_000;
    let slippage = 0;

    if (this.config.slippage_model === 'FIXED_BPS') {
      const fixedBps = this.config.fixed_slippage_bps ?? 1.0;
      slippage = fixedBps / 10_000;
    } else if (this.config.slippage_model === 'HALF_SPREAD_PLUS_VOLATILITY') {
      const spreadBps = this.config.spread_bps ?? 2.0;
      const alpha = this.config.volatility_multiplier ?? 0.1;
      const sigma = pastVolatility !== undefined && isFinite(pastVolatility) ? pastVolatility : 0.0;
      slippage = spreadBps / 20_000 + alpha * sigma;
    }

    return fee + slippage;
  }
}
