import type { DatasetSample, ValidationFold, TargetHorizon } from '../types.js';

/**
 * PurgedWalkForward — Phase 5 System 2 Purged & Embargoed Walk-Forward Splitter.
 *
 * CONTRACT:
 *  - P4: Shared-Source Dependency Grouping: Samples sharing a candidate index i (or match_id)
 *        are assigned to folds together. They MUST NEVER be split across train and validation.
 *  - Explicit Interval Overlap Purging: Any sample whose target span [i, i + H]
 *        overlaps the validation index window [val_start, val_end] is PURGED from training.
 *  - Embargo Window E = H: Training samples in [val_end + 1, val_end + E] are EMBARGOED.
 *  - Chronological splits only; no random train_test_split.
 */
export class PurgedWalkForward {
  readonly numFolds: number;
  readonly trainRatio: number;
  readonly valRatio: number;

  constructor(numFolds = 5, trainRatio = 0.7, valRatio = 0.15) {
    this.numFolds = numFolds;
    this.trainRatio = trainRatio;
    this.valRatio = valRatio;
  }

  /**
   * Generates Purged & Embargoed validation folds for an array of DatasetSamples.
   *
   * @param samples Chronologically sorted array of DatasetSamples
   * @param horizon Horizon H in candles (used for purge window and embargo E = H)
   */
  generateFolds(samples: DatasetSample[], horizon: TargetHorizon): ValidationFold[] {
    const N = samples.length;
    if (N === 0) return [];

    // Group sample indices by candidate_candle_index to respect P4 shared-source dependency
    const uniqueIndices = [...new Set(samples.map((s) => s.candidate_candle_index))].sort(
      (a, b) => a - b,
    );
    const numUnique = uniqueIndices.length;

    if (numUnique < this.numFolds) {
      // Not enough unique timestamps for requested fold count → return single fold
      return [this._buildFold(0, samples, 0, N - 1, horizon)];
    }

    const folds: ValidationFold[] = [];
    const foldSize = Math.floor(numUnique / (this.numFolds + 1));

    for (let f = 0; f < this.numFolds; f++) {
      const valStartIdx = (f + 1) * foldSize;
      const valEndIdx = Math.min(valStartIdx + foldSize - 1, numUnique - 1);

      const valStartCandleIdx = uniqueIndices[valStartIdx];
      const valEndCandleIdx = uniqueIndices[valEndIdx];

      const fold = this._buildFoldByCandleBounds(
        f,
        samples,
        valStartCandleIdx,
        valEndCandleIdx,
        horizon,
      );
      folds.push(fold);
    }

    return folds;
  }

  // ---------------------------------------------------------------------------
  // Private Helpers
  // ---------------------------------------------------------------------------

  private _buildFoldByCandleBounds(
    foldIndex: number,
    samples: DatasetSample[],
    valStartCandleIdx: number,
    valEndCandleIdx: number,
    horizon: TargetHorizon,
  ): ValidationFold {
    const train_indices: number[] = [];
    const val_indices: number[] = [];
    const purged_indices: number[] = [];
    const embargoed_indices: number[] = [];

    const embargoEndCandleIdx = valEndCandleIdx + horizon; // E = H candles

    for (let idx = 0; idx < samples.length; idx++) {
      const s = samples[idx];
      const i_sample = s.candidate_candle_index;
      const target_end_sample = i_sample + horizon;

      // 1. Check Validation Window
      if (i_sample >= valStartCandleIdx && i_sample <= valEndCandleIdx) {
        val_indices.push(idx);
        continue;
      }

      // 2. Check Explicit Interval Overlap Purging
      // Sample target span [i_sample, i_sample + H] overlaps validation span [valStart, valEnd]
      const overlapsVal =
        i_sample <= valEndCandleIdx && target_end_sample >= valStartCandleIdx;

      if (overlapsVal) {
        purged_indices.push(idx);
        continue;
      }

      // 3. Check Embargo Window (E = H after validation window)
      const isEmbargoed =
        i_sample > valEndCandleIdx && i_sample <= embargoEndCandleIdx;

      if (isEmbargoed) {
        embargoed_indices.push(idx);
        continue;
      }

      // Otherwise, valid training sample
      train_indices.push(idx);
    }

    return {
      fold_index: foldIndex,
      train_indices,
      val_indices,
      purged_indices,
      embargoed_indices,
    };
  }

  private _buildFold(
    foldIndex: number,
    samples: DatasetSample[],
    startIdx: number,
    endIdx: number,
    horizon: TargetHorizon,
  ): ValidationFold {
    const valStart = samples[startIdx]?.candidate_candle_index ?? 0;
    const valEnd = samples[endIdx]?.candidate_candle_index ?? 0;
    return this._buildFoldByCandleBounds(foldIndex, samples, valStart, valEnd, horizon);
  }
}
