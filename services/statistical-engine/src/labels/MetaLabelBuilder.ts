import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import type {
  MetaLabelCandidate,
  MetaLabel,
  TargetHorizon,
  LabelPricingMode,
  MetaDatasetExclusionReason,
} from '../types.js';
import { ResearchCostModel, computeExecutableNetReturn } from '../cost/ResearchCostModel.js';
import { DEFAULT_INTERVAL_US, DEFAULT_LABEL_MODE } from '../config/StatisticalEngineConfig.js';

export interface MetaLabelBuilderOptions {
  label_mode?: LabelPricingMode;
  interval_us?: number;
}

/**
 * MetaLabelBuilder — Phase 5 / 5.1 System 2 Label Builder.
 *
 * CONTRACT (D3, D4, R2, R3):
 *  - Default mode ('EXECUTABLE_OPEN' + 'ROUND_TRIP'):
 *      entry_candle_index  = i + 1,       price_candidate = open[i + 1]
 *      target_candle_index = i + 1 + H,   price_target    = open[i + 1 + H]
 *      Continuity (R3): every step k in [i + 1 .. i + 1 + H] must satisfy
 *        candles[k].start_time === candles[k - 1].end_time and duration === interval_us;
 *        otherwise is_valid = false, exclusion_reason = 'DATA_GAP'.
 *      Exact net return (R2): computed via computeExecutableNetReturn() (NOT calculateTotalCost()).
 *      M_t = 1 if net_return_exact > 0 else 0.
 *      continuous_target = log_gross_return (for Ridge).
 *  - Opt-in legacy modes ('LEGACY_CLOSE' / 'LEGACY_ONE_WAY') retained explicitly for recorded
 *    comparison and backward-compatible legacy tests.
 */
export class MetaLabelBuilder {
  private readonly costModel: ResearchCostModel;
  private readonly labelMode: LabelPricingMode;
  private readonly intervalUs: number;

  constructor(costModel?: ResearchCostModel, options?: MetaLabelBuilderOptions) {
    this.costModel = costModel ?? new ResearchCostModel();
    this.labelMode = options?.label_mode ?? DEFAULT_LABEL_MODE;
    this.intervalUs = options?.interval_us ?? DEFAULT_INTERVAL_US;

    if (!Number.isSafeInteger(this.intervalUs) || this.intervalUs <= 0) {
      throw new Error(`MetaLabelBuilder: invalid interval_us (${String(this.intervalUs)})`);
    }
  }

  buildLabel(
    candidate: MetaLabelCandidate,
    horizon: TargetHorizon,
    candles: CanonicalCandleEvent[],
  ): MetaLabel {
    const i = candidate.candidate_candle_index;
    const isExecutable = this.labelMode === 'EXECUTABLE_OPEN';
    const entryIdx = isExecutable ? i + 1 : i;
    const targetIdx = entryIdx + horizon;
    const timestamp_us = candidate.candidate_timestamp_us;

    const isLegacyCost = this.costModel.config.cost_mode === 'LEGACY_ONE_WAY';
    const nominalCost = isLegacyCost
      ? this.costModel.calculateTotalCost()
      : this.costModel.calculateRoundTripCost();

    const makeInvalid = (
      reason: MetaDatasetExclusionReason,
      priceCandidate: number,
      priceTarget: number | null,
      entryTs: number | null,
      targetTs: number | null,
    ): MetaLabel => ({
      candidate_id: candidate.candidate_id,
      direction: candidate.direction,
      horizon,
      candidate_candle_index: i,
      entry_candle_index: entryIdx,
      target_candle_index: targetIdx,
      timestamp_us,
      entry_timestamp_us: entryTs,
      target_timestamp_us: targetTs,
      price_candidate: priceCandidate,
      price_target: priceTarget,
      gross_return: null,
      total_cost: nominalCost,
      net_return: null,
      binary_meta_label: null,
      continuous_target: null,
      is_valid: false,
      label_mode: this.labelMode,
      exclusion_reason: reason,
    });

    // 1. Bounds check
    if (i < 0 || entryIdx >= candles.length || targetIdx >= candles.length) {
      const fallbackEntry = candles[entryIdx];
      const fallbackPrice = fallbackEntry
        ? parseFloat(isExecutable ? fallbackEntry.open : fallbackEntry.close)
        : 0;
      return makeInvalid('MISSING_TARGET', fallbackPrice, null, null, null);
    }

    const entryCandle = candles[entryIdx];
    const targetCandle = candles[targetIdx];
    const entry_timestamp_us = isExecutable ? entryCandle.start_time : entryCandle.timestamps.event_time;
    const target_timestamp_us = isExecutable
      ? targetCandle.start_time
      : targetCandle.timestamps.event_time;

    const price_candidate = parseFloat(isExecutable ? entryCandle.open : entryCandle.close);
    const price_target = parseFloat(isExecutable ? targetCandle.open : targetCandle.close);

    // 2. R3 Candle Continuity Check across i -> targetIdx (for EXECUTABLE_OPEN: i -> i+1+H)
    if (isExecutable) {
      if (candles[i].end_time - candles[i].start_time !== this.intervalUs) {
        return makeInvalid('DATA_GAP', price_candidate, null, entry_timestamp_us, null);
      }
      for (let k = i + 1; k <= targetIdx; k++) {
        const prev = candles[k - 1];
        const curr = candles[k];
        if (
          curr.start_time !== prev.end_time ||
          curr.end_time - curr.start_time !== this.intervalUs
        ) {
          return makeInvalid('DATA_GAP', price_candidate, null, entry_timestamp_us, null);
        }
      }
    }

    // 3. Price validity check
    if (
      !Number.isFinite(price_candidate) ||
      price_candidate <= 0 ||
      !Number.isFinite(price_target) ||
      price_target <= 0
    ) {
      return makeInvalid(
        'INVALID_PRICE',
        price_candidate,
        price_target,
        entry_timestamp_us,
        target_timestamp_us,
      );
    }

    // 4. Net return & target computation (R2)
    if (isLegacyCost) {
      const logRatio = Math.log(price_target / price_candidate);
      const gross_return = candidate.direction === 'LONG' ? logRatio : -logRatio;
      const net_return = gross_return - nominalCost;
      const binary_meta_label = net_return > 0 ? 1 : 0;

      return {
        candidate_id: candidate.candidate_id,
        direction: candidate.direction,
        horizon,
        candidate_candle_index: i,
        entry_candle_index: entryIdx,
        target_candle_index: targetIdx,
        timestamp_us,
        entry_timestamp_us,
        target_timestamp_us,
        price_candidate,
        price_target,
        gross_return,
        total_cost: nominalCost,
        net_return,
        binary_meta_label,
        continuous_target: gross_return,
        is_valid: true,
        label_mode: this.labelMode,
        exclusion_reason: null,
      };
    }

    // Default ROUND_TRIP mode: exact executable net return with fees on fill prices (R2, C6)
    const execNet = computeExecutableNetReturn(
      candidate.direction,
      price_candidate,
      price_target,
      this.costModel.config,
    );

    const binary_meta_label = execNet.net_return_exact > 0 ? 1 : 0;

    return {
      candidate_id: candidate.candidate_id,
      direction: candidate.direction,
      horizon,
      candidate_candle_index: i,
      entry_candle_index: entryIdx,
      target_candle_index: targetIdx,
      timestamp_us,
      entry_timestamp_us,
      target_timestamp_us,
      price_candidate,
      price_target,
      gross_return: execNet.log_gross_return,
      total_cost: nominalCost,
      net_return: execNet.net_return_exact,
      binary_meta_label,
      continuous_target: execNet.log_gross_return,
      is_valid: true,
      label_mode: this.labelMode,
      exclusion_reason: null,
    };
  }
}
