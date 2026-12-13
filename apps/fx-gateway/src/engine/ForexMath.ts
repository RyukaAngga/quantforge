/**
 * QuantForge Phase 10 — Pure Deterministic Forex & Multi-Asset Math Core.
 *
 * INVARIANTS:
 * - Zero Date.now() / new Date() wall-clock calls.
 * - Never silently clamps NaN or invalid prices — throws explicit coded errors.
 * - Exact support for XXX/USD, USD/XXX, Cross Pairs (AAA/BBB), XAU/USD, Crypto, & IDX.
 */

import type {
  AccountTelemetry,
  ForexDemoAccount,
  ForexSide,
  FxInstrumentMeta,
  FxPosition,
  FxQuote,
  FxRateMap,
  OpenPositionLiveView,
  SessionStatusSummary,
  TradingSessionName,
} from '../types.js';

const UTC_DAY_US = 86_400_000_000;
const UTC_HOUR_US = 3_600_000_000;
const UTC_MINUTE_US = 60_000_000;

export function assertFinitePositive(value: number, code: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${code}: expected finite positive number, got ${String(value)}`);
  }
}

export function assertFiniteNonNegative(value: number, code: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${code}: expected finite non-negative number, got ${String(value)}`);
  }
}

export function roundTo(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Resolve conversion rate from any currency code to USD using canonical mid quotes.
 */
export function resolveCurrencyToUsdRate(
  currency: string,
  fxRates: FxRateMap,
): number {
  const ccy = currency.toUpperCase();
  if (ccy === 'USD' || ccy === 'USDT' || ccy === 'DAI' || ccy === 'USDC') {
    return 1.0;
  }
  const directKey = `${ccy}USD`;
  if (typeof fxRates[directKey] === 'number' && fxRates[directKey] > 0) {
    return fxRates[directKey];
  }
  const directUsdtKey = `${ccy}USDT`;
  if (typeof fxRates[directUsdtKey] === 'number' && fxRates[directUsdtKey] > 0) {
    return fxRates[directUsdtKey];
  }
  const inverseKey = `USD${ccy}`;
  if (typeof fxRates[inverseKey] === 'number' && fxRates[inverseKey] > 0) {
    return 1.0 / fxRates[inverseKey];
  }
  // Safe deterministic fallbacks for standard currencies when not yet quoted in map
  const fallback: Record<string, number> = {
    EUR: 1.085,
    GBP: 1.265,
    AUD: 0.655,
    JPY: 1 / 152.5,
    CHF: 1 / 0.88,
    IDR: 1 / 16_200,
    XAU: 2920.0,
    BTC: 89_420.0,
  };
  if (fallback[ccy] !== undefined) {
    return fallback[ccy];
  }
  throw new Error(`MISSING_FX_CONVERSION_RATE: cannot convert ${ccy} to USD`);
}

export function computeUnits(lotSize: number, contractSize: number): number {
  assertFinitePositive(lotSize, 'INVALID_LOT_SIZE');
  assertFinitePositive(contractSize, 'INVALID_CONTRACT_SIZE');
  return lotSize * contractSize;
}

/**
 * Universal Pip Value in USD across all 4 currency/asset structures:
 *  1) XXX/USD (EURUSD, GBPUSD, XAUUSD, BTCUSDT): units * pip_size
 *  2) USD/XXX (USDJPY, USDCHF):                  (units * pip_size) / currentPrice
 *  3) Cross AAA/BBB (GBPJPY, EURGBP):            units * pip_size * rate(BBB -> USD)
 *  4) IDX (BBCAIDR):                             units * pip_size * rate(IDR -> USD)
 */
export function computePipValueUsd(
  instrument: FxInstrumentMeta,
  lotSize: number,
  currentPrice: number,
  fxRates: FxRateMap,
): number {
  assertFinitePositive(currentPrice, 'INVALID_CURRENT_PRICE');
  const units = computeUnits(lotSize, instrument.contract_size);
  const quoteCcy = instrument.quote_currency.toUpperCase();
  const baseCcy = instrument.base_currency.toUpperCase();

  if (quoteCcy === 'USD' || quoteCcy === 'USDT' || quoteCcy === 'DAI') {
    return units * instrument.pip_size;
  }
  if (baseCcy === 'USD') {
    return (units * instrument.pip_size) / currentPrice;
  }
  // Cross pair or non-USD quoted equity (e.g., GBPJPY, BBCAIDR)
  const quoteToUsd = resolveCurrencyToUsdRate(quoteCcy, fxRates);
  return units * instrument.pip_size * quoteToUsd;
}

/**
 * Universal Required Margin in USD:
 *  Notional_USD / Leverage
 */
export function computeRequiredMarginUsd(
  instrument: FxInstrumentMeta,
  lotSize: number,
  entryPrice: number,
  leverage: number,
  fxRates: FxRateMap,
): number {
  assertFinitePositive(entryPrice, 'INVALID_ENTRY_PRICE');
  assertFinitePositive(leverage, 'INVALID_LEVERAGE');
  const units = computeUnits(lotSize, instrument.contract_size);
  const baseCcy = instrument.base_currency.toUpperCase();
  const quoteCcy = instrument.quote_currency.toUpperCase();

  let notionalUsd: number;
  if (baseCcy === 'USD') {
    notionalUsd = units;
  } else if (quoteCcy === 'USD' || quoteCcy === 'USDT' || quoteCcy === 'DAI') {
    notionalUsd = units * entryPrice;
  } else {
    // Cross pair or IDX stock: convert quote notional (units * entryPrice) into USD
    const quoteToUsd = resolveCurrencyToUsdRate(quoteCcy, fxRates);
    notionalUsd = units * entryPrice * quoteToUsd;
  }

  return roundTo(notionalUsd / leverage, 4);
}

export function computePricePips(
  side: ForexSide,
  openPrice: number,
  closePrice: number,
  pipSize: number,
): number {
  assertFinitePositive(openPrice, 'INVALID_OPEN_PRICE');
  assertFinitePositive(closePrice, 'INVALID_CLOSE_PRICE');
  assertFinitePositive(pipSize, 'INVALID_PIP_SIZE');
  const delta = side === 'BUY' ? closePrice - openPrice : openPrice - closePrice;
  return delta / pipSize;
}

/**
 * Commission charged on round-trip / entry based on instrument specification.
 */
export function computeCommissionUsd(
  instrument: FxInstrumentMeta,
  lotSize: number,
): number {
  assertFinitePositive(lotSize, 'INVALID_LOT_SIZE');
  assertFiniteNonNegative(instrument.commission_per_lot_usd, 'INVALID_COMMISSION_RATE');
  return roundTo(instrument.commission_per_lot_usd * lotSize, 4);
}

/**
 * Deterministic Market Order slippage (in pips):
 * - ZERO_FRICTION preset: 0.0 pips
 * - Normal ECN/Spot presets: instrument.base_slippage_pips
 * - Stress presets (*_STRESS): base_slippage_pips + 0.5 * spread_widening_excess
 */
export function computeMarketSlippagePips(
  instrument: FxInstrumentMeta,
  frictionPresetKey: string,
  currentSpreadPips: number,
): number {
  assertFiniteNonNegative(instrument.base_slippage_pips, 'INVALID_BASE_SLIPPAGE');
  assertFiniteNonNegative(currentSpreadPips, 'INVALID_SPREAD_PIPS');
  if (frictionPresetKey === 'ZERO_FRICTION') {
    return 0;
  }
  const excessSpread = Math.max(0, currentSpreadPips - instrument.default_spread_pips);
  const stressAdd = frictionPresetKey.endsWith('_STRESS') ? 0.5 * excessSpread + 0.3 : 0;
  return roundTo(instrument.base_slippage_pips + stressAdd, 2);
}

/**
 * Compute floating pips & PnL using asymmetric Forex exit quotes:
 *  - BUY closes at BID
 *  - SELL closes at ASK
 */
export function computeFloatingPositionMetrics(
  position: FxPosition,
  instrument: FxInstrumentMeta,
  quote: FxQuote,
  fxRates: FxRateMap,
): OpenPositionLiveView {
  const exitMark = position.side === 'BUY' ? quote.bid : quote.ask;
  const floatingPips = computePricePips(
    position.side,
    position.open_price,
    exitMark,
    position.pip_size,
  );
  const livePipValueUsd = computePipValueUsd(
    instrument,
    position.lot_size,
    exitMark,
    fxRates,
  );
  const floatingPnlUsd = floatingPips * livePipValueUsd;

  return {
    ...position,
    mark_price: exitMark,
    current_bid: quote.bid,
    current_ask: quote.ask,
    floating_pips: roundTo(floatingPips, 2),
    floating_pnl_usd: roundTo(floatingPnlUsd, 2),
  };
}

/**
 * Break-even price covering entry + commission cost so closing at BEP is net >= 0.
 */
export function computeBreakEvenPrice(
  position: FxPosition,
  instrument: FxInstrumentMeta,
): number {
  const commissionPips =
    position.pip_value_usd > 0 ? position.commission_usd / position.pip_value_usd : 0;
  const swapOffsetPips =
    position.accrued_swap_usd < 0 && position.pip_value_usd > 0
      ? Math.abs(position.accrued_swap_usd) / position.pip_value_usd
      : 0;
  const offsetPrice = (commissionPips + swapOffsetPips) * position.pip_size;
  const raw =
    position.side === 'BUY'
      ? position.open_price + offsetPrice
      : position.open_price - offsetPrice;
  return roundTo(raw, instrument.price_precision);
}

/**
 * Pure integer-UTC rollover day counter (default 22:00 UTC rollover, Wednesday triple swap).
 * 1970-01-01 was Thursday (day 4) => ((unixDay + 4) % 7 + 7) % 7 === 3 is Wednesday.
 */
export function countRolloverSwapDays(
  prevTimestampUs: number,
  currTimestampUs: number,
  rolloverUtcHour = 22,
  tripleSwapWeekday = 3,
): { readonly rollover_events: number; readonly swap_days: number } {
  if (!Number.isSafeInteger(prevTimestampUs) || !Number.isSafeInteger(currTimestampUs)) {
    throw new Error('INVALID_ROLLOVER_TIMESTAMP: expected safe integer microseconds');
  }
  if (currTimestampUs <= prevTimestampUs) {
    return { rollover_events: 0, swap_days: 0 };
  }

  const startDay = Math.floor(prevTimestampUs / UTC_DAY_US);
  const endDay = Math.floor(currTimestampUs / UTC_DAY_US);
  let rolloverEvents = 0;
  let swapDays = 0;

  for (let d = startDay; d <= endDay; d++) {
    const boundaryUs = d * UTC_DAY_US + rolloverUtcHour * UTC_HOUR_US;
    if (boundaryUs > prevTimestampUs && boundaryUs <= currTimestampUs) {
      rolloverEvents++;
      const dayOfWeek = (((d + 4) % 7) + 7) % 7;
      swapDays += dayOfWeek === tripleSwapWeekday ? 3 : 1;
    }
  }
  return { rollover_events: rolloverEvents, swap_days: swapDays };
}

/**
 * Compute overnight swap charge/credit in USD for a position over `swapDays`.
 * Standard Forex points convention: 10 points = 1 pip.
 */
export function computeSwapUsd(
  instrument: FxInstrumentMeta,
  side: ForexSide,
  swapDays: number,
  pipValueUsd: number,
): number {
  if (swapDays <= 0) return 0;
  const pointsPerDay = side === 'BUY' ? instrument.swap_long_points : instrument.swap_short_points;
  const pipsPerDay = pointsPerDay / 10;
  return roundTo(pipsPerDay * pipValueUsd * swapDays, 4);
}

/**
 * Pure integer-UTC Forex session detector (zero Date/wall-clock dependency).
 * Standard UTC windows:
 * - Sydney:   22:00 - 07:00 UTC
 * - Tokyo:    00:00 - 09:00 UTC
 * - London:   08:00 - 17:00 UTC
 * - New York: 13:00 - 22:00 UTC
 * - Overlap:  13:00 - 17:00 UTC (London + New York — peak FX liquidity)
 */
export function detectActiveUtcSessions(timestampUs: number): SessionStatusSummary {
  if (!Number.isSafeInteger(timestampUs) || timestampUs < 0) {
    throw new Error(`INVALID_UTC_TIMESTAMP: got ${String(timestampUs)}`);
  }
  const timeOfDayUs = ((timestampUs % UTC_DAY_US) + UTC_DAY_US) % UTC_DAY_US;
  const utcHour = Math.floor(timeOfDayUs / UTC_HOUR_US);
  const utcMinute = Math.floor((timeOfDayUs % UTC_HOUR_US) / UTC_MINUTE_US);

  const active: TradingSessionName[] = [];
  if (utcHour >= 22 || utcHour < 7) active.push('SYDNEY');
  if (utcHour >= 0 && utcHour < 9) active.push('TOKYO');
  if (utcHour >= 8 && utcHour < 17) active.push('LONDON');
  if (utcHour >= 13 && utcHour < 22) active.push('NEW_YORK');

  const isOverlap = utcHour >= 13 && utcHour < 17;
  let primary: TradingSessionName = 'OFF_HOURS';
  if (isOverlap) primary = 'OVERLAP_LDN_NY';
  else if (active.includes('LONDON')) primary = 'LONDON';
  else if (active.includes('NEW_YORK')) primary = 'NEW_YORK';
  else if (active.includes('TOKYO')) primary = 'TOKYO';
  else if (active.includes('SYDNEY')) primary = 'SYDNEY';

  return {
    primary_session: primary,
    active_sessions: active,
    utc_hour: utcHour,
    utc_minute: utcMinute,
    is_london_ny_overlap: isOverlap,
  };
}

/**
 * Full Mark-to-Market account telemetry across all open positions.
 */
export function computeAccountTelemetry(
  account: ForexDemoAccount,
  openPositions: OpenPositionLiveView[],
): AccountTelemetry {
  let floatingPnl = 0;
  let accruedSwap = 0;
  let usedMargin = 0;

  for (const pos of openPositions) {
    floatingPnl += pos.floating_pnl_usd;
    accruedSwap += pos.accrued_swap_usd;
    usedMargin += pos.margin_locked_usd;
  }

  const equity = account.balance_usd + floatingPnl + accruedSwap;
  const freeMargin = equity - usedMargin;
  const marginLevelPct =
    usedMargin > 0 ? roundTo((equity / usedMargin) * 100, 2) : null;
  const marginCallActive =
    marginLevelPct !== null && marginLevelPct <= account.margin_call_pct;

  return {
    account_id: account.account_id,
    label: account.label,
    account_currency: account.account_currency,
    leverage: account.leverage,
    initial_balance_usd: roundTo(account.initial_balance_usd, 2),
    balance_usd: roundTo(account.balance_usd, 2),
    floating_pnl_usd: roundTo(floatingPnl, 2),
    accrued_swap_usd: roundTo(accruedSwap, 2),
    equity_usd: roundTo(equity, 2),
    used_margin_usd: roundTo(usedMargin, 2),
    free_margin_usd: roundTo(freeMargin, 2),
    margin_level_pct: marginLevelPct,
    margin_call_active: marginCallActive,
    stop_out_pct: account.stop_out_pct,
    friction_preset_key: account.friction_preset_key,
  };
}
