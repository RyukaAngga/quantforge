import { CanonicalCandleEvent, CanonicalTradeEvent } from '@quantforge/event-schema';
import {
  FeatureEngineConfigOptions,
  FeatureVector,
  DatasetMetadata,
  DatasetExport,
  TargetLabels,
} from '../types.js';
import { FeatureEngineConfig } from '../config/FeatureEngineConfig.js';
import { OHLCVFeatureExtractor } from '../extractors/OHLCVFeatureExtractor.js';
import { TradeFeatureExtractor } from '../extractors/TradeFeatureExtractor.js';
import { PastOnlyZScoreNormalizer } from '../normalizer/PastOnlyZScoreNormalizer.js';
import { TargetLabelBuilder } from '../labels/TargetLabelBuilder.js';
import { PurgingEmbargoSplitter } from '../labels/PurgingEmbargoSplitter.js';

export class FeatureEngine {
  readonly config: FeatureEngineConfig;
  private readonly ohlcvExtractor: OHLCVFeatureExtractor;
  private readonly tradeExtractor: TradeFeatureExtractor;
  private readonly targetBuilder: TargetLabelBuilder;
  private readonly splitter: PurgingEmbargoSplitter;

  constructor(options?: FeatureEngineConfigOptions) {
    this.config = new FeatureEngineConfig(options);
    this.ohlcvExtractor = new OHLCVFeatureExtractor(this.config.ohlcv);
    this.tradeExtractor = new TradeFeatureExtractor();
    this.targetBuilder = new TargetLabelBuilder(this.config.label);
    this.splitter = new PurgingEmbargoSplitter(this.config.split, this.config.label.horizon);
  }

  /**
   * Generates sequential FeatureVectors from an array of finalized closed candles.
   *
   * @param candles Chronological array of closed CanonicalCandleEvents
   * @param candidateTrades Optional pool of trades to derive volume breakdown
   */
  generateFeatureVectors(
    candles: CanonicalCandleEvent[],
    candidateTrades?: CanonicalTradeEvent[]
  ): { featureVectors: FeatureVector[]; inconsistentVolumeIndices: Set<number> } {
    const normalizer = new PastOnlyZScoreNormalizer(this.config.normalizer);
    const featureVectors: FeatureVector[] = [];
    const inconsistentVolumeIndices = new Set<number>();

    for (let t = 0; t < candles.length; t++) {
      const candle = candles[t];
      if (!candle.is_closed) {
        throw new Error(
          `FeatureEngine: candle at index ${t} is not finalized (is_closed === false). Only closed candles are permitted.`
        );
      }

      // 1. Extract OHLCV features using candle history [0..t]
      const ohlcv = this.ohlcvExtractor.extract(candles, t);

      // 2. Extract Trade features
      const trade = this.tradeExtractor.extract(candle, candidateTrades);
      if (!trade.is_volume_consistent) {
        inconsistentVolumeIndices.add(t);
      }

      // 3. Assemble raw feature dictionary
      const rawFeatures: Record<string, number | null> = {
        log_return: ohlcv.log_return,
        relative_range: ohlcv.relative_range,
        relative_body: ohlcv.relative_body,
        relative_upper_wick: ohlcv.relative_upper_wick,
        relative_lower_wick: ohlcv.relative_lower_wick,
        volume_ratio: ohlcv.volume_ratio,
        rolling_volatility: ohlcv.rolling_volatility,
        momentum: ohlcv.momentum,
        trade_count: trade.trade_count,
        buy_volume_ratio: trade.buy_volume_ratio,
        volume_imbalance: trade.volume_imbalance,
        average_trade_size: trade.average_trade_size,
        vwap: trade.vwap,
        vwap_deviation: trade.vwap_deviation,
      };

      // 4. Past-only rolling Z-score normalization
      const { normalized, statuses } = normalizer.normalizeRecord(rawFeatures);

      // 5. Construct canonical FeatureVector
      const timestampUs = candle.timestamps.event_time; // Finalized candle end_time
      const featureSetId = `feat_${candle.provider}_${candle.instrument}_${candle.interval}_${timestampUs}`;

      const fv: FeatureVector = {
        feature_set_id: featureSetId,
        provider: candle.provider,
        instrument: candle.instrument,
        interval: candle.interval,
        timestamp_us: timestampUs,
        timestamps: candle.timestamps,
        source_event_ids: [candle.event_id],
        feature_set_version: this.config.feature_set_version,
        config_hash: this.config.featureConfigHash,
        raw_features: rawFeatures,
        normalized_features: normalized,
        normalization_statuses: statuses,
      };

      featureVectors.push(fv);
    }

    return { featureVectors, inconsistentVolumeIndices };
  }

  /**
   * Generates target regression and classification labels for all candles.
   */
  generateLabels(candles: CanonicalCandleEvent[]): TargetLabels[] {
    const labels: TargetLabels[] = [];
    for (let t = 0; t < candles.length; t++) {
      labels.push(this.targetBuilder.buildLabels(candles, t));
    }
    return labels;
  }

  /**
   * Full end-to-end dataset generation pipeline.
   *
   * @param candles Chronological array of closed CanonicalCandleEvents
   * @param candidateTrades Optional pool of trades
   * @param created_at_us Operational creation timestamp (optional, defaults to 0)
   */
  generateDataset(
    candles: CanonicalCandleEvent[],
    candidateTrades?: CanonicalTradeEvent[],
    created_at_us: number = 0
  ): DatasetExport {
    if (candles.length === 0) {
      throw new Error('FeatureEngine: cannot generate dataset from empty candle list.');
    }

    const firstCandle = candles[0];
    const provider = firstCandle.provider;
    const instrument = firstCandle.instrument;
    const interval = firstCandle.interval;

    // 1. Generate FeatureVectors
    const { featureVectors, inconsistentVolumeIndices } = this.generateFeatureVectors(
      candles,
      candidateTrades
    );

    // 2. Generate Labels
    const labels = this.generateLabels(candles);

    // 3. Process splits, purging, and embargo
    const rows = this.splitter.processDatasetRows(candles, featureVectors, labels);

    // 4. Tag inconsistent volume rows
    for (const idx of inconsistentVolumeIndices) {
      if (idx < rows.length && rows[idx].exclusion_reason === null) {
        rows[idx].exclusion_reason = 'INCONSISTENT_VOLUME';
        rows[idx].is_ml_ready = false;
      }
    }

    // 5. Compute deterministic dataset identity
    const datasetIdentity = this.config.computeDatasetIdentity(instrument, interval);
    const datasetId = `ds_${provider}_${instrument}_${interval}_${datasetIdentity.slice(0, 16)}`;

    // 6. Aggregate metadata statistics
    let mlReadyCount = 0;
    let trainCount = 0;
    let valCount = 0;
    let testCount = 0;
    let purgedCount = 0;
    let embargoedCount = 0;
    let insufficientHistoryCount = 0;
    let missingTargetCount = 0;
    let inconsistentVolumeCount = 0;
    let invalidFeatureCount = 0;

    for (const row of rows) {
      if (row.is_ml_ready) {
        mlReadyCount++;
        if (row.split_type === 'TRAIN') trainCount++;
        else if (row.split_type === 'VALIDATION') valCount++;
        else if (row.split_type === 'TEST') testCount++;
      }

      if (row.exclusion_reason === 'PURGED') purgedCount++;
      else if (row.exclusion_reason === 'EMBARGOED') embargoedCount++;
      else if (row.exclusion_reason === 'INSUFFICIENT_HISTORY' || row.exclusion_reason === 'WARMUP') {
        insufficientHistoryCount++;
      } else if (row.exclusion_reason === 'MISSING_TARGET') missingTargetCount++;
      else if (row.exclusion_reason === 'INCONSISTENT_VOLUME') inconsistentVolumeCount++;
      else if (row.exclusion_reason === 'INVALID_FEATURE') invalidFeatureCount++;
    }

    const metadata: DatasetMetadata = {
      dataset_id: datasetId,
      dataset_identity: datasetIdentity,
      source_data_version: this.config.source_data_version,
      feature_set_version: this.config.feature_set_version,
      feature_config_hash: this.config.featureConfigHash,
      normalizer_config_hash: this.config.normalizerConfigHash,
      label_config_hash: this.config.labelConfigHash,
      provider,
      instrument,
      interval,
      horizon: this.config.label.horizon,
      threshold_multiplier: this.config.label.threshold_multiplier,
      total_rows: rows.length,
      ml_ready_rows: mlReadyCount,
      train_rows: trainCount,
      validation_rows: valCount,
      test_rows: testCount,
      purged_rows: purgedCount,
      embargoed_rows: embargoedCount,
      insufficient_history_rows: insufficientHistoryCount,
      missing_target_rows: missingTargetCount,
      inconsistent_volume_rows: inconsistentVolumeCount,
      invalid_feature_rows: invalidFeatureCount,
      created_at_us,
    };

    return {
      metadata,
      rows,
    };
  }
}
