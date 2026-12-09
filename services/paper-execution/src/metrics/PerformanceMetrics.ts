/**
 * QuantForge Phase 6b — Deterministic Performance Metrics (§29, §30, §31).
 *
 * Contract references:
 *  - P6-R4  : Sortino MAR = 0.0, downside deviation sqrt(mean(min(R_t, 0)^2)), null guard (never Infinity).
 *  - P6-R13 : Max drawdown non-negative, NOT artificially clamped at 1 (equity < 0 => MDD > 1).
 *  - P6-R22, P6-R29 : Final candle-close MTM cumulative_return = (E_T - E_0) / E_0.
 *  - P6-R27 : Annualized Sharpe using sample standard deviation (N - 1 denominator) and sqrt(K).
 *  - P6-R28, P6-R53 : Trade metrics computed STRICTLY on CLOSED positions only.
 *  - P6-R32 : Net-PnL-based Profit Factor (null when |losses| === 0 or closed === 0).
 *  - P6-R33 : Zero completed candle-close observations => all time_series_metrics = null.
 *  - §29    : Annualization factor K derived dynamically from interval_us under 24/7/365 crypto calendar.
 */

import type {
  EquityObservation,
  PaperPosition,
  TimeSeriesMetrics,
  TradeMetrics,
} from '../types.js';

const CRYPTO_YEAR_US = 365 * 24 * 60 * 60 * 1_000_000; // 31,536,000,000,000 us
const ZERO_STD_TOLERANCE = 1e-12;

function normalizeZero(v: number): number {
  return Object.is(v, -0) ? 0 : v;
}

/**
 * Derives annualization periods per year K from interval_us under 24/7/365 crypto calendar (§29).
 *  - 1m  (60_000_000 us)     -> 525_600
 *  - 5m  (300_000_000 us)    -> 105_120
 *  - 15m (900_000_000 us)    -> 35_040
 *  - 1h  (3_600_000_000 us)  -> 8_760
 *  - 1d  (86_400_000_000 us) -> 365
 */
export function deriveCryptoPeriodsPerYear(intervalUs: number): number {
  if (!Number.isSafeInteger(intervalUs) || intervalUs <= 0) {
    throw new Error(
      `INVALID_INTERVAL_US: expected positive safe integer (received: ${String(intervalUs)})`,
    );
  }
  return CRYPTO_YEAR_US / intervalUs;
}

/**
 * Computes closed-trade-only metrics (§24, §29 / P6-R28, P6-R32, P6-R53).
 */
export function computeTradeMetrics(
  positions: readonly PaperPosition[],
): TradeMetrics {
  const closed = positions.filter((p) => p.exit_candle_index !== null);
  const n = closed.length;

  if (n === 0) {
    return {
      win_rate: null,
      profit_factor: null,
      gross_pnl_usdt: 0,
      net_pnl_usdt: 0,
      total_fees_usdt: 0,
      avg_net_return_bps: 0,
    };
  }

  let wins = 0;
  let gainsNet = 0.0;
  let lossesNet = 0.0;
  let grossPnlSum = 0.0;
  let netPnlSum = 0.0;
  let totalFeesSum = 0.0;
  let netReturnSum = 0.0;

  for (const p of closed) {
    const gross = p.gross_pnl as number;
    const net = p.net_pnl as number;
    const ret = p.net_return as number;
    const exitFee = p.exit_fee as number;

    grossPnlSum += gross;
    netPnlSum += net;
    totalFeesSum += p.entry_fee + exitFee;
    netReturnSum += ret;

    if (net > 0) {
      wins++;
      gainsNet += net;
    } else if (net < 0) {
      lossesNet += net;
    }
  }

  const absLosses = Math.abs(lossesNet);
  const profitFactor = absLosses === 0 ? null : normalizeZero(gainsNet / absLosses);

  return {
    win_rate: normalizeZero(wins / n),
    profit_factor: profitFactor,
    gross_pnl_usdt: normalizeZero(grossPnlSum),
    net_pnl_usdt: normalizeZero(netPnlSum),
    total_fees_usdt: normalizeZero(totalFeesSum),
    avg_net_return_bps: normalizeZero((netReturnSum / n) * 10_000),
  };
}

/**
 * Computes time-series metrics over completed candle-close equity observations (§29, §30, §31).
 *
 * F-13 Non-Finite Equity Policy:
 *  - During live simulation, `computeEquityObservation` throws fatal `NON_FINITE_EQUITY` before any
 *    non-finite observation can be emitted.
 *  - When `computeTimeSeriesMetrics` receives an externally constructed series containing any
 *    non-finite `equity_usdt` (`NaN`, `+Infinity`, `-Infinity`):
 *      1. Path-dependent `max_drawdown` evaluates to `null`.
 *      2. `cumulative_return` evaluates to `null` if final `equity_usdt` or `initialEquityUsdt` is non-finite / `<= 0`.
 *      3. `annualized_sharpe` and `annualized_sortino` evaluate to `null` (corrupted equity path never
 *         yields `NaN`, `±Infinity`, or misleading risk-adjusted ratios).
 */
export function computeTimeSeriesMetrics(
  equityCurve: readonly EquityObservation[],
  initialEquityUsdt: number,
  intervalUs: number,
): TimeSeriesMetrics {
  // Zero-observation boundary guard (P6-R33)
  if (equityCurve.length === 0) {
    return {
      cumulative_return: null,
      max_drawdown: null,
      annualized_sharpe: null,
      annualized_sortino: null,
    };
  }

  // Cumulative MTM return at final completed candle close (P6-R22, P6-R29)
  const finalEquity = equityCurve[equityCurve.length - 1].equity_usdt;
  const cumulativeReturn =
    Number.isFinite(finalEquity) && Number.isFinite(initialEquityUsdt) && initialEquityUsdt > 0
      ? normalizeZero((finalEquity - initialEquityUsdt) / initialEquityUsdt)
      : null;

  // Maximum Drawdown (P6-R13, P6-R33, F-13): peak_t = max(E_0, E_1, ..., E_t), NOT clamped at 1
  let peak = initialEquityUsdt;
  let maxDrawdown = 0.0;
  let allFinite = Number.isFinite(initialEquityUsdt) && initialEquityUsdt > 0;
  for (const obs of equityCurve) {
    if (!Number.isFinite(obs.equity_usdt)) {
      allFinite = false;
      break;
    }
    if (obs.equity_usdt > peak) {
      peak = obs.equity_usdt;
    }
    const dd = (peak - obs.equity_usdt) / peak;
    if (dd > maxDrawdown) {
      maxDrawdown = dd;
    }
  }
  const finalMdd = allFinite ? normalizeZero(Math.max(0, maxDrawdown)) : null;

  // Collect valid gap-protected periodic returns (P6-R16, P6-R46)
  const validReturns: number[] = [];
  for (const obs of equityCurve) {
    if (obs.periodic_return !== null && Number.isFinite(obs.periodic_return)) {
      validReturns.push(obs.periodic_return);
    }
  }

  const nValid = validReturns.length;
  if (!allFinite || nValid < 2) {
    return {
      cumulative_return: cumulativeReturn,
      max_drawdown: finalMdd,
      annualized_sharpe: null,
      annualized_sortino: null,
    };
  }

  let sumR = 0.0;
  for (let i = 0; i < nValid; i++) {
    sumR += validReturns[i];
  }
  const meanR = sumR / nValid;

  let sqDiffSum = 0.0;
  let downsideSqSum = 0.0;
  for (let i = 0; i < nValid; i++) {
    const r = validReturns[i];
    const diff = r - meanR;
    sqDiffSum += diff * diff;
    if (r < 0) {
      downsideSqSum += r * r;
    }
  }

  const sqrtK = Math.sqrt(deriveCryptoPeriodsPerYear(intervalUs));

  // Sample standard deviation (N - 1 denominator) for Sharpe (P6-R27)
  const sampleStd = Math.sqrt(sqDiffSum / (nValid - 1));
  const annualizedSharpe =
    Number.isFinite(sampleStd) && sampleStd >= ZERO_STD_TOLERANCE
      ? normalizeZero((meanR / sampleStd) * sqrtK)
      : null;

  // Sortino with MAR = 0.0 and sqrt(1 / T_valid * sum(min(R_t, 0)^2)) (P6-R4)
  const downsideDev = Math.sqrt(downsideSqSum / nValid);
  const annualizedSortino =
    Number.isFinite(downsideDev) && downsideDev >= ZERO_STD_TOLERANCE
      ? normalizeZero((meanR / downsideDev) * sqrtK)
      : null;

  return {
    cumulative_return: cumulativeReturn,
    max_drawdown: finalMdd,
    annualized_sharpe: annualizedSharpe,
    annualized_sortino: annualizedSortino,
  };
}
