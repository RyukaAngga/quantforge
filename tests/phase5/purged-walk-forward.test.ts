import { describe, it, expect } from 'vitest';
import { PurgedWalkForward } from '../../services/statistical-engine/src/validation/PurgedWalkForward.js';
import type { DatasetSample } from '../../services/statistical-engine/src/types.js';

function makeMockDatasetSample(
  idx: number,
  candidateIdx: number,
  matchId = `pm_${candidateIdx}`,
  direction: 'LONG' | 'SHORT' = 'LONG',
  horizon: 1 | 5 | 15 | 60 = 5,
): DatasetSample {
  return {
    sample_id: `ms_${idx}`,
    candidate_id: `mc_${matchId}_${direction}`,
    match_id: matchId,
    pattern_id: 'pat_1',
    instrument: 'BTC/USDT',
    interval: '1m',
    direction,
    horizon,
    timestamp_us: candidateIdx * 60_000_000,
    candidate_candle_index: candidateIdx,
    features: { direction_long: direction === 'LONG' ? 1 : 0 },
    binary_meta_label: 1,
    continuous_target: 0.01,
    is_ml_ready: true,
    exclusion_reason: null,
  };
}

describe('PurgedWalkForward — P4 Shared-Source Grouping & Purging/Embargo', () => {
  const splitter = new PurgedWalkForward(3, 0.6, 0.2);

  it('keeps all samples sharing same candidate_candle_index in the same fold (P4)', () => {
    // 20 unique candidate indices, each having 2 directions (LONG, SHORT) -> 40 samples total
    const samples: DatasetSample[] = [];
    let sIdx = 0;
    for (let cIdx = 0; cIdx < 20; cIdx++) {
      samples.push(makeMockDatasetSample(sIdx++, cIdx, `pm_${cIdx}`, 'LONG', 5));
      samples.push(makeMockDatasetSample(sIdx++, cIdx, `pm_${cIdx}`, 'SHORT', 5));
    }

    const folds = splitter.generateFolds(samples, 5);

    expect(folds.length).toBeGreaterThan(0);

    for (const fold of folds) {
      // Collect candle indices for train and val
      const trainCandleIndices = new Set(fold.train_indices.map((i) => samples[i].candidate_candle_index));
      const valCandleIndices = new Set(fold.val_indices.map((i) => samples[i].candidate_candle_index));

      // Assert zero intersection between train and val candle indices
      for (const idx of trainCandleIndices) {
        expect(valCandleIndices.has(idx)).toBe(false);
      }
    }
  });

  it('purges training samples whose target window [i, i+H] overlaps validation window', () => {
    // 30 candidate indices: 0..29
    const samples: DatasetSample[] = [];
    for (let cIdx = 0; cIdx < 30; cIdx++) {
      samples.push(makeMockDatasetSample(cIdx, cIdx, `pm_${cIdx}`, 'LONG', 5));
    }

    const folds = splitter.generateFolds(samples, 5); // horizon H = 5
    const fold0 = folds[0];

    // For any purged index, verify its target window [i, i+5] overlaps validation span
    const valIndices = fold0.val_indices.map((i) => samples[i].candidate_candle_index);
    const minVal = Math.min(...valIndices);
    const maxVal = Math.max(...valIndices);

    for (const pIdx of fold0.purged_indices) {
      const i_sample = samples[pIdx].candidate_candle_index;
      const target_end = i_sample + 5;
      const overlaps = i_sample <= maxVal && target_end >= minVal;
      expect(overlaps).toBe(true);
    }
  });

  it('embargoes training samples in window [val_end + 1, val_end + E] (E=H=5)', () => {
    const samples: DatasetSample[] = [];
    for (let cIdx = 0; cIdx < 30; cIdx++) {
      samples.push(makeMockDatasetSample(cIdx, cIdx, `pm_${cIdx}`, 'LONG', 5));
    }

    const folds = splitter.generateFolds(samples, 5);
    const fold0 = folds[0];

    const valIndices = fold0.val_indices.map((i) => samples[i].candidate_candle_index);
    const maxVal = Math.max(...valIndices);

    for (const eIdx of fold0.embargoed_indices) {
      const i_sample = samples[eIdx].candidate_candle_index;
      expect(i_sample).toBeGreaterThan(maxVal);
      expect(i_sample).toBeLessThanOrEqual(maxVal + 5);
    }
  });

  it('handles empty sample array safely', () => {
    const folds = splitter.generateFolds([], 5);
    expect(folds).toEqual([]);
  });
});
