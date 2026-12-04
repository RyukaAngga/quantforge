import { CanonicalCandleEvent } from '@quantforge/event-schema';
import {
  SplitConfig,
  DatasetSplitType,
  DatasetExclusionReason,
  DatasetRow,
  FeatureVector,
  TargetLabels,
} from '../types.js';

export interface SplitBounds {
  train: { start: number; end: number };
  embargo1: { start: number; end: number };
  validation: { start: number; end: number };
  embargo2: { start: number; end: number };
  test: { start: number; end: number };
}

export class PurgingEmbargoSplitter {
  private readonly config: SplitConfig;
  private readonly horizon: number;

  constructor(config: SplitConfig, horizon: number) {
    this.config = config;
    this.horizon = horizon;
  }

  /**
   * Calculates index boundaries for Train, Embargo1, Validation, Embargo2, and Test splits.
   */
  calculateBounds(totalRows: number): SplitBounds {
    const trainCount = Math.floor(totalRows * this.config.train_ratio);
    const valCount = Math.floor(totalRows * this.config.validation_ratio);
    const E = this.config.embargo_bars;

    const trainStart = 0;
    const trainEnd = Math.max(0, trainCount - 1);

    const embargo1Start = trainEnd + 1;
    const embargo1End = Math.min(totalRows - 1, trainEnd + E);

    const valStart = embargo1End + 1;
    const valEnd = Math.min(totalRows - 1, valStart + valCount - 1);

    const embargo2Start = valEnd + 1;
    const embargo2End = Math.min(totalRows - 1, valEnd + E);

    const testStart = embargo2End + 1;
    const testEnd = totalRows - 1;

    return {
      train: { start: trainStart, end: trainEnd },
      embargo1: { start: embargo1Start, end: embargo1End },
      validation: { start: valStart, end: Math.max(valStart - 1, valEnd) },
      embargo2: { start: embargo2Start, end: Math.max(embargo2Start - 1, embargo2End) },
      test: { start: testStart, end: Math.max(testStart - 1, testEnd) },
    };
  }

  /**
   * Assigns split types, performs interval-based purging and embargo tagging,
   * and produces fully typed DatasetRow array.
   */
  processDatasetRows(
    candles: CanonicalCandleEvent[],
    featureVectors: FeatureVector[],
    labels: TargetLabels[]
  ): DatasetRow[] {
    const N = candles.length;
    if (N === 0) return [];

    const bounds = this.calculateBounds(N);
    const rows: DatasetRow[] = [];

    // Helper to get time interval for validation and test splits
    const valStartTime = bounds.validation.start < N ? candles[bounds.validation.start].start_time : Infinity;
    const valEndTime = bounds.validation.end < N && bounds.validation.end >= bounds.validation.start
      ? candles[bounds.validation.end].end_time
      : -Infinity;

    const testStartTime = bounds.test.start < N ? candles[bounds.test.start].start_time : Infinity;
    const testEndTime = bounds.test.end < N && bounds.test.end >= bounds.test.start
      ? candles[bounds.test.end].end_time
      : -Infinity;

    for (let i = 0; i < N; i++) {
      const fv = featureVectors[i];
      const lbl = labels[i];
      const candle = candles[i];

      // Determine nominal split type
      let splitType: DatasetSplitType = 'TRAIN';
      if (i >= bounds.validation.start && i <= bounds.validation.end) {
        splitType = 'VALIDATION';
      } else if (i >= bounds.test.start && i <= bounds.test.end) {
        splitType = 'TEST';
      } else if (i >= bounds.embargo1.start && i <= bounds.embargo1.end) {
        splitType = 'TRAIN'; // Pre-split origin
      } else if (i >= bounds.embargo2.start && i <= bounds.embargo2.end) {
        splitType = 'VALIDATION'; // Pre-split origin
      }

      // Check exclusion reasons
      let exclusionReason: DatasetExclusionReason = null;

      // 1. Check feature warm-up / insufficient history (based on primary features)
      const hasWarmup =
        fv.normalization_statuses['relative_range'] === 'INSUFFICIENT_HISTORY' ||
        fv.normalization_statuses['log_return'] === 'INSUFFICIENT_HISTORY' ||
        fv.normalization_statuses['rolling_volatility'] === 'INSUFFICIENT_HISTORY';
      if (hasWarmup) {
        exclusionReason = 'INSUFFICIENT_HISTORY';
      }

      // 2. Check invalid input on essential features
      if (exclusionReason === null) {
        const hasInvalid =
          fv.normalization_statuses['relative_range'] === 'INVALID_INPUT' ||
          fv.normalization_statuses['relative_body'] === 'INVALID_INPUT';
        if (hasInvalid) {
          exclusionReason = 'INVALID_FEATURE';
        }
      }

      // 4. Check missing future target
      if (exclusionReason === null) {
        if (lbl.target_continuous === null || (i + this.horizon >= N)) {
          exclusionReason = 'MISSING_TARGET';
        }
      }

      // 5. Embargo check
      if (exclusionReason === null) {
        const inEmbargo1 = i >= bounds.embargo1.start && i <= bounds.embargo1.end;
        const inEmbargo2 = i >= bounds.embargo2.start && i <= bounds.embargo2.end;
        if (inEmbargo1 || inEmbargo2) {
          exclusionReason = 'EMBARGOED';
        }
      }

      // 6. Interval-based Purging check
      if (exclusionReason === null && i + this.horizon < N) {
        const targetStart = candle.start_time;
        const targetEnd = candles[i + this.horizon].end_time;

        // In Train split: Purge if target info interval overlaps Validation interval
        if (splitType === 'TRAIN') {
          const overlapsVal = targetStart < valEndTime && targetEnd > valStartTime;
          if (overlapsVal) {
            exclusionReason = 'PURGED';
          }
        } else if (splitType === 'VALIDATION') {
          // In Validation split: Purge if target info interval overlaps Test interval
          const overlapsTest = targetStart < testEndTime && targetEnd > testStartTime;
          if (overlapsTest) {
            exclusionReason = 'PURGED';
          }
        }
      }

      // Clean numeric features dictionary: only finite numbers
      const cleanFeatures: Record<string, number> = {};
      for (const [key, val] of Object.entries(fv.normalized_features)) {
        if (val !== null && Number.isFinite(val)) {
          cleanFeatures[key] = val;
        }
      }

      const isMlReady = exclusionReason === null;

      rows.push({
        row_index: i,
        timestamp_us: fv.timestamp_us,
        features: cleanFeatures,
        target_continuous: lbl.target_continuous,
        target_class: lbl.target_class,
        split_type: splitType,
        exclusion_reason: exclusionReason,
        is_ml_ready: isMlReady,
      });
    }

    return rows;
  }
}
