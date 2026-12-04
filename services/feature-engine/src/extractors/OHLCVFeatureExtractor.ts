import { CanonicalCandleEvent } from '@quantforge/event-schema';
import { OHLCVConfig, OHLCVFeatures } from '../types.js';

export class OHLCVFeatureExtractor {
  private readonly config: OHLCVConfig;

  constructor(config: OHLCVConfig) {
    this.config = config;
  }

  /**
   * Extracts all OHLCV features for the candle at index `targetIndex`
   * given a chronological historical array of finalized candles.
   *
   * @param candles Chronologically ordered array of finalized candles ending at or including targetIndex
   * @param targetIndex Index of the candle to extract features for (defaults to last candle)
   */
  extract(candles: CanonicalCandleEvent[], targetIndex: number = candles.length - 1): OHLCVFeatures {
    if (candles.length === 0 || targetIndex < 0 || targetIndex >= candles.length) {
      return {
        log_return: null,
        relative_range: null,
        relative_body: null,
        relative_upper_wick: null,
        relative_lower_wick: null,
        volume_ratio: null,
        rolling_volatility: null,
        momentum: null,
      };
    }

    const currentCandle = candles[targetIndex];
    const open = Number.parseFloat(currentCandle.open);
    const high = Number.parseFloat(currentCandle.high);
    const low = Number.parseFloat(currentCandle.low);
    const close = Number.parseFloat(currentCandle.close);
    const volume = Number.parseFloat(currentCandle.volume);

    // 1. Log Return r_t = ln(close_t / close_{t-1})
    let logReturn: number | null = null;
    if (targetIndex >= 1) {
      const prevClose = Number.parseFloat(candles[targetIndex - 1].close);
      if (close > 0 && prevClose > 0) {
        logReturn = Math.log(close / prevClose);
      }
    }

    // 2. Relative Range = (high - low) / close
    const relativeRange = close > 0 ? (high - low) / close : null;

    // 3. Relative Body = (close - open) / close
    const relativeBody = close > 0 ? (close - open) / close : null;

    // 4. Relative Upper Wick = (high - max(open, close)) / close
    const relativeUpperWick = close > 0 ? (high - Math.max(open, close)) / close : null;

    // 5. Relative Lower Wick = (min(open, close) - low) / close
    const relativeLowerWick = close > 0 ? (Math.min(open, close) - low) / close : null;

    // 6. Volume Ratio = volume_t / mean(volume_{t-K} ... volume_{t-1})
    let volumeRatio: number | null = null;
    const vWindow = this.config.volume_ratio_window;
    if (targetIndex >= vWindow) {
      let sumVol = 0;
      let validCount = 0;
      for (let i = 1; i <= vWindow; i++) {
        const v = Number.parseFloat(candles[targetIndex - i].volume);
        if (!Number.isNaN(v)) {
          sumVol += v;
          validCount++;
        }
      }
      if (validCount === vWindow) {
        const meanVol = sumVol / vWindow;
        if (meanVol > 0) {
          volumeRatio = volume / meanVol;
        }
      }
    }

    // 7. Rolling Volatility = sample standard deviation of contemporaneous K returns:
    // sigma_t = sqrt( (1 / (K - 1)) * sum_{i=0}^{K-1} (r_{t-i} - mean_r)^2 )
    let rollingVolatility: number | null = null;
    const volWindow = this.config.volatility_window;
    if (targetIndex >= volWindow) {
      const returns: number[] = [];
      let allValid = true;

      for (let i = 0; i < volWindow; i++) {
        const idx = targetIndex - i;
        const cCurr = Number.parseFloat(candles[idx].close);
        const cPrev = Number.parseFloat(candles[idx - 1].close);
        if (cCurr > 0 && cPrev > 0) {
          returns.push(Math.log(cCurr / cPrev));
        } else {
          allValid = false;
          break;
        }
      }

      if (allValid && returns.length === volWindow && volWindow > 1) {
        const meanR = returns.reduce((acc, val) => acc + val, 0) / volWindow;
        const sumSqDiff = returns.reduce((acc, val) => acc + (val - meanR) ** 2, 0);
        // Exact sample standard deviation using sample variance with (K - 1) denominator
        const sampleVariance = sumSqDiff / (volWindow - 1);
        rollingVolatility = Math.sqrt(sampleVariance);
      }
    }

    // 8. Momentum = (close_t - close_{t-K}) / close_{t-K}
    let momentum: number | null = null;
    const momWindow = this.config.momentum_window;
    if (targetIndex >= momWindow) {
      const pastClose = Number.parseFloat(candles[targetIndex - momWindow].close);
      if (pastClose > 0) {
        momentum = (close - pastClose) / pastClose;
      }
    }

    return {
      log_return: logReturn,
      relative_range: relativeRange,
      relative_body: relativeBody,
      relative_upper_wick: relativeUpperWick,
      relative_lower_wick: relativeLowerWick,
      volume_ratio: volumeRatio,
      rolling_volatility: rollingVolatility,
      momentum: momentum,
    };
  }
}
