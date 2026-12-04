import { describe, test, expect } from 'vitest';
import { PastOnlyZScoreNormalizer } from '../../services/feature-engine/src/normalizer/PastOnlyZScoreNormalizer.js';

describe('PastOnlyZScoreNormalizer (Past-Only Statistics, Z-Score Division & Clipping)', () => {
  // ──────────────────────────────────────────────────────────────────────────
  test('1. Exact Z-Score Division Verification: asserts z = (x - mean) / (std + eps)', () => {
    const normalizer = new PastOnlyZScoreNormalizer({
      window: 2,
      clip_min: -3.0,
      clip_max: 3.0,
      epsilon: 1e-8,
    });

    // Feed historical observations: 2.0, 4.0
    // Mean = 3.0, Sample Variance = ((2-3)^2 + (4-3)^2) / 1 = 2.0, Sample Std = sqrt(2.0) ≈ 1.41421356237
    normalizer.normalizeSingle('featA', 2.0); // Warmup 1
    normalizer.normalizeSingle('featA', 4.0); // Warmup 2

    // Now normalize x_t = 5.0
    const res = normalizer.normalizeSingle('featA', 5.0);

    expect(res.status).toBe('NORMALIZED');
    expect(res.mean).toBeCloseTo(3.0, 8);
    expect(res.std).toBeCloseTo(Math.sqrt(2.0), 8);

    const expectedZ = (5.0 - 3.0) / (Math.sqrt(2.0) + 1e-8);
    expect(res.normalized_value).toBeCloseTo(expectedZ, 8);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('2. Warm-Up & Insufficient History Handling (value is 0.0 with INSUFFICIENT_HISTORY)', () => {
    const W = 5;
    const normalizer = new PastOnlyZScoreNormalizer({
      window: W,
      clip_min: -3.0,
      clip_max: 3.0,
      epsilon: 1e-8,
    });

    // Provide W-1 observations
    for (let i = 0; i < W; i++) {
      const res = normalizer.normalizeSingle('featB', 10.0 + i);
      if (i < W) {
        expect(res.status).toBe('INSUFFICIENT_HISTORY');
        expect(res.normalized_value).toBe(0.0);
      }
    }

    // Now the (W+1)-th observation has W prior history -> NORMALIZED
    const readyRes = normalizer.normalizeSingle('featB', 20.0);
    expect(readyRes.status).toBe('NORMALIZED');
    expect(readyRes.normalized_value).not.toBe(0.0);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('3. Strict Past-Only Invariance: Current value x_t NEVER alters mean or std used for its own normalization', () => {
    const normalizer1 = new PastOnlyZScoreNormalizer({ window: 2, clip_min: -3.0, clip_max: 3.0, epsilon: 1e-8 });
    const normalizer2 = new PastOnlyZScoreNormalizer({ window: 2, clip_min: -3.0, clip_max: 3.0, epsilon: 1e-8 });

    // Both get identical history: 10.0, 20.0
    normalizer1.normalizeSingle('f', 10.0);
    normalizer1.normalizeSingle('f', 20.0);

    normalizer2.normalizeSingle('f', 10.0);
    normalizer2.normalizeSingle('f', 20.0);

    // Normalizer 1 gets x_t = 100.0, Normalizer 2 gets x_t = -50.0
    const res1 = normalizer1.normalizeSingle('f', 100.0);
    const res2 = normalizer2.normalizeSingle('f', -50.0);

    // The mean and std used for BOTH must be 100% identical because history is identical
    expect(res1.mean).toBe(res2.mean);
    expect(res1.std).toBe(res2.std);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('4. Outlier Clipping at [-3.0, +3.0]', () => {
    const normalizerPos = new PastOnlyZScoreNormalizer({ window: 2, clip_min: -3.0, clip_max: 3.0, epsilon: 1e-8 });
    normalizerPos.normalizeSingle('f', 10.0);
    normalizerPos.normalizeSingle('f', 12.0);

    // Giant positive outlier -> clipped to +3.0
    const high = normalizerPos.normalizeSingle('f', 10000.0);
    expect(high.normalized_value).toBe(3.0);

    const normalizerNeg = new PastOnlyZScoreNormalizer({ window: 2, clip_min: -3.0, clip_max: 3.0, epsilon: 1e-8 });
    normalizerNeg.normalizeSingle('f', 10.0);
    normalizerNeg.normalizeSingle('f', 12.0);

    // Giant negative outlier -> clipped to -3.0
    const low = normalizerNeg.normalizeSingle('f', -10000.0);
    expect(low.normalized_value).toBe(-3.0);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('5. Invalid Input produces INVALID_INPUT status and null value', () => {
    const normalizer = new PastOnlyZScoreNormalizer({ window: 2, clip_min: -3.0, clip_max: 3.0, epsilon: 1e-8 });
    normalizer.normalizeSingle('f', 10.0);
    normalizer.normalizeSingle('f', 12.0);

    const resNull = normalizer.normalizeSingle('f', null);
    expect(resNull.status).toBe('INVALID_INPUT');
    expect(resNull.normalized_value).toBeNull();
  });
});
