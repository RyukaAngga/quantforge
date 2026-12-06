import { describe, it, expect } from 'vitest';
import { PastOnlyZScoreNormalizer } from '../../services/feature-engine/src/normalizer/PastOnlyZScoreNormalizer.js';
import type { NormalizerConfig } from '../../services/feature-engine/src/types.js';
import { ReferencePastOnlyZScoreNormalizer } from './reference/ReferencePastOnlyZScoreNormalizer.js';

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function assertObjectIsResult(
  actual: { normalized_value: number | null; status: string; mean: number | null; std: number | null },
  expected: { normalized_value: number | null; status: string; mean: number | null; std: number | null },
  ctx: string,
): void {
  expect(actual.status, `${ctx} status`).toBe(expected.status);
  expect(
    Object.is(actual.normalized_value, expected.normalized_value),
    `${ctx} normalized_value: actual=${String(actual.normalized_value)} expected=${String(expected.normalized_value)}`,
  ).toBe(true);
  expect(
    Object.is(actual.mean, expected.mean),
    `${ctx} mean: actual=${String(actual.mean)} expected=${String(expected.mean)}`,
  ).toBe(true);
  expect(
    Object.is(actual.std, expected.std),
    `${ctx} std: actual=${String(actual.std)} expected=${String(expected.std)}`,
  ).toBe(true);
}

function buildRandomSeries(
  length: number,
  seed: number,
  includeInfinity: boolean,
): Array<number | null> {
  const rng = createRng(seed);
  const out: Array<number | null> = new Array(length);
  for (let i = 0; i < length; i++) {
    const r = rng();
    if (r < 0.03) {
      out[i] = null;
    } else if (r < 0.05) {
      out[i] = Number.NaN;
    } else if (includeInfinity && r < 0.055) {
      out[i] = r < 0.0525 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
    } else if (r < 0.07) {
      out[i] = r < 0.06 ? -0 : 0;
    } else {
      // Mix wide magnitude scales to stress IEEE-754 summation ordering
      const mag = r < 0.3 ? 1e-6 : r < 0.6 ? 1.0 : 1e5;
      out[i] = (rng() - 0.5) * 2 * mag;
    }
  }
  return out;
}

describe('Phase 4.1 A2(b) — PastOnlyZScoreNormalizer Bit-Identical Equivalence (Object.is)', () => {
  const defaultCfg: NormalizerConfig = {
    window: 1440,
    clip_min: -3.0,
    clip_max: 3.0,
    epsilon: 1e-8,
  };

  it('matches oracle with Object.is across lengths {10, 1439, 1440, 1441, 5000, 20000} including null, NaN, -0, +0', () => {
    const lengths = [10, 1439, 1440, 1441, 5000, 20000];
    for (const len of lengths) {
      const series = buildRandomSeries(len, 1000 + len, false);
      const oracle = new ReferencePastOnlyZScoreNormalizer(defaultCfg);
      const cand = new PastOnlyZScoreNormalizer(defaultCfg);

      for (let i = 0; i < len; i++) {
        const oRes = oracle.normalizeSingle('feat_x', series[i]);
        const cRes = cand.normalizeSingle('feat_x', series[i]);
        assertObjectIsResult(cRes, oRes, `len=${len} i=${i}`);
      }
    }
  }, 60_000);

  it('matches oracle with Object.is when +Infinity and -Infinity are injected (warmup & post-warmup)', () => {
    const cfgSmall: NormalizerConfig = { window: 16, clip_min: -3, clip_max: 3, epsilon: 1e-8 };
    for (const seed of [11, 22, 33, 44]) {
      const series = buildRandomSeries(250, seed, true);
      const oracle = new ReferencePastOnlyZScoreNormalizer(cfgSmall);
      const cand = new PastOnlyZScoreNormalizer(cfgSmall);

      for (let i = 0; i < series.length; i++) {
        assertObjectIsResult(
          cand.normalizeSingle('inf_feat', series[i]),
          oracle.normalizeSingle('inf_feat', series[i]),
          `inf seed=${seed} i=${i}`,
        );
      }
    }

    // Also test W=1440 with Infinity entering post-warmup and exiting after 1440 valid samples
    const longInf = buildRandomSeries(3200, 777, false);
    longInf[1500] = Number.POSITIVE_INFINITY;
    longInf[1505] = Number.NEGATIVE_INFINITY;
    const oracleL = new ReferencePastOnlyZScoreNormalizer(defaultCfg);
    const candL = new PastOnlyZScoreNormalizer(defaultCfg);
    for (let i = 0; i < longInf.length; i++) {
      assertObjectIsResult(
        candL.normalizeSingle('inf_long', longInf[i]),
        oracleL.normalizeSingle('inf_long', longInf[i]),
        `longInf i=${i}`,
      );
    }
  }, 30_000);

  it('preserves -0 exactness, computePastStats direct calls, multi-feature isolation, and reset()', () => {
    const cfg: NormalizerConfig = { window: 4, clip_min: -3, clip_max: 3, epsilon: 1e-8 };
    const oracle = new ReferencePastOnlyZScoreNormalizer(cfg);
    const cand = new PastOnlyZScoreNormalizer(cfg);

    const zeroSeries: Array<number | null> = [-0, 0, -0, 0, -0, 0, null, Number.NaN, -0, 1e-12, -1e-12];
    for (let i = 0; i < zeroSeries.length; i++) {
      assertObjectIsResult(
        cand.normalizeSingle('z', zeroSeries[i]),
        oracle.normalizeSingle('z', zeroSeries[i]),
        `zero i=${i}`,
      );
    }

    // Direct computePastStats check
    const raw = [1e16, 1.0, -1e16, 2.5, 3.141592653589793, -0.0, 0.123456789];
    for (let end = 0; end <= raw.length; end++) {
      const sub = raw.slice(0, end);
      const oStats = oracle.computePastStats(sub);
      const cStats = cand.computePastStats(sub);
      if (oStats === null) {
        expect(cStats).toBeNull();
      } else {
        expect(cStats).not.toBeNull();
        expect(Object.is(cStats!.mean, oStats.mean)).toBe(true);
        expect(Object.is(cStats!.std, oStats.std)).toBe(true);
      }
    }

    // Reset must clear state identically
    oracle.reset();
    cand.reset();
    for (let i = 0; i < 6; i++) {
      assertObjectIsResult(
        cand.normalizeSingle('z', i * 0.5),
        oracle.normalizeSingle('z', i * 0.5),
        `after-reset i=${i}`,
      );
    }
  });
});
