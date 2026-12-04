import { CanonicalCandleEvent } from '@quantforge/event-schema';
import { LabelConfig, TargetLabels } from '../types.js';

export class TargetLabelBuilder {
  private readonly config: LabelConfig;

  constructor(config: LabelConfig) {
    this.config = config;
  }

  /**
   * Computes past-only volatility sigma^past_{t, K} strictly over historical returns r_{t-1} ... r_{t-K}.
   * Strictly excludes current return r_t and all future data.
   *
   * @param candles Full array of closed candles
   * @param targetIndex Index t of the current candle
   * @param window K window size (default 20)
   */
  computePastClassificationVolatility(
    candles: CanonicalCandleEvent[],
    targetIndex: number,
    window: number = this.config.classification_volatility_window
  ): number | null {
    // Need K past returns prior to t: r_{t-1} = ln(close_{t-1}/close_{t-2}) down to r_{t-K} = ln(close_{t-K}/close_{t-K-1})
    // Therefore, we need candle at index targetIndex - K - 1 to exist.
    if (targetIndex < window + 1) {
      return null;
    }

    const pastReturns: number[] = [];
    for (let i = 1; i <= window; i++) {
      const idxCurr = targetIndex - i;
      const idxPrev = targetIndex - i - 1;
      const cCurr = Number.parseFloat(candles[idxCurr].close);
      const cPrev = Number.parseFloat(candles[idxPrev].close);

      if (cCurr > 0 && cPrev > 0) {
        pastReturns.push(Math.log(cCurr / cPrev));
      } else {
        return null;
      }
    }

    if (pastReturns.length !== window || window <= 1) {
      return null;
    }

    const meanPast = pastReturns.reduce((acc, v) => acc + v, 0) / window;
    const sumSqDiff = pastReturns.reduce((acc, v) => acc + (v - meanPast) ** 2, 0);
    // Exact sample standard deviation using (K - 1) divisor
    const sampleVariance = sumSqDiff / (window - 1);
    return Math.sqrt(sampleVariance);
  }

  /**
   * Computes forward continuous log return target y_{t, H} and 3-class target L_{t, H}
   * for the candle at targetIndex.
   *
   * @param candles Array of closed candles
   * @param targetIndex Index t
   * @param horizon Target horizon H (defaults to configured horizon, e.g. 5)
   */
  buildLabels(
    candles: CanonicalCandleEvent[],
    targetIndex: number,
    horizon: number = this.config.horizon
  ): TargetLabels {
    if (targetIndex < 0 || targetIndex >= candles.length) {
      return {
        target_continuous: null,
        target_class: null,
        classification_volatility_past: null,
      };
    }

    const futureIndex = targetIndex + horizon;
    let targetContinuous: number | null = null;

    if (futureIndex < candles.length) {
      const closeT = Number.parseFloat(candles[targetIndex].close);
      const closeFuture = Number.parseFloat(candles[futureIndex].close);
      if (closeT > 0 && closeFuture > 0) {
        targetContinuous = Math.log(closeFuture / closeT);
      }
    }

    const sigmaPast = this.computePastClassificationVolatility(candles, targetIndex);

    let targetClass: number | null = null;
    if (targetContinuous !== null && sigmaPast !== null && sigmaPast > 0) {
      const threshold = this.config.threshold_multiplier * sigmaPast;
      if (targetContinuous > threshold) {
        targetClass = 1;
      } else if (targetContinuous < -threshold) {
        targetClass = -1;
      } else {
        targetClass = 0;
      }
    }

    return {
      target_continuous: targetContinuous,
      target_class: targetClass,
      classification_volatility_past: sigmaPast,
    };
  }
}
