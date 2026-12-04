import { NormalizerConfig, NormalizationStatus } from '../types.js';

export interface SingleFeatureNormalizationResult {
  normalized_value: number | null;
  status: NormalizationStatus;
  mean: number | null;
  std: number | null;
}

export class PastOnlyZScoreNormalizer {
  private readonly config: NormalizerConfig;
  private readonly history: Map<string, number[]>;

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
   * @param pastValues Array of strictly historical past values [x_{t-W} ... x_{t-1}]
   */
  computePastStats(pastValues: number[]): { mean: number; std: number } | null {
    const W = this.config.window;
    if (pastValues.length < W) {
      return null;
    }

    const windowSlice = pastValues.slice(-W);
    const mean = windowSlice.reduce((acc, v) => acc + v, 0) / W;
    const sumSqDiff = windowSlice.reduce((acc, v) => acc + (v - mean) ** 2, 0);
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
    let buf = this.history.get(featureName);
    if (!buf) {
      buf = [];
      this.history.set(featureName, buf);
    }

    // Check warm-up: need exactly W prior valid historical observations
    if (buf.length < W) {
      // Warm-up phase: set 0.0 with INSUFFICIENT_HISTORY status
      if (x_t !== null && !Number.isNaN(x_t)) {
        buf.push(x_t);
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

    // Compute stats strictly over past W observations
    const stats = this.computePastStats(buf);
    if (!stats) {
      return {
        normalized_value: 0.0,
        status: 'INSUFFICIENT_HISTORY',
        mean: null,
        std: null,
      };
    }

    const { mean, std } = stats;
    // Explicit division: (x_t - mean) / (std + epsilon)
    const rawZ = (x_t - mean) / (std + this.config.epsilon);
    // Clip to [clip_min, clip_max]
    const z_t = Math.max(this.config.clip_min, Math.min(this.config.clip_max, rawZ));

    // Update history with current observation x_t for future bars (sliding window)
    buf.push(x_t);
    if (buf.length > W * 2) {
      buf.splice(0, buf.length - W);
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
