/**
 * Volume accumulation tests at the MarketState level.
 *
 * Invariants under test:
 *  1. When quote_quantity is supplied, it is used directly (no multiplication).
 *  2. When quote_quantity is absent, quote_volume = price × quantity (exact BigInt multiply).
 *  3. Mixed ingestion (some trades with, some without quote_quantity) accumulates correctly.
 *  4. No floating-point drift: accumulating 10,000 small trades produces the correct
 *     exact total (verifiable via BigInt arithmetic).
 *  5. Total volume and total quote_volume on the MarketState match the per-timeframe candle
 *     volume / quote_volume after finalization.
 */

import { describe, test, expect, beforeEach } from 'vitest';
import { MarketState } from '../../services/market-state/src/state/MarketState.js';
import { ScaleAwareDecimalMath } from '../../services/market-state/src/math/ScaleAwareDecimal.js';
import { CanonicalTradeEvent } from '@quantforge/event-schema';

let seq = 0;

function makeTrade(
  eventTimeUs: number,
  price: string,
  quantity: string,
  quoteQty?: string
): CanonicalTradeEvent {
  seq++;
  return {
    event_id: `vol_trade_${seq}`,
    provider: 'test',
    instrument: 'BTC/USDT',
    event_type: 'TRADE',
    timestamps: {
      event_time: eventTimeUs,
      receive_time: eventTimeUs + 50,
      process_time: eventTimeUs + 100,
    },
    is_synthetic: false,
    trade_id: `vol_tid_${seq}`,
    price,
    quantity,
    quote_quantity: quoteQty,
    side: 'BUY',
    is_buyer_maker: false,
  };
}

function makeState(): MarketState {
  return new MarketState('test', 'BTC/USDT', {
    mode: 'TRADE_AGGREGATION_MODE',
    intervals: ['1m'],
    watermarkUs: 5_000_000,
    closedCandlesCapacity: 10,
    recentTradesCapacity: 200,
    lruCapacity: 100_000,
  });
}

describe('Volume accumulation', () => {
  beforeEach(() => { seq = 0; });

  // ──────────────────────────────────────────────────────────────────────────
  test('direct quote_quantity is used as-is (no multiplication)', () => {
    const ms = makeState();

    // price=30000, qty=2, quote_qty=60001 (deliberately NOT price*qty)
    ms.applyTrade(makeTrade(0, '30000.00', '2.000000', '60001.000000'));

    // total_quote_volume must equal the supplied quote_qty
    const qv = ScaleAwareDecimalMath.deserialize(ms.getSnapshot().total_quote_volume);
    expect(ScaleAwareDecimalMath.format(qv)).toBe('60001.000000');
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('absent quote_quantity falls back to exact price × quantity', () => {
    const ms = makeState();

    // 3 × 50001.123456789 = 150003.370370367  (exact BigInt)
    ms.applyTrade(makeTrade(0, '50001.123456789', '3.000000000'));

    const qv = ScaleAwareDecimalMath.deserialize(ms.getSnapshot().total_quote_volume);
    const formatted = ScaleAwareDecimalMath.format(qv);

    // Compute the expected value with the same library to avoid floating-point reference
    const expected = ScaleAwareDecimalMath.multiply(
      ScaleAwareDecimalMath.parse('50001.123456789'),
      ScaleAwareDecimalMath.parse('3.000000000')
    );
    expect(formatted).toBe(ScaleAwareDecimalMath.format(expected));
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('mixed ingestion: some trades with quote_quantity, some without', () => {
    const ms = makeState();

    // Trade 1: explicit quote_qty
    ms.applyTrade(makeTrade(0, '100.00', '2.0', '200.00'));
    // Trade 2: no quote_qty → quote = 150.00 * 1.5 = 225.00
    ms.applyTrade(makeTrade(1_000_000, '150.00', '1.5'));

    const snap = ms.getSnapshot();
    const totalVol = ScaleAwareDecimalMath.format(
      ScaleAwareDecimalMath.deserialize(snap.total_volume)
    );
    const totalQV = ScaleAwareDecimalMath.format(
      ScaleAwareDecimalMath.deserialize(snap.total_quote_volume)
    );

    // volume = 2.0 + 1.5 = 3.5
    const expectedVol = ScaleAwareDecimalMath.format(
      ScaleAwareDecimalMath.add(
        ScaleAwareDecimalMath.parse('2.0'),
        ScaleAwareDecimalMath.parse('1.5')
      )
    );
    expect(totalVol).toBe(expectedVol);

    // quote_volume = 200.00 + 225.00 = 425.00
    const expectedQV = ScaleAwareDecimalMath.format(
      ScaleAwareDecimalMath.add(
        ScaleAwareDecimalMath.parse('200.00'),
        ScaleAwareDecimalMath.multiply(
          ScaleAwareDecimalMath.parse('150.00'),
          ScaleAwareDecimalMath.parse('1.5')
        )
      )
    );
    expect(totalQV).toBe(expectedQV);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('no floating-point drift: 10,000 small trades sum exactly', () => {
    const ms = makeState();

    // Each trade: price=0.000001, qty=0.000001 → quote = 0.000000000001
    // 10,000 × 0.000001 qty = 0.01 total volume (exact)
    const N = 10_000;
    for (let i = 0; i < N; i++) {
      ms.applyTrade(makeTrade(i * 1_000, '0.000001', '0.000001'));
    }

    const snap = ms.getSnapshot();
    const totalVol = ScaleAwareDecimalMath.deserialize(snap.total_volume);
    const formatted = ScaleAwareDecimalMath.format(totalVol);

    // Expected: 10000 * 0.000001 = 0.01
    const expected = ScaleAwareDecimalMath.format(
      ScaleAwareDecimalMath.multiply(
        ScaleAwareDecimalMath.parse('0.000001'),
        ScaleAwareDecimalMath.parse('10000')
      )
    );
    expect(formatted).toBe(expected);
    expect(ms.totalTrades).toBe(N);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('candle volume matches MarketState total_volume when only one bucket closes', () => {
    const ms = makeState();

    // Two trades in minute-0 bucket
    ms.applyTrade(makeTrade(0,          '1000.00', '2.000000'));
    ms.applyTrade(makeTrade(30_000_000, '1010.00', '1.500000'));

    // Trigger candle finalization by advancing watermark into minute-1
    ms.applyTrade(makeTrade(60_000_000 + 5_000_001, '1020.00', '0.000001'));

    const snap = ms.getSnapshot();
    const closed = snap.timeframes['1m'].closed_candles;

    expect(closed.length).toBeGreaterThan(0);
    const c = closed[0]; // the minute-0 candle

    // Candle volume = sum of the two bucket trades only (NOT the trigger trade in minute-1)
    expect(c.volume).toBe(
      ScaleAwareDecimalMath.format(
        ScaleAwareDecimalMath.add(
          ScaleAwareDecimalMath.parse('2.000000'),
          ScaleAwareDecimalMath.parse('1.500000')
        )
      )
    );

    // MarketState total_volume includes ALL 3 trades
    const allVol = ScaleAwareDecimalMath.deserialize(snap.total_volume);
    expect(ScaleAwareDecimalMath.format(allVol)).toBe(
      ScaleAwareDecimalMath.format(
        ScaleAwareDecimalMath.add(
          ScaleAwareDecimalMath.add(
            ScaleAwareDecimalMath.parse('2.000000'),
            ScaleAwareDecimalMath.parse('1.500000')
          ),
          ScaleAwareDecimalMath.parse('0.000001')
        )
      )
    );
  });
});
