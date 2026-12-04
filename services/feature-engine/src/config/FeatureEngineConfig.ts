import { createHash } from 'node:crypto';
import {
  FeatureEngineConfigOptions,
  OHLCVConfig,
  NormalizerConfig,
  LabelConfig,
  SplitConfig,
} from '../types.js';

export const DEFAULT_OHLCV_CONFIG: Readonly<OHLCVConfig> = {
  volatility_window: 20,
  momentum_window: 10,
  volume_ratio_window: 20,
};

export const DEFAULT_NORMALIZER_CONFIG: Readonly<NormalizerConfig> = {
  window: 1440,
  clip_min: -3.0,
  clip_max: 3.0,
  epsilon: 1e-8,
};

export const DEFAULT_LABEL_CONFIG: Readonly<LabelConfig> = {
  horizon: 5,
  classification_volatility_window: 20,
  threshold_multiplier: 0.5,
  supported_horizons: [1, 5, 15, 60],
};

export const DEFAULT_SPLIT_CONFIG: Readonly<SplitConfig> = {
  train_ratio: 0.70,
  validation_ratio: 0.15,
  test_ratio: 0.15,
  embargo_bars: 5,
};

function sha256Canonical(obj: unknown): string {
  const json = JSON.stringify(obj, Object.keys(obj as object).sort());
  return createHash('sha256').update(json).digest('hex');
}

export class FeatureEngineConfig {
  readonly feature_set_version: string;
  readonly source_data_version: string;
  readonly ohlcv: OHLCVConfig;
  readonly normalizer: NormalizerConfig;
  readonly label: LabelConfig;
  readonly split: SplitConfig;

  private _featureConfigHash?: string;
  private _normalizerConfigHash?: string;
  private _labelConfigHash?: string;

  constructor(options?: FeatureEngineConfigOptions) {
    this.feature_set_version = options?.feature_set_version ?? 'v1.0.0';
    this.source_data_version = options?.source_data_version ?? 'v1.0.0';

    this.ohlcv = {
      ...DEFAULT_OHLCV_CONFIG,
      ...options?.ohlcv,
    };

    this.normalizer = {
      ...DEFAULT_NORMALIZER_CONFIG,
      ...options?.normalizer,
    };

    this.label = {
      ...DEFAULT_LABEL_CONFIG,
      ...options?.label,
    };

    const embargoBars = options?.split?.embargo_bars ?? this.label.horizon;
    this.split = {
      ...DEFAULT_SPLIT_CONFIG,
      embargo_bars: embargoBars,
      ...options?.split,
    };
  }

  get featureConfigHash(): string {
    if (!this._featureConfigHash) {
      this._featureConfigHash = sha256Canonical({
        version: this.feature_set_version,
        ohlcv: this.ohlcv,
      });
    }
    return this._featureConfigHash;
  }

  get normalizerConfigHash(): string {
    if (!this._normalizerConfigHash) {
      this._normalizerConfigHash = sha256Canonical({
        normalizer: this.normalizer,
      });
    }
    return this._normalizerConfigHash;
  }

  get labelConfigHash(): string {
    if (!this._labelConfigHash) {
      this._labelConfigHash = sha256Canonical({
        label: this.label,
      });
    }
    return this._labelConfigHash;
  }

  /**
   * Computes deterministic dataset identity hash from content and parameters only.
   * Strictly excludes wall-clock creation timestamps (created_at_us) and random IDs.
   */
  computeDatasetIdentity(instrument: string, interval: string, horizon?: number, thresholdMultiplier?: number): string {
    const h = horizon ?? this.label.horizon;
    const k = thresholdMultiplier ?? this.label.threshold_multiplier;

    const payload = [
      this.source_data_version,
      this.feature_set_version,
      this.featureConfigHash,
      this.normalizerConfigHash,
      this.labelConfigHash,
      instrument,
      interval,
      h.toString(),
      k.toString(),
    ].join('||');

    return createHash('sha256').update(payload).digest('hex');
  }
}
