import { describe, it, expect } from 'vitest';
import { MarketState } from '../../services/market-state/src/index.js';
import { CanonicalTradeEvent } from '@quantforge/event-schema';

function makeTrade(eventId: string, eventTimeUs: number, price: string, qty: string): CanonicalTradeEvent {
  return {
    event_id: eventId,
    provider: 'mock',
    instrument: 'BTC/USDT',
    event_type: 'TRADE',
    timestamps: {
      event_time: eventTimeUs,
      receive_time: eventTimeUs + 100,
      process_time: eventTimeUs + 200,
    },
    is_synthetic: true,
    trade_id: `trd_${eventId}`,
    price,
    quantity: qty,
    side: 'BUY',
    is_buyer_maker: false,
  };
}

describe('Bounded In-Memory Deduplication (50k LRU)', () => {
  it('silently ignores duplicate event_id and produces zero state mutation', () => {
    const state = new MarketState('mock', 'BTC/USDT');
    const trade1 = makeTrade('evt_dup_1', 1_000_000, '50000.00', '1.0');

    // First ingestion
    state.applyTrade(trade1);
    expect(state.totalTrades).toBe(1);
    expect(state.metrics.duplicate_events_ignored).toBe(0);

    // Duplicate ingestion with exact same event_id
    state.applyTrade(trade1);
    expect(state.totalTrades).toBe(1); // Unchanged!
    expect(state.metrics.duplicate_events_ignored).toBe(1); // Counter incremented!

    // Ingest again
    state.applyTrade(trade1);
    expect(state.totalTrades).toBe(1);
    expect(state.metrics.duplicate_events_ignored).toBe(2);
  });

  it('evicts oldest IDs when LRU capacity is exceeded', () => {
    // Test with small LRU capacity (3) to verify eviction deterministically
    const state = new MarketState('mock', 'BTC/USDT', { lruCapacity: 3 });

    state.applyTrade(makeTrade('e1', 1_000_000, '50000.00', '1.0'));
    state.applyTrade(makeTrade('e2', 2_000_000, '50100.00', '1.0'));
    state.applyTrade(makeTrade('e3', 3_000_000, '50200.00', '1.0'));

    expect(state.totalTrades).toBe(3);

    // Re-inserting e1 now will be blocked because it is in LRU (e1, e2, e3)
    state.applyTrade(makeTrade('e1', 1_000_000, '50000.00', '1.0'));
    expect(state.metrics.duplicate_events_ignored).toBe(1);

    // Insert e4 -> this evicts e2 because e1 recency was refreshed!
    state.applyTrade(makeTrade('e4', 4_000_000, '50300.00', '1.0'));
    expect(state.totalTrades).toBe(4);

    // Snapshot retains current seen IDs in LRU order
    const snap = state.getSnapshot();
    expect(snap.seen_event_ids).toEqual(['e3', 'e1', 'e4']); // e2 was evicted because e1 recency was refreshed!
  });
});
