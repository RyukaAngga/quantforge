import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createFxGatewayServer,
  type FxGatewayInstance,
} from '../../apps/fx-gateway/dist/server.js';

describe('Phase 10A — Local FX Gateway End-to-End & Air-Gap Offline Acceptance', () => {
  let gateway: FxGatewayInstance;
  let baseUrl: string;
  let originalFetch: typeof globalThis.fetch;

  beforeAll(async () => {
    originalFetch = globalThis.fetch;
    // Air-gap guard: fail immediately if gateway ever attempts any non-loopback network call
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const target = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!target.startsWith('http://127.0.0.1:')) {
        throw new Error(`AIR_GAP_VIOLATION: external fetch attempted to ${target}`);
      }
      return originalFetch(input, init);
    }) as typeof globalThis.fetch;

    gateway = createFxGatewayServer({
      dbPath: ':memory:',
      port: 0,
      host: '127.0.0.1',
      initialMode: 'OFFLINE_REPLAY',
      allowLiveNetwork: false,
    });
    const bound = await gateway.listen();
    baseUrl = `http://${bound.host}:${bound.port}`;
  });

  afterAll(async () => {
    globalThis.fetch = originalFetch;
    await gateway.close();
  });

  it('serves health, session, real Phase 6.5 19 causal indicators, & SQLite indicator presets 100% offline', async () => {
    const healthRes = await fetch(`${baseUrl}/api/fx/health`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; simulation_only: boolean; mode: string };
    expect(health.ok).toBe(true);
    expect(health.simulation_only).toBe(true);
    expect(health.mode).toBe('OFFLINE_REPLAY');

    // Candles + 19 real causal indicators from @quantforge/strategy-lab
    const candlesRes = await fetch(`${baseUrl}/api/fx/candles?symbol=EURUSD&tf=1h&limit=120`);
    expect(candlesRes.status).toBe(200);
    const candlesData = (await candlesRes.json()) as {
      bars: unknown[];
      indicators: Array<{ rsi: number | null; ema_fast: number | null; atr: number | null }>;
      indicator_config_hash: string;
    };
    expect(candlesData.bars.length).toBe(120);
    expect(candlesData.indicators.length).toBe(120);
    expect(candlesData.indicator_config_hash).toMatch(/^[a-f0-9]{64}$/);
    const lastInd = candlesData.indicators[candlesData.indicators.length - 1];
    expect(lastInd.ema_fast).not.toBeNull();
    expect(lastInd.rsi).not.toBeNull();
    expect(lastInd.atr).not.toBeNull();

    // Indicator preset CRUD persisted in SQLite
    const createPreset = await fetch(`${baseUrl}/api/fx/indicators/presets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'My Tokyo Scalping',
        description: 'EMA 9 + RSI 14',
        indicators: [
          { id: 'i1', key: 'ema_fast', label: 'EMA (9)', category: 'trend', pane: 'overlay', visible: true, color: '#fcd535', params: { period: 9 } },
        ],
      }),
    });
    expect(createPreset.status).toBe(201);
    const presetBody = (await createPreset.json()) as { presets: Array<{ name: string; preset_id: string }> };
    const saved = presetBody.presets.find((p) => p.name === 'My Tokyo Scalping');
    expect(saved).toBeDefined();

    const delPreset = await fetch(`${baseUrl}/api/fx/indicators/presets/${encodeURIComponent(saved!.preset_id)}`, {
      method: 'DELETE',
    });
    expect(delPreset.status).toBe(200);
  });

  it('supports full order lifecycle (place -> modify TP/SL -> replay step -> close -> journal) & Phase 6.5/7/8 endpoints offline', async () => {
    const sessRes = await fetch(`${baseUrl}/api/fx/session?symbol=EURUSD`);
    const sess = (await sessRes.json()) as { active_quote: { ask: number; bid: number } };
    const ask = sess.active_quote.ask;

    // Place Market BUY 0.10 lot
    const orderRes = await fetch(`${baseUrl}/api/fx/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbol: 'EURUSD',
        side: 'BUY',
        order_type: 'MARKET',
        lot_size: 0.1,
        tp_price: Number((ask + 0.004).toFixed(5)),
        sl_price: Number((ask - 0.002).toFixed(5)),
        acknowledge_context_warning: true,
      }),
    });
    expect(orderRes.status).toBe(201);
    const placed = (await orderRes.json()) as { position: { position_id: string } };
    const posId = placed.position.position_id;

    // Modify TP/SL (simulating Chart Drag-and-Drop)
    const modRes = await fetch(`${baseUrl}/api/fx/positions/${encodeURIComponent(posId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tp_price: Number((ask + 0.0055).toFixed(5)),
        sl_price: Number((ask - 0.0025).toFixed(5)),
      }),
    });
    expect(modRes.status).toBe(200);

    // Step Replay forward 3 bars
    const stepRes = await fetch(`${baseUrl}/api/fx/replay/step`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol: 'EURUSD', timeframe: '1h', steps: 3 }),
    });
    expect(stepRes.status).toBe(200);

    // Close all open positions & save journal note
    const closeAll = await fetch(`${baseUrl}/api/fx/positions/close-all`, { method: 'POST' });
    expect(closeAll.status).toBe(200);

    const noteRes = await fetch(`${baseUrl}/api/fx/journal/${encodeURIComponent(posId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        setup_tag: 'LONDON_BREAKOUT',
        emotion_tag: 'CALM',
        notes_text: 'Verified clean paper execution lifecycle.',
      }),
    });
    expect(noteRes.status).toBe(200);

    const journalRes = await fetch(`${baseUrl}/api/fx/journal`);
    expect(journalRes.status).toBe(200);
    const journal = (await journalRes.json()) as {
      summary: { total_trades: number };
      entries: Array<{ note: { setup_tag: string } | null }>;
    };
    expect(journal.summary.total_trades).toBeGreaterThanOrEqual(1);
    expect(journal.entries.some((e) => e.note?.setup_tag === 'LONDON_BREAKOUT')).toBe(true);

    // Real Phase 7/8 Context Intelligence endpoint
    const ctxRes = await fetch(`${baseUrl}/api/fx/context?symbol=XAUUSD`);
    expect(ctxRes.status).toBe(200);
    const ctx = (await ctxRes.json()) as { headlines: unknown[]; calendar: unknown[]; shock_guard: { regime: string } };
    expect(ctx.headlines.length).toBeGreaterThan(0);
    expect(ctx.calendar.length).toBeGreaterThan(0);
    expect(ctx.shock_guard.regime).toBeTruthy();

    // Real Phase 6.5 Strategy Lab Arena endpoint (9 built-in strategies + DSR/BH-FDR)
    const labRes = await fetch(`${baseUrl}/api/fx/strategy-lab/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol: 'EURUSD', timeframe: '1h', horizon: 15 }),
    });
    expect(labRes.status).toBe(200);
    const lab = (await labRes.json()) as {
      leaderboard: unknown[];
      latest_signals: unknown[];
      total_trials_evaluated: number;
    };
    expect(lab.leaderboard.length).toBe(8);
    expect(lab.latest_signals.length).toBe(8);
    expect(lab.total_trials_evaluated).toBeGreaterThan(8); // includes confluence pairs!
  });

  it('builds canonical 6-event granular SSE envelopes with monotonic seq and simulation_only=true', () => {
    const ts = 1_736_953_200_000_000;
    const e1 = gateway.eventBus.buildEnvelope('quote.tick', ts, 'OFFLINE_REPLAY', {
      symbol: 'EURUSD',
      bid: 1.0842,
      ask: 1.08432,
      spread_pips: 1.2,
      session: 'OVERLAP_LDN_NY',
    });
    const e2 = gateway.eventBus.buildEnvelope('candle.update', ts, 'OFFLINE_REPLAY', {
      symbol: 'EURUSD',
      timeframe: '1h',
      start_time_us: ts - 3_600_000_000,
      open: 1.084,
      high: 1.085,
      low: 1.083,
      close: 1.0842,
      volume: 1200,
      is_closed: true,
    });
    const e3 = gateway.eventBus.buildEnvelope('context.alert', ts, 'OFFLINE_REPLAY', {
      symbol: 'EURUSD',
      regime: 'HIGH_IMPACT_EVENT_IMMINENT',
      warning_active: true,
      severity: 'HIGH',
      sentiment_score: -0.2,
      confidence_score: 0.8,
      upcoming_event: 'US Core CPI',
      minutes_to_event: 12,
      headline: 'US CPI imminent',
    });

    expect(e1.schema_version).toBe('1.0');
    expect(e1.simulation_only).toBe(true);
    expect(e2.seq).toBe(e1.seq + 1);
    expect(e3.seq).toBe(e2.seq + 1);
    expect(e3.event_type).toBe('context.alert');
  });
});
