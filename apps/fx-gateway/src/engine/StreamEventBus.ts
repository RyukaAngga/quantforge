/**
 * QuantForge Phase 10.1 — Standardized 6-Event Granular Real-Time SSE Event Bus.
 *
 * Canonical envelope format across all 6 granular stream event types:
 *  - quote.tick
 *  - candle.update
 *  - position.pnl
 *  - order.filled
 *  - position.closed
 *  - context.alert
 */

import type http from 'node:http';
import type {
  FeedMode,
  ForexCloseReason,
  ForexOrderType,
  ForexSide,
  TimeframeKey,
  TradingSessionName,
} from '../types.js';

export type GranularStreamEventType =
  | 'quote.tick'
  | 'candle.update'
  | 'position.pnl'
  | 'order.filled'
  | 'position.closed'
  | 'context.alert';

export interface StandardStreamEnvelope<TType extends GranularStreamEventType, TPayload> {
  readonly schema_version: '1.0';
  readonly event_type: TType;
  readonly seq: number;
  readonly timestamp_us: number;
  readonly source: FeedMode;
  readonly simulation_only: true;
  readonly payload: TPayload;
}

export interface QuoteTickPayload {
  readonly symbol: string;
  readonly bid: number;
  readonly ask: number;
  readonly spread_pips: number;
  readonly session: TradingSessionName;
}

export interface CandleUpdatePayload {
  readonly symbol: string;
  readonly timeframe: TimeframeKey;
  readonly start_time_us: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
  readonly is_closed: boolean;
}

export interface PositionPnlPayload {
  readonly account_id: string;
  readonly equity_usd: number;
  readonly used_margin_usd: number;
  readonly free_margin_usd: number;
  readonly margin_level_pct: number | null;
  readonly margin_call_active: boolean;
  readonly positions: ReadonlyArray<{
    readonly position_id: string;
    readonly symbol: string;
    readonly mark_price: number;
    readonly floating_pips: number;
    readonly floating_pnl_usd: number;
    readonly accrued_swap_usd: number;
  }>;
}

export interface OrderFilledPayload {
  readonly order_id: string;
  readonly position_id: string;
  readonly symbol: string;
  readonly side: ForexSide;
  readonly order_type: ForexOrderType;
  readonly lot_size: number;
  readonly requested_price: number;
  readonly fill_price: number;
  readonly slippage_pips: number;
  readonly commission_usd: number;
  readonly margin_locked_usd: number;
}

export interface PositionClosedPayload {
  readonly position_id: string;
  readonly symbol: string;
  readonly side: ForexSide;
  readonly lot_size: number;
  readonly open_price: number;
  readonly close_price: number;
  readonly close_reason: ForexCloseReason;
  readonly intrabar_policy_note: string | null;
  readonly realized_pips: number;
  readonly gross_pnl_usd: number;
  readonly commission_usd: number;
  readonly accrued_swap_usd: number;
  readonly net_pnl_usd: number;
  readonly new_balance_usd: number;
}

export interface ContextAlertPayload {
  readonly symbol: string;
  readonly regime: string;
  readonly warning_active: boolean;
  readonly severity: 'HIGH' | 'MEDIUM' | 'INFO';
  readonly sentiment_score: number;
  readonly confidence_score: number;
  readonly upcoming_event: string | null;
  readonly minutes_to_event: number | null;
  readonly headline: string;
}

export class StreamEventBus {
  private readonly clients = new Set<http.ServerResponse>();
  private seqCounter = 0;

  addClient(res: http.ServerResponse): void {
    this.clients.add(res);
  }

  removeClient(res: http.ServerResponse): void {
    this.clients.delete(res);
  }

  closeAll(): void {
    for (const c of this.clients) {
      try {
        c.end();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
  }

  buildEnvelope<TType extends GranularStreamEventType, TPayload>(
    eventType: TType,
    timestampUs: number,
    source: FeedMode,
    payload: TPayload,
  ): StandardStreamEnvelope<TType, TPayload> {
    this.seqCounter += 1;
    return {
      schema_version: '1.0',
      event_type: eventType,
      seq: this.seqCounter,
      timestamp_us: timestampUs,
      source,
      simulation_only: true,
      payload,
    };
  }

  emitGranular<TType extends GranularStreamEventType, TPayload>(
    eventType: TType,
    timestampUs: number,
    source: FeedMode,
    payload: TPayload,
  ): StandardStreamEnvelope<TType, TPayload> {
    const envelope = this.buildEnvelope(eventType, timestampUs, source, payload);
    this.broadcastRaw(eventType, envelope);
    return envelope;
  }

  broadcastRaw(eventName: string, data: unknown): void {
    if (this.clients.size === 0) return;
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of this.clients) {
      try {
        client.write(frame);
      } catch {
        this.clients.delete(client);
      }
    }
  }
}
