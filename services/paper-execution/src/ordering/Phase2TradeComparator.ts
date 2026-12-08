/**
 * QuantForge Phase 6b — Source-Inherited Phase 2 Trade Tie-Break Comparator (P6-R6, P6-R66).
 *
 * ALLOWLISTED MODULE:
 *  This is the ONLY file in Phase 6 permitted to invoke `localeCompare()`, preserving exact
 *  source-inherited tie-break parity with Phase 2's private `TradeAggregator.tieBreakTrades()`.
 *  All Phase 6-defined identifier ordering MUST use `compareIdentifier()` (UTF-16 code-unit).
 */

import type { CanonicalTradeEvent } from '@quantforge/event-schema';

export function comparePhase2Trades(
  a: CanonicalTradeEvent,
  b: CanonicalTradeEvent,
): number {
  if (a.timestamps.event_time !== b.timestamps.event_time) {
    return a.timestamps.event_time - b.timestamps.event_time;
  }
  const idCmp = a.trade_id.localeCompare(b.trade_id);
  if (idCmp !== 0) {
    return idCmp;
  }
  const aKey = `${a.price}:${a.quantity}:${a.side}`;
  const bKey = `${b.price}:${b.quantity}:${b.side}`;
  return aKey.localeCompare(bKey);
}
