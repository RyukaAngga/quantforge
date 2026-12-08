/**
 * QuantForge Phase 6b — Deterministic Event, Fill, & Position Ordering (§8, §9, §24).
 *
 * Contract references:
 *  - P6-R6, P6-R66 : Explicit UTF-16 compareIdentifier for all Phase 6 identifiers;
 *                    Phase 2 trade tie-break delegated to allowlisted Phase2TradeComparator.
 *  - P6-R10        : Deterministic PaperPosition ordering
 *  - P6-R50        : Same-timestamp fill sequencing (EXIT < ENTRY, then signal_id ASC)
 */

import type {
  CanonicalCandleEvent,
  CanonicalTradeEvent,
} from '@quantforge/event-schema';
import { compareIdentifier } from '@quantforge/signal-engine';
import type { FillActionType, PaperPosition } from '../types.js';
import { comparePhase2Trades } from './Phase2TradeComparator.js';

export type MarketEvent = CanonicalTradeEvent | CanonicalCandleEvent;

export function compareCandles(
  a: CanonicalCandleEvent,
  b: CanonicalCandleEvent,
): -1 | 0 | 1 {
  if (a.timestamps.event_time !== b.timestamps.event_time) {
    return a.timestamps.event_time < b.timestamps.event_time ? -1 : 1;
  }
  return compareIdentifier(a.event_id, b.event_id);
}

/**
 * Mixed Trade + Candle ordering (§8 / P6-R6, P6-R66):
 *  1. timestamps.event_time ASC
 *  2. event_type_rank ASC (TRADE = 0, CANDLE = 1)
 *  3. type-specific comparator
 */
export function compareMarketEvents(a: MarketEvent, b: MarketEvent): number {
  if (a.timestamps.event_time !== b.timestamps.event_time) {
    return a.timestamps.event_time - b.timestamps.event_time;
  }
  const rankA = a.event_type === 'TRADE' ? 0 : 1;
  const rankB = b.event_type === 'TRADE' ? 0 : 1;
  if (rankA !== rankB) {
    return rankA - rankB;
  }
  if (a.event_type === 'TRADE' && b.event_type === 'TRADE') {
    return comparePhase2Trades(a, b);
  }
  return compareCandles(a as CanonicalCandleEvent, b as CanonicalCandleEvent);
}

export interface SameTimestampFillOrderKey {
  readonly action: FillActionType;
  readonly signal_id: string;
}

/**
 * Same-timestamp fill sequencing (§9 / P6-R50, P6-R66):
 *  1. EXIT (0) < ENTRY (1)
 *  2. compareIdentifier(a.signal_id, b.signal_id) ASC
 */
export function compareSameTimestampFills(
  a: SameTimestampFillOrderKey,
  b: SameTimestampFillOrderKey,
): -1 | 0 | 1 {
  const rankA = a.action === 'EXIT' ? 0 : 1;
  const rankB = b.action === 'EXIT' ? 0 : 1;
  if (rankA !== rankB) {
    return rankA < rankB ? -1 : 1;
  }
  return compareIdentifier(a.signal_id, b.signal_id);
}

/**
 * Deterministic PaperPosition ordering (§24 / P6-R10, P6-R66):
 *  1. entry_timestamp_us ASC
 *  2. entry_candle_index ASC
 *  3. compareIdentifier(position_id) ASC
 */
export function comparePaperPositions(
  a: PaperPosition,
  b: PaperPosition,
): -1 | 0 | 1 {
  if (a.entry_timestamp_us !== b.entry_timestamp_us) {
    return a.entry_timestamp_us < b.entry_timestamp_us ? -1 : 1;
  }
  if (a.entry_candle_index !== b.entry_candle_index) {
    return a.entry_candle_index < b.entry_candle_index ? -1 : 1;
  }
  return compareIdentifier(a.position_id, b.position_id);
}
