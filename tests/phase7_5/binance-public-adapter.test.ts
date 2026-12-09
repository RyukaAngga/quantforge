/**
 * QuantForge Phase 7.5 (Bagian 2) — @quantforge/live-market-adapter Unit & Security Audit Suite.
 *
 * Runs 100% offline using pure payload fixtures & mocked fetch transport, plus a strict
 * static security audit proving ZERO live-order, account, signing, or credential pathways exist.
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  BinancePublicAdapter,
  formatCanonicalInstrument,
  parseBinanceExchangeInfoSymbol,
  parseBinanceKlinesResponse,
  parseBinanceWsAggTrade,
  parseBinanceWsBookTicker,
  parseBinanceWsKline,
  summarizeBookTickerSpreads,
} from '@quantforge/live-market-adapter';
import type { FetchLike } from '@quantforge/live-market-adapter';

const BASE_MS = 1_714_588_200_000; // 2024-05-01T18:30:00Z

describe('Phase 7.5 (Bagian 2) — BinancePublicAdapter (Read-Only Public) & Security Audit', () => {
  it('1. Pure parsers normalize closed klines (dropping unclosed trailing bar), exchangeInfo, WS kline/bookTicker/aggTrade', () => {
    expect(formatCanonicalInstrument('BTCUSDT')).toBe('BTC-USDT');
    expect(formatCanonicalInstrument('PAXGUSDT')).toBe('PAXG-USDT');

    // 2 closed bars + 1 trailing unclosed bar (closeTimeMs >= serverTimeMs)
    const rawKlines = [
      [BASE_MS, '60000.00', '60100.00', '59950.00', '60050.00', '12.5', BASE_MS + 59_999, '750000', 120, '6', '360000', '0'],
      [BASE_MS + 60_000, '60050.00', '60200.00', '60020.00', '60180.00', '15.0', BASE_MS + 119_999, '902000', 150, '8', '480000', '0'],
      [BASE_MS + 120_000, '60180.00', '60190.00', '60150.00', '60170.00', '3.0', BASE_MS + 179_999, '180000', 25, '1', '60000', '0'],
    ];

    const parsed = parseBinanceKlinesResponse({
      raw_klines: rawKlines,
      symbol: 'BTCUSDT',
      interval: '1m',
      server_time_ms: BASE_MS + 140_000, // 20 seconds into bar 2 -> bar 2 MUST be dropped!
      receipt_time_us: (BASE_MS + 140_050) * 1_000,
    });
    expect(parsed.candles.length).toBe(2);
    expect(parsed.dropped_unclosed).toBe(1);
    expect(parsed.candles[0].is_closed).toBe(true);
    expect(parsed.candles[0].end_time - parsed.candles[0].start_time).toBe(60_000_000);
    expect(Object.isFrozen(parsed.candles[0])).toBe(true);

    // exchangeInfo symbol filter extraction
    const rules = parseBinanceExchangeInfoSymbol(
      {
        symbols: [
          {
            symbol: 'PAXGUSDT',
            baseAsset: 'PAXG',
            quoteAsset: 'USDT',
            status: 'TRADING',
            filters: [
              { filterType: 'PRICE_FILTER', tickSize: '0.01' },
              { filterType: 'LOT_SIZE', stepSize: '0.0001' },
              { filterType: 'NOTIONAL', minNotional: '5.0' },
            ],
          },
        ],
      },
      'PAXGUSDT',
    );
    expect(rules.tick_size).toBe('0.01');
    expect(rules.step_size).toBe('0.0001');
    expect(rules.min_notional).toBe('5.0');

    // WS kline: ignores open tick (x: false), emits closed tick (x: true)
    const wsOpen = parseBinanceWsKline(
      {
        e: 'kline',
        s: 'BTCUSDT',
        k: { t: BASE_MS, T: BASE_MS + 59_999, i: '1m', o: '100', h: '101', l: '99', c: '100.5', v: '10', q: '1005', n: 5, x: false },
      },
      BASE_MS * 1_000,
    );
    expect(wsOpen).toBeNull();

    const wsClosed = parseBinanceWsKline(
      {
        e: 'kline',
        s: 'BTCUSDT',
        k: { t: BASE_MS, T: BASE_MS + 59_999, i: '1m', o: '100', h: '101', l: '99', c: '100.5', v: '10', q: '1005', n: 5, x: true },
      },
      (BASE_MS + 60_050) * 1_000,
    );
    expect(wsClosed).not.toBeNull();
    expect(wsClosed!.is_closed).toBe(true);

    // WS bookTicker exact spread_bps: bid=1000, ask=1000.5 => mid=1000.25 => spread ~ 4.99875 bps
    const bt1 = parseBinanceWsBookTicker(
      { u: 1, s: 'BTCUSDT', b: '1000.00', B: '2', a: '1000.50', A: '3' },
      BASE_MS * 1_000,
    );
    const bt2 = parseBinanceWsBookTicker(
      { u: 2, s: 'BTCUSDT', b: '1000.00', B: '2', a: '1001.00', A: '3' },
      BASE_MS * 1_000,
    );
    expect(bt1.spread_bps).toBeCloseTo((0.5 / 1000.25) * 10_000, 10);
    const summary = summarizeBookTickerSpreads('BTCUSDT', [bt1, bt2]);
    expect(summary.sample_count).toBe(2);
    expect(summary.min_spread_bps).toBeCloseTo(bt1.spread_bps, 10);
    expect(summary.max_spread_bps).toBeCloseTo(bt2.spread_bps, 10);

    // WS aggTrade
    const trade = parseBinanceWsAggTrade(
      { e: 'aggTrade', s: 'BTCUSDT', a: 555, p: '60100.5', q: '0.25', T: BASE_MS, m: true },
      BASE_MS * 1_000,
    );
    expect(trade.agg_trade_id).toBe(555);
    expect(trade.is_buyer_maker).toBe(true);
    expect(trade.trade_timestamp_us).toBe(BASE_MS * 1_000);
  });

  it('2. BinancePublicAdapter records deterministic ClockSkewCalibration once per intake session & tags EMPIRICAL_OPERATIONAL_STRESS_CHECK', async () => {
    let clockCalls = 0;
    const fakeClock = (): number => {
      clockCalls++;
      return clockCalls === 1 ? BASE_MS + 140_000 : BASE_MS + 140_040; // 40ms RTT
    };

    const mockFetch: FetchLike = async (url) => {
      if (url.endsWith('/api/v3/time')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ serverTime: BASE_MS + 140_120 }), // server +100ms ahead of local mid (140_020)
        };
      }
      if (url.includes('/api/v3/klines')) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            [BASE_MS, '60000', '60100', '59900', '60050', '10', BASE_MS + 59_999, '600500', 80],
            [BASE_MS + 60_000, '60050', '60150', '60000', '60120', '12', BASE_MS + 119_999, '721440', 95],
            [BASE_MS + 120_000, '60120', '60130', '60110', '60125', '2', BASE_MS + 179_999, '120250', 10],
          ],
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };

    const adapter = new BinancePublicAdapter({
      fetch_fn: mockFetch,
      session_clock_ms_fn: fakeClock,
    });

    const res = await adapter.fetchHistoricalKlines({
      symbol: 'BTCUSDT',
      interval: '1m',
      limit: 3,
    });

    expect(res.metadata.validation_purpose).toBe('EMPIRICAL_OPERATIONAL_STRESS_CHECK');
    expect(res.metadata.survivorship_bias_notice).toMatch(/survivorship-bias/i);
    expect(res.metadata.clock_calibration.round_trip_latency_ms).toBe(40);
    expect(res.metadata.clock_calibration.clock_offset_ms).toBe(100);
    expect(res.metadata.closed_candle_count).toBe(2);
    expect(res.metadata.dropped_unclosed_candles).toBe(1);
    expect(res.metadata.dataset_identity_sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(Object.isFrozen(res)).toBe(true);

    // Invalid limit rejected
    await expect(
      adapter.fetchHistoricalKlines({ symbol: 'BTCUSDT', interval: '1m', limit: 2000 }),
    ).rejects.toThrow(/INVALID_KLINE_LIMIT/);
  });

  it('3. Hard Static Security Audit: ZERO order/account/signing/credential/AI endpoints & ZERO third-party dependencies in live-market-adapter', () => {
    const srcDir = resolve(process.cwd(), 'services/live-market-adapter/src');
    const tsFiles: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (full.endsWith('.ts')) tsFiles.push(full);
      }
    };
    walk(srcDir);
    expect(tsFiles.length).toBeGreaterThanOrEqual(4);

    const forbidden: readonly { name: string; regex: RegExp }[] = [
      { name: 'live order endpoint', regex: /\/api\/v3\/order|\/sapi\/|\/fapi\/|\/dapi\//i },
      { name: 'account/wallet endpoint', regex: /\/api\/v3\/account|\/api\/v3\/myTrades|userDataStream|listenKey/i },
      { name: 'API key / HMAC signing', regex: /X-MBX-APIKEY|createHmac|BINANCE_API_KEY|BINANCE_SECRET/i },
      { name: 'AI SDKs', regex: /\b(openai|anthropic|@google\/genai|openrouter|ccxt)\b/i },
      { name: 'non-deterministic PRNG / localeCompare', regex: /\bMath\.random\s*\(|\.localeCompare\s*\(/ },
    ];

    for (const file of tsFiles) {
      const text = readFileSync(file, 'utf8');
      for (const rule of forbidden) {
        expect(rule.regex.test(text), `Security violation "${rule.name}" found in ${file}`).toBe(false);
      }
      // Parsers must NEVER contain Date.now or new Date
      if (file.endsWith('BinancePublicParsers.ts')) {
        expect(/\bDate\.now\s*\(|\bnew\s+Date\b/.test(text)).toBe(false);
      }
    }

    const pkg = JSON.parse(
      readFileSync(resolve(process.cwd(), 'services/live-market-adapter/package.json'), 'utf8'),
    ) as { dependencies?: Record<string, string> };
    for (const dep of Object.keys(pkg.dependencies ?? {})) {
      expect(dep.startsWith('@quantforge/')).toBe(true);
    }
  });
});
