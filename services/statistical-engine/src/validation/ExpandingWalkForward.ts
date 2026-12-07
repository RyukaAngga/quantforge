import type {
  DatasetSample,
  TargetHorizon,
  LabelPricingMode,
  ExpandingWalkForwardConfig,
  SharedFoldScheduleEntry,
  ExpandingFold,
} from '../types.js';
import { CANONICAL_FEATURE_NAMES } from '../features/MetaFeatureBuilder.js';
import { DEFAULT_LABEL_MODE } from '../config/StatisticalEngineConfig.js';

/**
 * R1: 10 x 23 canonical features = 230 minimum training samples per evaluated fold.
 */
export const DEFAULT_MIN_TRAIN_SAMPLES = 10 * CANONICAL_FEATURE_NAMES.length;
export const FOLD_SCHEMA_VERSION = 'ewf-v1.1.0' as const;

/**
 * E3: Exclusion reasons that invalidate a sample's feature vector (distinct from label absence).
 */
export const FEATURE_INVALID_EXCLUSION_REASONS: ReadonlySet<string> = new Set<string>([
  'WARMUP',
  'INSUFFICIENT_HISTORY',
  'INVALID_FEATURE',
  'INCONSISTENT_VOLUME',
]);

/**
 * E3: Explicit feature-validity predicate separating feature validity from label availability.
 *
 * Returns true iff:
 *  1. sample.exclusion_reason is NOT one of WARMUP / INSUFFICIENT_HISTORY / INVALID_FEATURE / INCONSISTENT_VOLUME.
 *  2. All 23 CANONICAL_FEATURE_NAMES exist as own properties on sample.features and are finite numbers.
 *
 * Never coerces missing, NaN, or ±Infinity values to 0.
 */
export function hasValidFeatures(
  sample: DatasetSample,
  activeFeatureNames: readonly string[] = CANONICAL_FEATURE_NAMES,
): boolean {
  if (
    sample.exclusion_reason !== null &&
    FEATURE_INVALID_EXCLUSION_REASONS.has(sample.exclusion_reason)
  ) {
    return false;
  }
  const features = sample.features;
  if (features === null || typeof features !== 'object') {
    return false;
  }
  for (let j = 0; j < activeFeatureNames.length; j++) {
    const name = activeFeatureNames[j];
    if (!Object.prototype.hasOwnProperty.call(features, name)) {
      return false;
    }
    const val = features[name];
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      return false;
    }
  }
  return true;
}

/**
 * ExpandingWalkForward — Phase 5.1 One-Way Chronological Expanding Walk-Forward Splitter.
 *
 * CONTRACT (D1, D4, R1):
 *  - Strictly one-way: train < val_start - purge (ZERO future training samples).
 *  - Shared deterministic fold schedule across ALL horizons and directions:
 *      shared_initial_purge = (label_mode === 'EXECUTABLE_OPEN') ? max_horizon + 1 : max_horizon
 *      first_val_start      = min_train_candles + shared_initial_purge
 *      num_folds            = max(0, floor((total_candles - first_val_start) / val_window_candles))
 *      val_start[f]         = first_val_start + f * val_window_candles
 *      val_end[f]           = val_start[f] + val_window_candles - 1
 *  - Per-horizon purge:
 *      purge_candles        = (label_mode === 'EXECUTABLE_OPEN') ? horizon + 1 : horizon
 *      train_end[f]         = val_start[f] - purge_candles - 1
 *      For every training sample i_train:
 *        i_train < val_start[f] - purge_candles
 *        and i_train + 1 + H < val_start[f] (under EXECUTABLE_OPEN).
 *  - Folds with train_indices.length < min_train_samples (default 230) are marked 'SKIPPED'.
 *  - Shared-source grouping: samples sharing candidate_candle_index always land in the same partition.
 */
export class ExpandingWalkForward {
  readonly maxHorizon: TargetHorizon;
  readonly minTrainCandles: number;
  readonly valWindowCandles: number;
  readonly minTrainSamples: number;
  readonly labelMode: LabelPricingMode;

  constructor(config: ExpandingWalkForwardConfig) {
    if (!Number.isSafeInteger(config.min_train_candles) || config.min_train_candles < 1) {
      throw new Error(
        `INVALID_WALK_FORWARD_CONFIG: min_train_candles must be a positive safe integer (received: ${String(config.min_train_candles)})`,
      );
    }
    if (!Number.isSafeInteger(config.val_window_candles) || config.val_window_candles < 1) {
      throw new Error(
        `INVALID_WALK_FORWARD_CONFIG: val_window_candles must be a positive safe integer (received: ${String(config.val_window_candles)})`,
      );
    }
    const minSamples = config.min_train_samples ?? DEFAULT_MIN_TRAIN_SAMPLES;
    if (!Number.isSafeInteger(minSamples) || minSamples < 1) {
      throw new Error(
        `INVALID_WALK_FORWARD_CONFIG: min_train_samples must be a positive safe integer (received: ${String(minSamples)})`,
      );
    }

    this.maxHorizon = config.max_horizon;
    this.minTrainCandles = config.min_train_candles;
    this.valWindowCandles = config.val_window_candles;
    this.minTrainSamples = minSamples;
    this.labelMode = config.label_mode ?? DEFAULT_LABEL_MODE;
  }

  getPurgeCandles(horizon: TargetHorizon): number {
    return this.labelMode === 'EXECUTABLE_OPEN' ? horizon + 1 : horizon;
  }

  getFirstValStartCandleIndex(): number {
    return this.minTrainCandles + this.getPurgeCandles(this.maxHorizon);
  }

  /**
   * Computes the deterministic shared fold schedule common across all horizons and directions.
   */
  generateSchedule(totalCandles: number): SharedFoldScheduleEntry[] {
    if (!Number.isSafeInteger(totalCandles) || totalCandles < 0) {
      throw new Error(
        `INVALID_WALK_FORWARD_CONFIG: totalCandles must be a non-negative safe integer (received: ${String(totalCandles)})`,
      );
    }

    const firstValStart = this.getFirstValStartCandleIndex();
    const remaining = totalCandles - firstValStart;
    const numFolds = remaining <= 0 ? 0 : Math.floor(remaining / this.valWindowCandles);

    const schedule: SharedFoldScheduleEntry[] = [];
    for (let f = 0; f < numFolds; f++) {
      const valStart = firstValStart + f * this.valWindowCandles;
      const valEnd = valStart + this.valWindowCandles - 1;
      schedule.push({
        fold_index: f,
        val_start_candle_index: valStart,
        val_end_candle_index: valEnd,
      });
    }
    return schedule;
  }

  /**
   * Partitions samples (for a specific direction and horizon) against the shared fold schedule.
   */
  generateFolds(
    samples: readonly DatasetSample[],
    totalCandles: number,
    horizon: TargetHorizon,
    activeFeatureNames: readonly string[] = CANONICAL_FEATURE_NAMES,
  ): ExpandingFold[] {
    if (horizon > this.maxHorizon) {
      throw new Error(
        `INVALID_WALK_FORWARD_CONFIG: horizon (${horizon}) exceeds configured max_horizon (${this.maxHorizon})`,
      );
    }

    const schedule = this.generateSchedule(totalCandles);
    const purgeCandles = this.getPurgeCandles(horizon);

    return schedule.map((entry) => {
      const trainStart = 0;
      const trainEnd = entry.val_start_candle_index - purgeCandles - 1;

      const train_indices: number[] = [];
      const val_indices: number[] = [];
      const purged_indices: number[] = [];

      for (let idx = 0; idx < samples.length; idx++) {
        const s = samples[idx];
        const cIdx = s.candidate_candle_index;

        if (cIdx >= entry.val_start_candle_index && cIdx <= entry.val_end_candle_index) {
          // Include all validation-window candidates (tail candidates without labels are still predicted OOS)
          val_indices.push(idx);
        } else if (cIdx >= trainStart && cIdx <= trainEnd) {
          // Training requires BOTH valid features (E3) AND available target labels
          if (
            s.is_ml_ready &&
            hasValidFeatures(s, activeFeatureNames) &&
            s.binary_meta_label !== null &&
            s.continuous_target !== null
          ) {
            train_indices.push(idx);
          }
        } else if (cIdx > trainEnd && cIdx < entry.val_start_candle_index) {
          purged_indices.push(idx);
        }
      }

      const status: 'EVALUATED' | 'SKIPPED' =
        train_indices.length >= this.minTrainSamples ? 'EVALUATED' : 'SKIPPED';

      return {
        fold_index: entry.fold_index,
        train_indices,
        val_indices,
        purged_indices,
        train_start_candle_index: trainStart,
        train_end_candle_index: trainEnd,
        val_start_candle_index: entry.val_start_candle_index,
        val_end_candle_index: entry.val_end_candle_index,
        purge_candles: purgeCandles,
        status,
      };
    });
  }
}
