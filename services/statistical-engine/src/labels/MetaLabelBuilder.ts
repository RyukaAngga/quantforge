import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import type { MetaLabelCandidate, MetaLabel, TargetHorizon } from '../types.js';
import { ResearchCostModel } from '../cost/ResearchCostModel.js';

/**
 * MetaLabelBuilder — Phase 5 System 2 Label Builder.
 *
 * CONTRACT:
 *  - P2 Target Indexing: Uses candle index offset i + H, NOT timestamp arithmetic.
 *      P_t = close[i]
 *      P_{t+H} = close[i + H]
 *      t_target = timestamp[i + H]
 *  - Gross return:
 *      LONG:  ln(P_{t+H} / P_t)
 *      SHORT: -ln(P_{t+H} / P_t)
 *  - Net return: R_net = R_gross - C
 *  - Binary meta-label: M = 1 if R_net > 0 else 0 (null if i + H >= candles.length).
 */
export class MetaLabelBuilder {
  private readonly costModel: ResearchCostModel;

  constructor(costModel?: ResearchCostModel) {
    this.costModel = costModel ?? new ResearchCostModel();
  }

  /**
   * Computes MetaLabel for a given candidate, horizon, and chronological candle sequence.
   *
   * @param candidate Candidate DTO
   * @param horizon Target horizon H in candles (1, 5, 15, 60)
   * @param candles Chronological candle sequence for the instrument/interval
   */
  buildLabel(
    candidate: MetaLabelCandidate,
    horizon: TargetHorizon,
    candles: CanonicalCandleEvent[],
  ): MetaLabel {
    const i = candidate.candidate_candle_index;
    const targetIdx = i + horizon;

    const timestamp_us = candidate.candidate_timestamp_us;
    const price_candidate = parseFloat(candles[i]?.close ?? '0');

    // Calculate research cost C = C_fee + C_slippage
    const total_cost = this.costModel.calculateTotalCost();

    // Check boundary condition: if i + H >= candles.length, target is unavailable
    if (
      i < 0 ||
      i >= candles.length ||
      targetIdx >= candles.length ||
      price_candidate <= 0 ||
      !isFinite(price_candidate)
    ) {
      return {
        candidate_id: candidate.candidate_id,
        direction: candidate.direction,
        horizon,
        candidate_candle_index: i,
        target_candle_index: targetIdx,
        timestamp_us,
        target_timestamp_us: null,
        price_candidate,
        price_target: null,
        gross_return: null,
        total_cost,
        net_return: null,
        binary_meta_label: null,
        continuous_target: null,
        is_valid: false,
      };
    }

    const targetCandle = candles[targetIdx];
    const target_timestamp_us = targetCandle.timestamps.event_time;
    const price_target = parseFloat(targetCandle.close);

    if (price_target <= 0 || !isFinite(price_target)) {
      return {
        candidate_id: candidate.candidate_id,
        direction: candidate.direction,
        horizon,
        candidate_candle_index: i,
        target_candle_index: targetIdx,
        timestamp_us,
        target_timestamp_us,
        price_candidate,
        price_target,
        gross_return: null,
        total_cost,
        net_return: null,
        binary_meta_label: null,
        continuous_target: null,
        is_valid: false,
      };
    }

    // Directional gross return
    const priceRatio = price_target / price_candidate;
    const logRatio = Math.log(priceRatio);

    const gross_return = candidate.direction === 'LONG' ? logRatio : -logRatio;
    const net_return = gross_return - total_cost;
    const binary_meta_label = net_return > 0 ? 1 : 0;
    const continuous_target = gross_return;

    return {
      candidate_id: candidate.candidate_id,
      direction: candidate.direction,
      horizon,
      candidate_candle_index: i,
      target_candle_index: targetIdx,
      timestamp_us,
      target_timestamp_us,
      price_candidate,
      price_target,
      gross_return,
      total_cost,
      net_return,
      binary_meta_label,
      continuous_target,
      is_valid: true,
    };
  }
}
