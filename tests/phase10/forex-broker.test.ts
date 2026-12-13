import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ACCOUNT_ID,
  ForexDatabase,
} from '../../apps/fx-gateway/dist/db/ForexDatabase.js';
import {
  ForexBrokerError,
  ForexPaperBroker,
} from '../../apps/fx-gateway/dist/engine/ForexPaperBroker.js';
import {
  computePipValueUsd,
  computeRequiredMarginUsd,
  countRolloverSwapDays,
  detectActiveUtcSessions,
} from '../../apps/fx-gateway/dist/engine/ForexMath.js';
import type { FxQuote, ReplayOhlcBar } from '../../apps/fx-gateway/dist/types.js';

function makeQuotes(overrides?: Partial<Record<string, Partial<FxQuote>>>): Map<string, FxQuote> {
  const baseTs = 1_736_949_600_000_000; // 2025-01-15 14:00:00 UTC (Wednesday, London-NY Overlap)
  const defaults: FxQuote[] = [
    { symbol: 'EURUSD', bid: 1.0842, ask: 1.08432, mid: 1.08426, spread_price: 0.00012, spread_pips: 1.2, change_pct_24h: 0.25, high_24h: 1.088, low_24h: 1.08, timestamp_us: baseTs, source: 'OFFLINE_REPLAY' },
    { symbol: 'GBPUSD', bid: 1.265, ask: 1.26515, mid: 1.265075, spread_price: 0.00015, spread_pips: 1.5, change_pct_24h: 0.15, high_24h: 1.27, low_24h: 1.26, timestamp_us: baseTs, source: 'OFFLINE_REPLAY' },
    { symbol: 'USDJPY', bid: 150.0, ask: 150.013, mid: 150.0065, spread_price: 0.013, spread_pips: 1.3, change_pct_24h: -0.1, high_24h: 151, low_24h: 149, timestamp_us: baseTs, source: 'OFFLINE_REPLAY' },
    { symbol: 'GBPJPY', bid: 190.0, ask: 190.024, mid: 190.012, spread_price: 0.024, spread_pips: 2.4, change_pct_24h: 0.3, high_24h: 191, low_24h: 189, timestamp_us: baseTs, source: 'OFFLINE_REPLAY' },
    { symbol: 'XAUUSD', bid: 2920.0, ask: 2920.25, mid: 2920.125, spread_price: 0.25, spread_pips: 2.5, change_pct_24h: 0.9, high_24h: 2935, low_24h: 2895, timestamp_us: baseTs, source: 'OFFLINE_REPLAY' },
    { symbol: 'BTCUSDT', bid: 89420, ask: 89425, mid: 89422.5, spread_price: 5, spread_pips: 5, change_pct_24h: 1.6, high_24h: 90100, low_24h: 87600, timestamp_us: baseTs, source: 'OFFLINE_REPLAY' },
    { symbol: 'BBCAIDR', bid: 9650, ask: 9675, mid: 9662.5, spread_price: 25, spread_pips: 1, change_pct_24h: 1.3, high_24h: 9725, low_24h: 9500, timestamp_us: baseTs, source: 'OFFLINE_REPLAY' },
  ];
  const map = new Map<string, FxQuote>();
  for (const q of defaults) {
    const patch = overrides?.[q.symbol];
    map.set(q.symbol, patch ? { ...q, ...patch } : q);
  }
  return map;
}

describe('Phase 10A — ForexMath & ForexPaperBroker', () => {
  it('computes accurate pip values & required margins across XXX/USD, USD/XXX, Cross GBP/JPY, & XAU/USD', () => {
    const db = new ForexDatabase(':memory:');
    const rates = { EURUSD: 1.08426, GBPUSD: 1.265075, USDJPY: 150.0, GBPJPY: 190.0, XAUUSD: 2920.0 };

    // EURUSD 0.10 lot = 10,000 units * 0.0001 = $1.00 / pip
    const eurusd = db.getInstrument('EURUSD');
    expect(computePipValueUsd(eurusd, 0.1, 1.08432, rates)).toBeCloseTo(1.0, 6);
    expect(computeRequiredMarginUsd(eurusd, 0.1, 1.08432, 100, rates)).toBeCloseTo(108.432, 3);

    // USDJPY 0.10 lot @ 150.00 => (10,000 * 0.01) / 150 = $0.666667 / pip; Margin @ 1:100 = $100
    const usdjpy = db.getInstrument('USDJPY');
    expect(computePipValueUsd(usdjpy, 0.1, 150.0, rates)).toBeCloseTo(100 / 150, 6);
    expect(computeRequiredMarginUsd(usdjpy, 0.1, 150.0, 100, rates)).toBeCloseTo(100.0, 4);

    // Cross GBPJPY 0.10 lot => 10,000 * 0.01 * (1 / 150) = $0.666667 / pip; Margin = (10,000 * 190 / 150) / 100 = $126.6667
    const gbpjpy = db.getInstrument('GBPJPY');
    expect(computePipValueUsd(gbpjpy, 0.1, 190.0, rates)).toBeCloseTo(100 / 150, 6);
    expect(computeRequiredMarginUsd(gbpjpy, 0.1, 190.0, 100, rates)).toBeCloseTo((10_000 * 190) / 150 / 100, 3);

    // XAUUSD 0.10 lot (10 oz, pip=0.10) => $1.00 / pip; Margin = (10 * 2920) / 100 = $292.00
    const xauusd = db.getInstrument('XAUUSD');
    expect(computePipValueUsd(xauusd, 0.1, 2920.0, rates)).toBeCloseTo(1.0, 6);
    expect(computeRequiredMarginUsd(xauusd, 0.1, 2920.0, 100, rates)).toBeCloseTo(292.0, 3);

    db.close();
  });

  it('detects pure integer-UTC Forex sessions and triple-swap Wednesday rollover accurately', () => {
    // 2025-01-15 (Wednesday) 14:30 UTC -> London + NY Overlap
    const wed1430 = Date.UTC(2025, 0, 15, 14, 30, 0) * 1000;
    const sess = detectActiveUtcSessions(wed1430);
    expect(sess.primary_session).toBe('OVERLAP_LDN_NY');
    expect(sess.is_london_ny_overlap).toBe(true);
    expect(sess.active_sessions).toContain('LONDON');
    expect(sess.active_sessions).toContain('NEW_YORK');

    // Rollover crossing Wednesday 22:00 UTC charges 3 swap days
    const wed2100 = Date.UTC(2025, 0, 15, 21, 0, 0) * 1000;
    const wed2300 = Date.UTC(2025, 0, 15, 23, 0, 0) * 1000;
    const wedRoll = countRolloverSwapDays(wed2100, wed2300, 22, 3);
    expect(wedRoll.rollover_events).toBe(1);
    expect(wedRoll.swap_days).toBe(3);

    // Rollover crossing Thursday 22:00 UTC charges 1 swap day
    const thu2100 = Date.UTC(2025, 0, 16, 21, 0, 0) * 1000;
    const thu2300 = Date.UTC(2025, 0, 16, 23, 0, 0) * 1000;
    const thuRoll = countRolloverSwapDays(thu2100, thu2300, 22, 3);
    expect(thuRoll.rollover_events).toBe(1);
    expect(thuRoll.swap_days).toBe(1);
  });

  it('executes BUY @ Ask, validates Set BEP & Partial Close, and enforces SL_FIRST_CONSERVATIVE on same-bar TP+SL collision', () => {
    const db = new ForexDatabase(':memory:');
    const broker = new ForexPaperBroker(db);
    const quotes = makeQuotes();
    const ts = quotes.get('EURUSD')!.timestamp_us;

    const { position } = broker.placeOrder(
      {
        account_id: DEFAULT_ACCOUNT_ID,
        symbol: 'EURUSD',
        side: 'BUY',
        order_type: 'MARKET',
        lot_size: 0.2,
        tp_price: 1.08832, // +40 pips
        sl_price: 1.08232, // -20 pips
        timestamp_us: ts,
      },
      quotes,
    );

    expect(position).not.toBeNull();
    // Phase 10.1: Market BUY filled at ASK (1.08432) + asymmetric slippage (0.2 pip = 0.00002) = 1.08434
    expect(position!.open_price).toBeCloseTo(1.08434, 5);

    // Before moving into profit, Set BEP must reject
    expect(() => broker.setBreakEven(position!.position_id, quotes)).toThrow(ForexBrokerError);

    // Price rallies +25 pips -> Set BEP succeeds and Partial Close 0.10 lot realizes profit
    const ralliedQuotes = makeQuotes({
      EURUSD: { bid: 1.08682, ask: 1.08694, mid: 1.08688 },
    });
    const bepPos = broker.setBreakEven(position!.position_id, ralliedQuotes);
    expect(bepPos.sl_price).toBeGreaterThan(position!.open_price); // covers commission

    const { remaining, closed_slice } = broker.partialClosePosition(
      position!.position_id,
      0.1,
      ralliedQuotes,
      ts + 3_600_000_000,
    );
    expect(remaining.lot_size).toBeCloseTo(0.1, 4);
    expect(closed_slice.close_reason).toBe('PARTIAL_CLOSE');
    expect(closed_slice.realized_pips).toBeCloseTo(24.8, 1);
    expect(closed_slice.net_pnl_usd).toBeGreaterThan(23.8); // ~$24.80 - $0.70 comm

    // Now simulate a volatile bar whose range hits BOTH SL (bepPos.sl_price) and TP (1.08832)
    // Strict anti-bias policy MUST close via SL_HIT with SL_FIRST_CONSERVATIVE note
    const collisionBar: ReplayOhlcBar = {
      symbol: 'EURUSD',
      timeframe: '1h',
      start_time_us: ts + 3_600_000_000,
      timestamp_us: ts + 7_200_000_000,
      open: 1.0868,
      high: 1.0895, // above TP
      low: 1.082, // below SL
      close: 1.0875,
      volume: 4200,
      spread_price: 0.00012,
    };

    const events = broker.evaluateMarketBar(collisionBar, ralliedQuotes, DEFAULT_ACCOUNT_ID);
    const closeEv = events.find((e) => e.event_type === 'POSITION_CLOSED');
    expect(closeEv?.close_reason).toBe('SL_HIT');

    const finalPos = db.getPosition(remaining.position_id);
    expect(finalPos?.status).toBe('CLOSED');
    expect(finalPos?.close_reason).toBe('SL_HIT');
    expect(finalPos?.intrabar_policy_note).toBe('SL_FIRST_CONSERVATIVE');

    db.close();
  });

  it('triggers BUY_STOP with realistic gap slippage and enforces Context Shock Guard unless acknowledged', () => {
    const db = new ForexDatabase(':memory:');
    const broker = new ForexPaperBroker(db);
    const quotes = makeQuotes();
    const ts = quotes.get('EURUSD')!.timestamp_us;

    // Context Shock Guard active without acknowledgement -> 409 error
    expect(() =>
      broker.placeOrder(
        {
          account_id: DEFAULT_ACCOUNT_ID,
          symbol: 'EURUSD',
          side: 'BUY',
          order_type: 'BUY_STOP',
          lot_size: 0.1,
          limit_or_stop_price: 1.086,
          timestamp_us: ts,
          acknowledge_context_warning: false,
        },
        quotes,
        {
          regime: 'HIGH_IMPACT_EVENT_IMMINENT',
          warning_active: true,
          headline_summary: 'US CPI in 10m',
          sentiment_score: -0.2,
          confidence_score: 0.8,
          upcoming_high_impact_event: 'US Core CPI',
          minutes_to_event: 10,
        },
      ),
    ).toThrow(/Shock Guard active/);

    // Place BUY_STOP @ 1.08600 with acknowledgement
    const { order, position } = broker.placeOrder(
      {
        account_id: DEFAULT_ACCOUNT_ID,
        symbol: 'EURUSD',
        side: 'BUY',
        order_type: 'BUY_STOP',
        lot_size: 0.1,
        limit_or_stop_price: 1.086,
        tp_price: 1.09,
        sl_price: 1.084,
        timestamp_us: ts,
        acknowledge_context_warning: true,
      },
      quotes,
    );
    expect(order.status).toBe('PENDING');
    expect(position).toBeNull();

    // Market gaps UP directly to open Bid=1.0868 (Ask=1.08692 > 1.08600 stop) -> fills at gap Ask!
    const gapBar: ReplayOhlcBar = {
      symbol: 'EURUSD',
      timeframe: '1h',
      start_time_us: ts,
      timestamp_us: ts + 3_600_000_000,
      open: 1.0868,
      high: 1.0875,
      low: 1.0865,
      close: 1.0872,
      volume: 3500,
      spread_price: 0.00012,
    };
    const gapQuotes = makeQuotes({
      EURUSD: { bid: 1.0872, ask: 1.08732, mid: 1.08726 },
    });
    const events = broker.evaluateMarketBar(gapBar, gapQuotes, DEFAULT_ACCOUNT_ID);
    expect(events.some((e) => e.event_type === 'ORDER_FILLED')).toBe(true);

    const openPos = db.listPositions(DEFAULT_ACCOUNT_ID, 'OPEN');
    expect(openPos.length).toBe(1);
    expect(openPos[0].open_price).toBeCloseTo(1.08692, 5); // realistic gap slippage above 1.08600

    db.close();
  });

  it('executes automatic STOP_OUT closing largest losing position when Margin Level <= 50%', () => {
    const db = new ForexDatabase(':memory:');
    const broker = new ForexPaperBroker(db);
    const quotes = makeQuotes();
    const ts = quotes.get('EURUSD')!.timestamp_us;

    // Open large 5.0 lot BUY on EURUSD (Margin = $5,421.60 on $10,000 balance)
    broker.placeOrder(
      {
        account_id: DEFAULT_ACCOUNT_ID,
        symbol: 'EURUSD',
        side: 'BUY',
        order_type: 'MARKET',
        lot_size: 5.0,
        timestamp_us: ts,
      },
      quotes,
    );

    // Crash EURUSD by -150 pips (-$7,500 floating loss => Equity ~$2,500 / Margin $5,421.60 = 46.1% <= 50%)
    const crashQuotes = makeQuotes({
      EURUSD: { bid: 1.06932, ask: 1.06944, mid: 1.06938 },
    });
    const crashBar: ReplayOhlcBar = {
      symbol: 'EURUSD',
      timeframe: '1h',
      start_time_us: ts,
      timestamp_us: ts + 3_600_000_000,
      open: 1.08,
      high: 1.081,
      low: 1.069,
      close: 1.06932,
      volume: 9000,
      spread_price: 0.00012,
    };

    const events = broker.evaluateMarketBar(crashBar, crashQuotes, DEFAULT_ACCOUNT_ID);
    expect(events.some((e) => e.event_type === 'STOP_OUT')).toBe(true);
    expect(db.listPositions(DEFAULT_ACCOUNT_ID, 'OPEN').length).toBe(0);
    const closed = db.listPositions(DEFAULT_ACCOUNT_ID, 'CLOSED');
    expect(closed[0].close_reason).toBe('STOP_OUT');

    db.close();
  });

  it('applies asymmetric Market Order slippage (0 on ZERO_FRICTION) and auto-evaluates TP/SL on live quote ticks', () => {
    const db = new ForexDatabase(':memory:');
    const broker = new ForexPaperBroker(db);
    const quotes = makeQuotes();
    const ts = quotes.get('EURUSD')!.timestamp_us;

    // 1. Standard FOREX_MAJOR: BUY fills above Ask (+0.2p), SELL fills below Bid (-0.2p)
    const buyRes = broker.placeOrder(
      {
        account_id: DEFAULT_ACCOUNT_ID,
        symbol: 'EURUSD',
        side: 'BUY',
        order_type: 'MARKET',
        lot_size: 0.1,
        tp_price: 1.0865,
        sl_price: 1.082,
        timestamp_us: ts,
      },
      quotes,
    );
    expect(buyRes.order.requested_price).toBeCloseTo(1.08432, 5);
    expect(buyRes.order.slippage_pips).toBeCloseTo(0.2, 2);
    expect(buyRes.position!.open_price).toBeCloseTo(1.08434, 5);

    const sellRes = broker.placeOrder(
      {
        account_id: DEFAULT_ACCOUNT_ID,
        symbol: 'EURUSD',
        side: 'SELL',
        order_type: 'MARKET',
        lot_size: 0.1,
        timestamp_us: ts,
      },
      quotes,
    );
    expect(sellRes.order.requested_price).toBeCloseTo(1.0842, 5);
    expect(sellRes.order.slippage_pips).toBeCloseTo(0.2, 2);
    expect(sellRes.position!.open_price).toBeCloseTo(1.08418, 5);

    // 2. Live Quote Tick rallies above BUY TP (1.0865) -> evaluateLiveQuoteTick closes BUY with TP_HIT
    const nextQuote: FxQuote = {
      ...quotes.get('EURUSD')!,
      bid: 1.0867,
      ask: 1.08682,
      mid: 1.08676,
      timestamp_us: ts + 10_000_000,
      source: 'LIVE_PUBLIC',
    };
    const nextQuotes = makeQuotes({ EURUSD: nextQuote });
    const tickEvents = broker.evaluateLiveQuoteTick(1.0842, nextQuote, nextQuotes, DEFAULT_ACCOUNT_ID);
    expect(tickEvents.some((e) => e.event_type === 'POSITION_CLOSED' && e.close_reason === 'TP_HIT')).toBe(true);
    expect(db.getPosition(buyRes.position!.position_id)?.close_reason).toBe('TP_HIT');

    // 3. ZERO_FRICTION preset enforces exact 0.0 market slippage
    db.resetAccount({
      account_id: DEFAULT_ACCOUNT_ID,
      label: 'Zero Friction Test',
      initial_balance_usd: 10_000,
      leverage: 100,
      friction_preset_key: 'ZERO_FRICTION',
      timestamp_us: ts + 20_000_000,
    });
    const zeroRes = broker.placeOrder(
      {
        account_id: DEFAULT_ACCOUNT_ID,
        symbol: 'EURUSD',
        side: 'BUY',
        order_type: 'MARKET',
        lot_size: 0.1,
        timestamp_us: ts + 20_000_000,
      },
      quotes,
    );
    expect(zeroRes.order.slippage_pips).toBe(0);
    expect(zeroRes.position!.open_price).toBeCloseTo(1.08432, 5);

    db.close();
  });
});
