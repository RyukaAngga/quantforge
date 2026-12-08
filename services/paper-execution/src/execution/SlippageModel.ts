/**
 * QuantForge Phase 6b — Decision-Locked Slippage & Volatility Model (§12, §13).
 *
 * Contract references:
 *  - P6-R17 : Volatility component sigma_slippage = sigma_i locked at decision candle i,
 *             reused identically for both entry and exit fills.
 *  - P6-R39 : Runtime slippage bounds 0 <= C < 1.0 and strict price positivity P > 0
 *             (no silent clamping; throws explicit deterministic errors).
 *  - P6-R64 : Phase 6 execution-specific past-only rolling sample std (K - 1 denominator)
 *             over log returns r_t = ln(close[t] / close[t-1]) for t in {i-K .. i-1};
 *             < K past candles falls back to 0.0; non-finite return throws INVALID_VOLATILITY_INPUT.
 */

import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import type { SignalDirection } from '@quantforge/signal-engine';
import type { ExecutionConfig, FillActionType } from '../types.js';

function parsePositivePrice(raw: string, label: string): number {
  const val = Number.parseFloat(raw);
  if (!Number.isFinite(val) || val <= 0) {
    throw new Error(
      `INVALID_PRICE: ${label} must be finite and > 0 (received: "${raw}")`,
    );
  }
  return val;
}

/**
 * Computes Phase 6 decision-locked execution volatility sigma_i at decision candle i (P6-R64).
 *
 * Strictly past-only: uses returns r_t = ln(close[t] / close[t - 1]) for t in {i - K .. i - 1}.
 * Note: requires close[i - K - 1] through close[i - 1], so K past returns require i >= K + 1
 * (at least K + 1 prior candles with indices 0 .. i - 1). If fewer than K past returns exist,
 * returns 0.0 without rejecting the signal.
 */
export function computeDecisionLockedVolatility(
  candles: readonly CanonicalCandleEvent[],
  decisionCandleIndex: number,
  volatilityWindow: number,
): number {
  if (!Number.isSafeInteger(volatilityWindow) || volatilityWindow < 2) {
    throw new Error(
      `INVALID_VOLATILITY_WINDOW: expected safe integer >= 2 (received: ${String(volatilityWindow)})`,
    );
  }
  if (!Number.isSafeInteger(decisionCandleIndex) || decisionCandleIndex < 0) {
    throw new Error(
      `INVALID_DECISION_CANDLE_INDEX: expected non-negative safe integer (received: ${String(decisionCandleIndex)})`,
    );
  }

  // Returns t = i-K .. i-1 require close[t-1] starting at i-K-1 >= 0 -> i >= K + 1
  if (decisionCandleIndex < volatilityWindow + 1) {
    return 0.0;
  }

  const startT = decisionCandleIndex - volatilityWindow;
  const returns = new Float64Array(volatilityWindow);
  let sum = 0.0;

  for (let idx = 0; idx < volatilityWindow; idx++) {
    const t = startT + idx;
    const prevRaw = candles[t - 1]?.close;
    const currRaw = candles[t]?.close;
    const prevClose = Number.parseFloat(prevRaw ?? '');
    const currClose = Number.parseFloat(currRaw ?? '');

    if (
      !Number.isFinite(prevClose) ||
      prevClose <= 0 ||
      !Number.isFinite(currClose) ||
      currClose <= 0
    ) {
      throw new Error(
        `INVALID_VOLATILITY_INPUT: non-finite or non-positive close price at candle ${t - 1}/${t}`,
      );
    }

    const r = Math.log(currClose / prevClose);
    if (!Number.isFinite(r)) {
      throw new Error(
        `INVALID_VOLATILITY_INPUT: non-finite log-return computed at candle ${t}`,
      );
    }
    returns[idx] = r;
    sum += r;
  }

  const mean = sum / volatilityWindow;
  let sqSum = 0.0;
  for (let idx = 0; idx < volatilityWindow; idx++) {
    const d = returns[idx] - mean;
    sqSum += d * d;
  }

  const sigma = Math.sqrt(sqSum / (volatilityWindow - 1));
  if (!Number.isFinite(sigma) || sigma < 0) {
    throw new Error(
      `INVALID_VOLATILITY_INPUT: computed non-finite volatility (${String(sigma)})`,
    );
  }
  return sigma;
}

/**
 * Computes effective slippage rate C_slippage and enforces strict runtime bounds 0 <= C < 1.0 (P6-R39).
 */
export function computeSlippageRate(
  config: ExecutionConfig,
  lockedSigma: number,
): number {
  if (typeof lockedSigma !== 'number' || !Number.isFinite(lockedSigma) || lockedSigma < 0) {
    throw new Error(
      `INVALID_VOLATILITY_INPUT: lockedSigma must be finite and >= 0 (received: ${String(lockedSigma)})`,
    );
  }

  let rate: number;
  if (config.slippage_model === 'FIXED_BPS') {
    rate = config.fixed_slippage_bps / 10_000;
  } else {
    rate = config.spread_bps / 20_000 + config.volatility_multiplier * lockedSigma;
  }

  if (!Number.isFinite(rate) || rate < 0 || rate >= 1.0) {
    throw new Error(
      `SLIPPAGE_BOUNDS_VIOLATION: slippage rate ${String(rate)} violates 0 <= C < 1.0`,
    );
  }

  return Object.is(rate, -0) ? 0 : rate;
}

/**
 * Applies adverse execution slippage to a strictly positive base market price (§12 / P6-R39).
 *
 *  - LONG_HYPOTHESIS  ENTRY : base * (1 + C)
 *  - LONG_HYPOTHESIS  EXIT  : base * (1 - C)
 *  - SHORT_HYPOTHESIS ENTRY : base * (1 - C)
 *  - SHORT_HYPOTHESIS EXIT  : base * (1 + C)
 */
export function applySlippage(
  basePrice: number,
  direction: SignalDirection,
  action: FillActionType,
  slippageRate: number,
): number {
  if (typeof basePrice !== 'number' || !Number.isFinite(basePrice) || basePrice <= 0) {
    throw new Error(
      `PRICE_POSITIVITY_VIOLATION: basePrice must be finite and > 0 (received: ${String(basePrice)})`,
    );
  }
  if (
    typeof slippageRate !== 'number' ||
    !Number.isFinite(slippageRate) ||
    slippageRate < 0 ||
    slippageRate >= 1.0
  ) {
    throw new Error(
      `SLIPPAGE_BOUNDS_VIOLATION: slippageRate must satisfy 0 <= C < 1.0 (received: ${String(slippageRate)})`,
    );
  }

  const isAdverseUp =
    (direction === 'LONG_HYPOTHESIS' && action === 'ENTRY') ||
    (direction === 'SHORT_HYPOTHESIS' && action === 'EXIT');
  const fillPrice = isAdverseUp
    ? basePrice * (1.0 + slippageRate)
    : basePrice * (1.0 - slippageRate);

  if (!Number.isFinite(fillPrice) || fillPrice <= 0) {
    throw new Error(
      `PRICE_POSITIVITY_VIOLATION: computed fillPrice (${String(fillPrice)}) must be finite and > 0`,
    );
  }
  return fillPrice;
}

export function parseCandleOpenPrice(candle: CanonicalCandleEvent, candleIndex: number): number {
  return parsePositivePrice(candle.open, `candle[${candleIndex}].open`);
}

export function parseCandleClosePrice(candle: CanonicalCandleEvent, candleIndex: number): number {
  return parsePositivePrice(candle.close, `candle[${candleIndex}].close`);
}
