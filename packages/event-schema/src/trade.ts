import { BaseMarketEvent } from './base.js';

/**
 * Aggressor (market taker) side.
 * - 'BUY': The aggressor placed a market buy order, matching against a resting ask.
 * - 'SELL': The aggressor placed a market sell order, matching against a resting bid.
 * - 'UNKNOWN': The provider does not supply aggressor side information (never inferred).
 */
export type TradeSide = 'BUY' | 'SELL' | 'UNKNOWN';

export interface CanonicalTradeEvent extends BaseMarketEvent {
  event_type: 'TRADE';
  /** Provider-specific trade identifier */
  trade_id: string;
  /** Exact decimal price string */
  price: string;
  /** Exact decimal quantity string in base asset */
  quantity: string;
  /** Exact decimal quote quantity string in quote asset (if available) */
  quote_quantity?: string;
  /** Aggressor side */
  side: TradeSide;
  /**
   * Raw provider semantics:
   * true if the buyer was the maker (the sell order was the taker/aggressor),
   * false if the seller was the maker (the buy order was the taker/aggressor).
   */
  is_buyer_maker: boolean;
}
