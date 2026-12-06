import { describe, it, expect } from 'vitest';
import { FeatureEngine } from '../../services/feature-engine/src/pipeline/FeatureEngine.js';
import { OHLCVFeatureExtractor } from '../../services/feature-engine/src/extractors/OHLCVFeatureExtractor.js';
import { TradeFeatureExtractor } from '../../services/feature-engine/src/extractors/TradeFeatureExtractor.js';
import type { CanonicalCandleEvent } from '../../packages/event-schema/src/candle.js';
import type { FeatureVector } from '../../services/feature-engine/src/types.js';
import { sha256Canonical } from '../../services/statistical-engine/src/utils/CanonicalSerializer.js';
import { ReferencePastOnlyZScoreNormalizer } from './reference/ReferencePastOnlyZScoreNormalizer.js';

const INTERVAL_US = 60_000_000;
const BASE_TS = 1_700_000_000_000_000;

function makeMockCandlesWithGaps(count: number, seed: number): CanonicalCandleEvent[] {
  let state = seed >>> 0;
  const rng = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const candles: CanonicalCandleEvent[] = new Array(count);
  let price = 42_000;
  let tsOffset = 0;

  for (let i = 0; i < count; i++) {
    // Inject multiple realistic multi-minute gaps (before and after W=1440 warm-up)
    if (i === 500 || i === 1800 || i === 3500) {
      tsOffset += 15 * INTERVAL_US;
    }
    const start = BASE_TS + i * INTERVAL_US + tsOffset;
    const end = start + INTERVAL_US;
    const ret = (rng() - 0.5) * 0.006;
    const open = price;
    const close = Math.max(100, open * Math.exp(ret));
    price = close;
    const zeroVol = i === 2200 || i === 4100;
    const vol = zeroVol ? 0 : +(1 + rng() * 50).toFixed(4);
    const tc = zeroVol ? 0 : Math.floor(1 + rng() * 100);

    candles[i] = {
      event_id: `fe_eq_${i}`,
      event_type: 'CANDLE',
      provider: 'mock',
      instrument: 'BTC/USDT',
      interval: '1m',
      start_time: start,
      end_time: end,
      open: open.toFixed(4),
      high: (Math.max(open, close) * (1 + rng() * 0.002)).toFixed(4),
      low: (Math.min(open, close) * (1 - rng() * 0.002)).toFixed(4),
      close: close.toFixed(4),
      volume: vol.toString(),
      quote_volume: (vol * close).toFixed(4),
      trade_count: tc,
      is_closed: true,
      is_synthetic: true,
      timestamps: { event_time: end, receive_time: end + 50, process_time: end + 100 },
    };
  }
  return candles;
}

function runReferenceFeatureVectors(
  engine: FeatureEngine,
  candles: CanonicalCandleEvent[],
): FeatureVector[] {
  const ohlcvExt = new OHLCVFeatureExtractor(engine.config.ohlcv);
  const tradeExt = new TradeFeatureExtractor();
  const refNorm = new ReferencePastOnlyZScoreNormalizer(engine.config.normalizer);
  const out: FeatureVector[] = [];

  for (let t = 0; t < candles.length; t++) {
    const candle = candles[t];
    const ohlcv = ohlcvExt.extract(candles, t);
    const trade = tradeExt.extract(candle);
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
    const { normalized, statuses } = refNorm.normalizeRecord(rawFeatures);
    const timestampUs = candle.timestamps.event_time;
    out.push({
      feature_set_id: `feat_${candle.provider}_${candle.instrument}_${candle.interval}_${timestampUs}`,
      provider: candle.provider,
      instrument: candle.instrument,
      interval: candle.interval,
      timestamp_us: timestampUs,
      timestamps: candle.timestamps,
      source_event_ids: [candle.event_id],
      feature_set_version: engine.config.feature_set_version,
      config_hash: engine.config.featureConfigHash,
      raw_features: rawFeatures,
      normalized_features: normalized,
      normalization_statuses: statuses,
    });
  }
  return out;
}

describe('Phase 4.1 A2(c) — Full FeatureEngine Bit-Identical Equivalence (5000 bars with gaps)', () => {
  it('produces identical canonical SHA-256 across all 5000 FeatureVectors vs frozen oracle normalizer', () => {
    const candles = makeMockCandlesWithGaps(5000, 4141);
    const engine = new FeatureEngine();

    const actual = engine.generateFeatureVectors(candles);
    const expected = runReferenceFeatureVectors(engine, candles);

    expect(actual.featureVectors.length).toBe(5000);
    expect(actual.inconsistentVolumeIndices.size).toBe(0);
    expect(sha256Canonical(actual.featureVectors)).toBe(sha256Canonical(expected));
  }, 60_000);
});
