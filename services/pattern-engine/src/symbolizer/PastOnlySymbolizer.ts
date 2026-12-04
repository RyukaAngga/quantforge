import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import type { SymbolToken, MarketSymbol, SymbolizationStatus } from '../types.js';
import type { PatternEngineConfig } from '../config/PatternEngineConfig.js';

/**
 * PastOnlySymbolizer — Phase 4 System 1 bar discretizer.
 *
 * FROZEN MATHEMATICAL CONTRACT (phase_4_contract_reconciliation.md):
 *
 *   Log Return:
 *     r_t = ln(P_close,t / P_close,t-1)
 *
 *   Past-only sample mean (K past returns, excluding current r_t):
 *     r̄_past_(t,K) = (1/K) * Σ_{i=1..K} r_{t-i}
 *
 *   Past-only sample standard deviation:
 *     σ_past_(t,K) = sqrt( (1/(K-1)) * Σ_{i=1..K} (r_{t-i} - r̄_past)^2 )
 *
 *   Threshold:
 *     τ_t = k * σ_past_(t,K)   [default k = 0.5, K = 20]
 *
 *   Symbol assignment (deterministic; equality assigned to N):
 *     symbol(t) = U  if r_t > +τ_t
 *     symbol(t) = D  if r_t < -τ_t
 *     symbol(t) = N  if |r_t| ≤ τ_t
 *
 * LEAKAGE INVARIANTS:
 *   - r_t is STRICTLY EXCLUDED from computing σ_past_(t,K).
 *   - Warm-up: if t < K+1 (fewer than K prior returns), yields INSUFFICIENT_HISTORY.
 *   - Null symbol MUST break any downstream contiguous KMP sequence.
 *
 * CONTRACT INVARIANT (σ computation):
 *   Uses Welford's one-pass numerically stable running mean for accuracy.
 *   K-1 denominator → sample standard deviation (not population).
 */
export class PastOnlySymbolizer {
  private readonly k: number;
  private readonly K: number;
  /**
   * Circular buffer of past close prices.
   * Index 0 is the most recent closed price.
   * We need K+2 prices:
   *   closePrices[0]     = P_t  (current close, used only for r_t)
   *   closePrices[1]     = P_{t-1}
   *   ...
   *   closePrices[K]     = P_{t-K}
   *   closePrices[K+1]   = P_{t-K-1}  (needed to compute r_{t-K} = ln(P_{t-K}/P_{t-K-1}))
   *
   * Past returns for σ_past:
   *   r_{t-1} = ln(closePrices[1] / closePrices[2])
   *   ...
   *   r_{t-K} = ln(closePrices[K] / closePrices[K+1])
   *
   * Current return r_t = ln(closePrices[0] / closePrices[1])
   * r_t is EXCLUDED from σ_past.
   */
  private readonly closePrices: number[];
  private priceCount = 0;

  constructor(config: PatternEngineConfig) {
    this.k = config.threshold_multiplier;
    this.K = config.volatility_window;
    // K+2 prices: [0]=P_t (current), [1]=P_{t-1}, ..., [K]=P_{t-K}, [K+1]=P_{t-K-1}
    // This allows computing K past returns r_{t-1}..r_{t-K} strictly excluding r_t.
    this.closePrices = new Array<number>(this.K + 2).fill(0);
  }

  /**
   * Processes a single finalized candle and returns a SymbolToken.
   *
   * TEMPORAL RULE: Only one candle is consumed at a time.
   * The caller must feed candles in strict chronological order.
   */
  symbolize(candle: CanonicalCandleEvent): SymbolToken {
    const instrument = candle.instrument;
    const interval = candle.interval;
    const timestamp_us = candle.timestamps.event_time;
    const source_event_ids: string[] = [candle.event_id];

    // Parse close price from exact decimal string → float64
    const price_close = parseFloat(candle.close);
    if (!isFinite(price_close) || price_close <= 0) {
      return this._nullToken(
        'INVALID_INPUT',
        timestamp_us,
        price_close,
        null,
        null,
        instrument,
        interval,
        source_event_ids,
      );
    }

    // Shift new price into buffer
    this._shiftPrice(price_close);

    // Require K+2 prices total:
    //   closePrices[0] = P_t  (current, for r_t)
    //   closePrices[1..K] = K prior prices (for r_t and K-1 past returns)
    //   closePrices[K+1] = P_{t-K-1} (needed to compute r_{t-K}, the oldest past return)
    // First valid bar: the (K+2)-th candle processed.
    // Contract: "t < K+1" → INSUFFICIENT_HISTORY (bars 1..K+1 are warm-up).
    if (this.priceCount < this.K + 2) {
      // Not enough historical data
      return this._nullToken(
        'INSUFFICIENT_HISTORY',
        timestamp_us,
        price_close,
        null,
        null,
        instrument,
        interval,
        source_event_ids,
      );
    }

    // Compute current log return r_t = ln(P_t / P_{t-1})
    // closePrices[0] = P_t (current), closePrices[1] = P_{t-1}
    const p_curr = this.closePrices[0];
    const p_prev = this.closePrices[1];

    if (p_prev <= 0) {
      return this._nullToken(
        'INVALID_INPUT',
        timestamp_us,
        price_close,
        null,
        null,
        instrument,
        interval,
        source_event_ids,
      );
    }

    const log_return = Math.log(p_curr / p_prev);
    if (!isFinite(log_return)) {
      return this._nullToken(
        'INVALID_INPUT',
        timestamp_us,
        price_close,
        log_return,
        null,
        instrument,
        interval,
        source_event_ids,
      );
    }

    // Compute past-only volatility using K returns: r_{t-1}, r_{t-2}, ..., r_{t-K}
    // These are computed from closePrices[1..K+1] (strictly excluding P_t = closePrices[0])
    const pastReturns = this._computePastReturns();
    if (pastReturns === null) {
      return this._nullToken(
        'INVALID_INPUT',
        timestamp_us,
        price_close,
        log_return,
        null,
        instrument,
        interval,
        source_event_ids,
      );
    }

    const sigma_past = this._sampleStdDev(pastReturns);
    if (!isFinite(sigma_past)) {
      return this._nullToken(
        'INVALID_INPUT',
        timestamp_us,
        price_close,
        log_return,
        null,
        instrument,
        interval,
        source_event_ids,
      );
    }

    const threshold_past = this.k * sigma_past;

    // Classify — equality goes to N (deterministic, unambiguous)
    let symbol: MarketSymbol;
    if (log_return > threshold_past) {
      symbol = 'U';
    } else if (log_return < -threshold_past) {
      symbol = 'D';
    } else {
      symbol = 'N';
    }

    return {
      symbol,
      status: 'SYMBOLIZED' as SymbolizationStatus,
      timestamp_us,
      price_close,
      log_return,
      threshold_past,
      instrument,
      interval,
      source_event_ids,
    };
  }

  /**
   * Resets the symbolizer state (e.g. on instrument or partition boundary).
   */
  reset(): void {
    this.closePrices.fill(0);
    this.priceCount = 0;
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  /**
   * Shifts a new close price into closePrices[0] (most recent).
   * Older prices shift right. Buffer size = K+2.
   * Shift indices [K+1] down to [1]; then set [0] = new price.
   */
  private _shiftPrice(price: number): void {
    // Shift all prices right by one position (from high index to low)
    for (let i = this.K + 1; i > 0; i--) {
      this.closePrices[i] = this.closePrices[i - 1];
    }
    this.closePrices[0] = price;
    this.priceCount = Math.min(this.priceCount + 1, this.K + 3);
  }

  /**
   * Computes K past log-returns from closePrices[1..K+1].
   * TEMPORAL RULE: closePrices[0] (current P_t) is EXCLUDED.
   * Returns null if any price is non-positive or non-finite.
   */
  private _computePastReturns(): number[] | null {
    const returns: number[] = [];
    // returns[0] = r_{t-1} = ln(P_{t-1} / P_{t-2}) = ln(closePrices[1] / closePrices[2])
    for (let i = 1; i <= this.K; i++) {
      const p_a = this.closePrices[i];
      const p_b = this.closePrices[i + 1];
      if (p_b <= 0 || !isFinite(p_b) || p_a <= 0 || !isFinite(p_a)) {
        return null;
      }
      const r = Math.log(p_a / p_b);
      if (!isFinite(r)) return null;
      returns.push(r);
    }
    return returns;
  }

  /**
   * Sample standard deviation: sqrt( (1/(n-1)) * Σ(x_i - x̄)^2 )
   * Uses Welford's numerically stable two-pass algorithm.
   * n = K (default 20); K-1 denominator for unbiased sample std dev.
   */
  private _sampleStdDev(values: number[]): number {
    const n = values.length;
    if (n < 2) return NaN;

    // Compute mean
    let sum = 0;
    for (const v of values) sum += v;
    const mean = sum / n;

    // Compute sum of squared deviations
    let ssq = 0;
    for (const v of values) {
      const d = v - mean;
      ssq += d * d;
    }

    return Math.sqrt(ssq / (n - 1));
  }

  private _nullToken(
    status: Exclude<SymbolizationStatus, 'SYMBOLIZED'>,
    timestamp_us: number,
    price_close: number,
    log_return: number | null,
    threshold_past: number | null,
    instrument: string,
    interval: string,
    source_event_ids: string[],
  ): SymbolToken {
    return {
      symbol: null,
      status,
      timestamp_us,
      price_close,
      log_return,
      threshold_past,
      instrument,
      interval,
      source_event_ids,
    };
  }
}
