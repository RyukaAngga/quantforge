/**
 * FROZEN ORACLE COPY (Phase 4.1 A1) — Copied verbatim from:
 *   services/feature-engine/src/normalizer/PastOnlyZScoreNormalizer.ts @ phase5.1-accepted (69adcaf)
 * Only class name (`ReferencePastOnlyZScoreNormalizer`) and relative import path changed; logic untouched.
 */
import type { NormalizerConfig, NormalizationStatus } from '../../../services/feature-engine/src/types.js';

export interface ReferenceSingleFeatureNormalizationResult {
  normalized_value: number | null;
  status: NormalizationStatus;
  mean: number | null;
  std: number | null;
}

export class ReferencePastOnlyZScoreNormalizer {
  private readonly config: NormalizerConfig;
  private readonly history: Map<string, number[]>;

  constructor(config: NormalizerConfig) {
    this.config = config;
    this.history = new Map();
  }

  reset(): void {
    this.history.clear();
  }

  computePastStats(pastValues: number[]): { mean: number; std: number } | null {
    const W = this.config.window;
    if (pastValues.length < W) {
      return null;
    }

    const windowSlice = pastValues.slice(-W);
    const mean = windowSlice.reduce((acc, v) => acc + v, 0) / W;
    const sumSqDiff = windowSlice.reduce((acc, v) => acc + (v - mean) ** 2, 0);
    const sampleVariance = sumSqDiff / (W - 1);
    const std = Math.sqrt(sampleVariance);

    return { mean, std };
  }

  normalizeSingle(featureName: string, x_t: number | null): ReferenceSingleFeatureNormalizationResult {
    const W = this.config.window;
    let buf = this.history.get(featureName);
    if (!buf) {
      buf = [];
      this.history.set(featureName, buf);
    }

    if (buf.length < W) {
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

    if (x_t === null || Number.isNaN(x_t)) {
      return {
        normalized_value: null,
        status: 'INVALID_INPUT',
        mean: null,
        std: null,
      };
    }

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
    const rawZ = (x_t - mean) / (std + this.config.epsilon);
    const z_t = Math.max(this.config.clip_min, Math.min(this.config.clip_max, rawZ));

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

  static normalizeSeries(
    rawSeries: Record<string, number | null>[],
    config: NormalizerConfig
  ): {
    normalizedSeries: Record<string, number | null>[];
    statusesSeries: Record<string, NormalizationStatus>[];
  } {
    const normalizer = new ReferencePastOnlyZScoreNormalizer(config);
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
