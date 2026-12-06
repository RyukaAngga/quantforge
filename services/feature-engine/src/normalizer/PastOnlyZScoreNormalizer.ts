import { NormalizerConfig, NormalizationStatus } from '../types.js';

export interface SingleFeatureNormalizationResult {
  normalized_value: number | null;
  status: NormalizationStatus;
  mean: number | null;
  std: number | null;
}

interface FeatureRingBuffer {
  readonly ring: Float64Array;
  count: number;
  head: number;
}

/**
 * PastOnlyZScoreNormalizer — Phase 3 / 4.1 Past-Only Rolling Z-Score Normalizer.
 *
 * Phase 4.1 BIT-IDENTICAL FLOATING-POINT ORDERING CONTRACT:
 *   Uses a fixed-size Float64Array circular buffer per feature to eliminate per-bar
 *   `Array.prototype.slice(-W)` heap allocations, `splice()` shifts, and `.reduce()` closures.
 *   NO sliding sum, Welford running variance, or prefix-sum is used: every call computes
 *   the EXACT same IEEE-754 two-pass sequence in strict oldest-to-newest order:
 *     1. `sum = 0; sum += v` for `v` from oldest (`ring[head..W-1]`) to newest (`ring[0..head-1]`)
 *     2. `mean = sum / W`
 *     3. `sumSqDiff = 0; sumSqDiff += (v - mean) ** 2` in the same oldest-to-newest order
 *     4. `sampleVariance = sumSqDiff / (W - 1); std = Math.sqrt(sampleVariance)`
 *   Every output (`normalized_value`, `status`, `mean`, `std`) is bit-identical (`Object.is`)
 *   to the original `slice(-W)` + `reduce` reference, including `-0`, `NaN`, and `±Infinity`.
 */
export class PastOnlyZScoreNormalizer {
  private readonly config: NormalizerConfig;
  private readonly history: Map<string, FeatureRingBuffer>;

  constructor(config: NormalizerConfig) {
    this.config = config;
    this.history = new Map();
  }

  /**
   * Resets all internal historical buffers.
   */
  reset(): void {
    this.history.clear();
  }

  /**
   * Calculates past-only Z-score statistics over a given historical array [s in 0..history.length-1].
   * Does NOT include the current observation x_t.
   *
   * Allocation-free loop preserving exact oldest-to-newest IEEE-754 operation order of `slice(-W)` + `reduce`.
   *
   * @param pastValues Array of strictly historical past values [x_{t-W} ... x_{t-1}]
   */
  computePastStats(pastValues: number[]): { mean: number; std: number } | null {
    const W = this.config.window;
    if (pastValues.length < W) {
      return null;
    }

    const start = pastValues.length - W;
    let sum = 0;
    for (let i = start; i < pastValues.length; i++) {
      sum += pastValues[i];
    }
    const mean = sum / W;

    let sumSqDiff = 0;
    for (let i = start; i < pastValues.length; i++) {
      sumSqDiff += (pastValues[i] - mean) ** 2;
    }
    // Sample standard deviation with (W - 1) divisor and Math.sqrt
    const sampleVariance = sumSqDiff / (W - 1);
    const std = Math.sqrt(sampleVariance);

    return { mean, std };
  }

  /**
   * Normalizes an individual feature value x_t using strictly past historical observations.
   * After calculating normalized value, appends valid x_t to historical state.
   *
   * @param featureName Name/key of the feature
   * @param x_t Current feature value at bar t
   */
  normalizeSingle(featureName: string, x_t: number | null): SingleFeatureNormalizationResult {
    const W = this.config.window;
    let state = this.history.get(featureName);
    if (!state) {
      state = {
        ring: new Float64Array(W > 0 ? W : 0),
        count: 0,
        head: 0,
      };
      this.history.set(featureName, state);
    }

    const ring = state.ring;

    // Check warm-up: need exactly W prior valid historical observations
    if (state.count < W) {
      // Warm-up phase: set 0.0 with INSUFFICIENT_HISTORY status
      // Matches legacy behavior: pushes non-null, non-NaN numbers (including ±Infinity and -0)
      if (x_t !== null && !Number.isNaN(x_t)) {
        ring[state.count++] = x_t;
      }
      return {
        normalized_value: 0.0,
        status: 'INSUFFICIENT_HISTORY',
        mean: null,
        std: null,
      };
    }

    // Invalid input: raw value is null or NaN
    if (x_t === null || Number.isNaN(x_t)) {
      return {
        normalized_value: null,
        status: 'INVALID_INPUT',
        mean: null,
        std: null,
      };
    }

    // Compute stats strictly over past W observations in exact oldest-to-newest order:
    // ring[head .. W-1] followed by ring[0 .. head-1] (zero modulo, zero allocation)
    const head = state.head;
    let sum = 0;
    for (let i = head; i < W; i++) {
      sum += ring[i];
    }
    for (let i = 0; i < head; i++) {
      sum += ring[i];
    }
    const mean = sum / W;

    let sumSqDiff = 0;
    for (let i = head; i < W; i++) {
      sumSqDiff += (ring[i] - mean) ** 2;
    }
    for (let i = 0; i < head; i++) {
      sumSqDiff += (ring[i] - mean) ** 2;
    }
    const sampleVariance = sumSqDiff / (W - 1);
    const std = Math.sqrt(sampleVariance);

    // Explicit division: (x_t - mean) / (std + epsilon)
    const rawZ = (x_t - mean) / (std + this.config.epsilon);
    // Clip to [clip_min, clip_max]
    const z_t = Math.max(this.config.clip_min, Math.min(this.config.clip_max, rawZ));

    // Update circular buffer with current observation x_t for future bars
    if (W > 0) {
      ring[head] = x_t;
      state.head = head + 1 === W ? 0 : head + 1;
    }

    return {
      normalized_value: z_t,
      status: 'NORMALIZED',
      mean,
      std,
    };
  }

  /**
   * Normalizes an entire dictionary of raw features at bar t.
   */
  normalizeRecord(rawFeatures: Record<string, number | null>): {
    normalized: Record<string, number | null>;
    statuses: Record<string, NormalizationStatus>;
  } {
    const normalized: Record<string, number | null> = {};
    const statuses: Record<string, NormalizationStatus> = {};

    for (const [key, value] of Object.entries(rawFeatures)) {
      const res = this.normalizeSingle(key, value);
      normalized[key] = res.normalized_value;
      statuses[key] = res.status;
    }

    return { normalized, statuses };
  }

  /**
   * Stateless batch normalization of a full time-series array of raw features.
   * Guarantees 100% determinism and past-only isolation for each bar t.
   */
  static normalizeSeries(
    rawSeries: Record<string, number | null>[],
    config: NormalizerConfig
  ): {
    normalizedSeries: Record<string, number | null>[];
    statusesSeries: Record<string, NormalizationStatus>[];
  } {
    const normalizer = new PastOnlyZScoreNormalizer(config);
    const normalizedSeries: Record<string, number | null>[] = [];
    const statusesSeries: Record<string, NormalizationStatus>[] = [];

    for (const raw of rawSeries) {
      const { normalized, statuses } = normalizer.normalizeRecord(raw);
      normalizedSeries.push(normalized);
      statusesSeries.push(statuses);
    }

    return { normalizedSeries, statusesSeries };
  }
}
