import { describe, it, expect } from 'vitest';
import {
  parseTradeCsv,
  parseCandleCsv,
  HistoricalFileMarketDataProvider,
} from '../../services/market-data/src/index.js';

describe('Historical File Parsing & Validation', () => {
  it('correctly parses historical trade CSV data and preserves string precision', () => {
    const csvData = `
# Sample Trade Data
timestamp,trade_id,price,quantity,quote_quantity,side,is_buyer_maker
1700000000000000,t101,50250.75,0.01500,753.76,BUY,false
1700000000100000,t102,50251.00,0.02000,1005.02,SELL,true
`;

    const rows = parseTradeCsv(csvData);
    expect(rows.length).toBe(2);

    expect(rows[0].trade_id).toBe('t101');
    expect(rows[0].price).toBe('50250.75');
    expect(rows[0].quantity).toBe('0.01500');
    expect(rows[0].side).toBe('BUY');
    expect(rows[0].is_buyer_maker).toBe(false);

    expect(rows[1].trade_id).toBe('t102');
    expect(rows[1].side).toBe('SELL');
    expect(rows[1].is_buyer_maker).toBe(true);
  });

  it('correctly parses historical candle CSV data', () => {
    const csvData = `
timestamp_start,timestamp_end,open,high,low,close,volume,quote_volume,trade_count
1700000000000000,1700000060000000,50000.00,50100.00,49950.00,50050.00,10.50000,525000.00,45
1700000060000000,1700000120000000,50050.00,50200.00,50020.00,50180.00,15.20000,762000.00,60
`;

    const rows = parseCandleCsv(csvData);
    expect(rows.length).toBe(2);

    expect(rows[0].open).toBe('50000.00');
    expect(rows[0].high).toBe('50100.00');
    expect(rows[0].low).toBe('49950.00');
    expect(rows[0].close).toBe('50050.00');
    expect(rows[0].trade_count).toBe(45);
  });

  it('handles malformed, corrupt, or incomplete rows gracefully without throwing exceptions', () => {
    const corruptedCsv = `
timestamp,trade_id,price,quantity,quote_quantity,side,is_buyer_maker
1700000000000000,t1,50000.00,0.10000,5000.00,BUY,false
CORRUPTED_LINE_WITH_NO_COMMAS
1700000000100000,t2,NOT_A_NUMBER,0.20000,10000.00,SELL,true
1700000000200000,t3,50100.00,0.30000,15030.00,BUY,false
`;

    const rows = parseTradeCsv(corruptedCsv);
    expect(rows.length).toBe(2); // Only t1 and t3 should be parsed
    expect(rows[0].trade_id).toBe('t1');
    expect(rows[1].trade_id).toBe('t3');
  });

  it('parses JSON formatted historical trades into canonical events', () => {
    const provider = new HistoricalFileMarketDataProvider();
    const jsonData = JSON.stringify([
      {
        trade_id: 'json_1',
        price: '48900.50',
        quantity: '1.25000',
        timestamp: '2023-11-14T22:13:20.000Z',
        side: 'BUY',
        is_buyer_maker: false,
      },
      {
        trade_id: 'json_2',
        price: '48905.00',
        quantity: '0.75000',
        timestamp: 1700000001000, // Milliseconds timestamp
        side: 'SELL',
        is_buyer_maker: true,
      },
    ]);

    const events = provider.parseTradesFromJson(jsonData, 'BTC/USDT');
    expect(events.length).toBe(2);
    expect(events[0].price).toBe('48900.50');
    expect(events[0].is_synthetic).toBe(false);
    expect(events[0].timestamps.event_time).toBeGreaterThan(0);
    expect(events[1].price).toBe('48905.00');
  });
});
