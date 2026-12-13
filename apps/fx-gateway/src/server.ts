/**
 * QuantForge Phase 10 — Local Loopback HTTP + SSE API Gateway (127.0.0.1:4010).
 *
 * Strictly local paper-trading gateway: zero live broker routing, zero exchange credentials,
 * zero external AI/LLM APIs, zero third-party runtime dependencies.
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { URL } from 'node:url';
import {
  DEFAULT_ACCOUNT_ID,
  DEFAULT_DEMO_PROFILES,
  ForexDatabase,
} from './db/ForexDatabase.js';
import { ForexBrokerError, ForexPaperBroker } from './engine/ForexPaperBroker.js';
import { MarketDataHub, TIMEFRAME_US } from './engine/MarketDataHub.js';
import { detectActiveUtcSessions, roundTo } from './engine/ForexMath.js';
import {
  computeRealCausalIndicators,
  evaluateRealMarketContext,
  runRealStrategyLabArena,
} from './engine/QuantForgeBridge.js';
import { StreamEventBus } from './engine/StreamEventBus.js';
import type {
  EvaluationEvent,
  FeedMode,
  ForexOrderType,
  ForexPositionStatus,
  ForexSide,
  FxPosition,
  IndicatorItemConfig,
  TimeframeKey,
  TradingSessionName,
} from './types.js';

export interface FxGatewayOptions {
  readonly dbPath: string;
  readonly port?: number;
  readonly host?: string;
  readonly initialMode?: FeedMode;
  readonly allowLiveNetwork?: boolean;
  readonly enableLiveScheduler?: boolean;
  readonly holdoutLockFilePath?: string;
}

export interface FxGatewayInstance {
  readonly server: http.Server;
  readonly db: ForexDatabase;
  readonly broker: ForexPaperBroker;
  readonly marketHub: MarketDataHub;
  readonly eventBus: StreamEventBus;
  listen(): Promise<{ host: string; port: number }>;
  close(): Promise<void>;
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(body);
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 1_048_576) {
      throw new ForexBrokerError('PAYLOAD_TOO_LARGE', 'Request payload exceeds 1 MB', 413);
    }
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new ForexBrokerError('INVALID_JSON', 'Malformed JSON request body', 400);
  }
}

function readHoldoutLockStatus(lockPath?: string): { readonly status: string; readonly unlock_count: number } {
  if (!lockPath) return { status: 'LOCKED', unlock_count: 0 };
  try {
    const raw = fs.readFileSync(lockPath, 'utf8');
    const parsed = JSON.parse(raw) as { status?: string; unlock_count?: number };
    return {
      status: String(parsed.status ?? 'LOCKED'),
      unlock_count: Number(parsed.unlock_count ?? 0),
    };
  } catch {
    return { status: 'LOCKED', unlock_count: 0 };
  }
}

function parseTimeframe(val: string | null): TimeframeKey {
  if (val && Object.prototype.hasOwnProperty.call(TIMEFRAME_US, val)) {
    return val as TimeframeKey;
  }
  return '1h';
}

export function createFxGatewayServer(options: FxGatewayOptions): FxGatewayInstance {
  const db = new ForexDatabase(options.dbPath);
  const broker = new ForexPaperBroker(db);
  const marketHub = new MarketDataHub({
    instruments: db.listInstruments(),
    initialMode: options.initialMode ?? 'OFFLINE_REPLAY',
    allowLiveNetwork: options.allowLiveNetwork ?? true,
  });

  const eventBus = new StreamEventBus();
  let shockGuardSimToggle = false;
  let liveSchedulerTimer: ReturnType<typeof setInterval> | null = null;
  let microTickTimer: ReturnType<typeof setInterval> | null = null;
  let streamPaused = false;
  let streamSpeed: 1 | 3 | 10 = 1;
  let activeStreamSymbol = 'EURUSD';
  let activeStreamTimeframe: TimeframeKey = '1h';

  const broadcastEvent = (type: string, data: unknown) => {
    eventBus.broadcastRaw(type, data);
  };

  const emitPositionPnlSnapshot = (timestampUs: number, source: FeedMode) => {
    const quotes = marketHub.getQuotesMap();
    const telemetry = broker.getAccountTelemetry(quotes, DEFAULT_ACCOUNT_ID);
    const openPositions = broker.getLiveOpenPositions(quotes, DEFAULT_ACCOUNT_ID);
    eventBus.emitGranular('position.pnl', timestampUs, source, {
      account_id: telemetry.account_id,
      equity_usd: telemetry.equity_usd,
      used_margin_usd: telemetry.used_margin_usd,
      free_margin_usd: telemetry.free_margin_usd,
      margin_level_pct: telemetry.margin_level_pct,
      margin_call_active: telemetry.margin_call_active,
      positions: openPositions.map((p) => ({
        position_id: p.position_id,
        symbol: p.symbol,
        mark_price: p.mark_price,
        floating_pips: p.floating_pips,
        floating_pnl_usd: p.floating_pnl_usd,
        accrued_swap_usd: p.accrued_swap_usd,
      })),
    });
  };

  const emitClosedPositionEvent = (closed: FxPosition, timestampUs: number, source: FeedMode) => {
    const acct = db.getAccount(DEFAULT_ACCOUNT_ID);
    eventBus.emitGranular('position.closed', timestampUs, source, {
      position_id: closed.position_id,
      symbol: closed.symbol,
      side: closed.side,
      lot_size: closed.lot_size,
      open_price: closed.open_price,
      close_price: closed.close_price ?? closed.open_price,
      close_reason: closed.close_reason ?? 'MANUAL_CLOSE',
      intrabar_policy_note: closed.intrabar_policy_note,
      realized_pips: closed.realized_pips ?? 0,
      gross_pnl_usd: closed.gross_pnl_usd ?? 0,
      commission_usd: closed.commission_usd,
      accrued_swap_usd: closed.accrued_swap_usd,
      net_pnl_usd: closed.net_pnl_usd ?? 0,
      new_balance_usd: acct.balance_usd,
    });
  };

  const emitContextAlertForSymbol = (symbol: string, timestampUs: number, source: FeedMode) => {
    const inst = db.getInstrument(symbol);
    const ctx = evaluateRealMarketContext(inst, timestampUs, shockGuardSimToggle);
    eventBus.emitGranular('context.alert', timestampUs, source, {
      symbol: inst.symbol,
      regime: ctx.shock_guard.regime,
      warning_active: ctx.shock_guard.warning_active,
      severity: ctx.shock_guard.warning_active ? 'HIGH' : 'INFO',
      sentiment_score: ctx.shock_guard.sentiment_score,
      confidence_score: ctx.shock_guard.confidence_score,
      upcoming_event: ctx.shock_guard.upcoming_high_impact_event,
      minutes_to_event: ctx.shock_guard.minutes_to_event,
      headline: ctx.shock_guard.headline_summary,
    });
  };

  const emitBrokerEvents = (evs: readonly EvaluationEvent[], source: FeedMode) => {
    for (const ev of evs) {
      if (ev.event_type === 'ORDER_FILLED') {
        const pos = db.getPosition(ev.entity_id);
        const ord = pos ? db.getOrder(pos.entry_order_id) : null;
        if (pos && ord) {
          eventBus.emitGranular('order.filled', ev.timestamp_us, source, {
            order_id: ord.order_id,
            position_id: pos.position_id,
            symbol: pos.symbol,
            side: pos.side,
            order_type: ord.order_type,
            lot_size: pos.lot_size,
            requested_price: ord.requested_price,
            fill_price: pos.open_price,
            slippage_pips: ord.slippage_pips,
            commission_usd: pos.commission_usd,
            margin_locked_usd: pos.margin_locked_usd,
          });
        }
      } else if (ev.event_type === 'POSITION_CLOSED' || ev.event_type === 'STOP_OUT') {
        const closed = db.getPosition(ev.entity_id);
        if (closed) {
          emitClosedPositionEvent(closed, ev.timestamp_us, source);
        }
      }
    }
  };

  const refreshLiveQuotesAndEvaluate = async () => {
    if (marketHub.getMode() !== 'LIVE_PUBLIC') return;
    const prevBids = new Map<string, number>();
    for (const [sym, q] of marketHub.getQuotesMap().entries()) {
      prevBids.set(sym, q.bid);
    }
    await marketHub.refreshLiveQuotesIfEnabled();
    const quotes = marketHub.getQuotesMap();
    let anyChanged = false;
    let latestTs = 0;

    for (const [sym, q] of quotes.entries()) {
      const prevBid = prevBids.get(sym) ?? q.bid;
      if (q.source === 'LIVE_PUBLIC' && q.bid !== prevBid) {
        anyChanged = true;
        latestTs = Math.max(latestTs, q.timestamp_us);
        const sess = detectActiveUtcSessions(q.timestamp_us).primary_session;
        eventBus.emitGranular('quote.tick', q.timestamp_us, 'LIVE_PUBLIC', {
          symbol: q.symbol,
          bid: q.bid,
          ask: q.ask,
          spread_pips: q.spread_pips,
          session: sess,
        });
        const evs = broker.evaluateLiveQuoteTick(prevBid, q, quotes, DEFAULT_ACCOUNT_ID);
        if (evs.length > 0) {
          emitBrokerEvents(evs, 'LIVE_PUBLIC');
        }
        if (sym === activeStreamSymbol) {
          const latestBar = marketHub.getLatestBar(sym, activeStreamTimeframe);
          if (latestBar) {
            eventBus.emitGranular('candle.update', q.timestamp_us, 'LIVE_PUBLIC', {
              symbol: latestBar.symbol,
              timeframe: latestBar.timeframe,
              start_time_us: latestBar.start_time_us,
              open: latestBar.open,
              high: latestBar.high,
              low: latestBar.low,
              close: latestBar.close,
              volume: latestBar.volume,
              is_closed: false,
            });
          }
        }
      }
    }

    if (anyChanged && latestTs > 0) {
      emitPositionPnlSnapshot(latestTs, 'LIVE_PUBLIC');
      broadcastEvent('session_update', buildSessionPayload());
    }
  };

  const buildSessionPayload = (symbolParam?: string) => {
    const quotes = marketHub.getQuotesMap();
    const activeSymbol = (symbolParam || 'EURUSD').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const activeInst = db.getInstrument(activeSymbol);
    const activeQuote = marketHub.getQuote(activeInst.symbol);
    const telemetry = broker.getAccountTelemetry(quotes, DEFAULT_ACCOUNT_ID);
    const openPositions = broker.getLiveOpenPositions(quotes, DEFAULT_ACCOUNT_ID);
    const pendingOrders = db.listOrders(DEFAULT_ACCOUNT_ID, 'PENDING');
    const recentClosed = db.listPositions(DEFAULT_ACCOUNT_ID, 'CLOSED').slice(0, 40);
    const session = detectActiveUtcSessions(activeQuote.timestamp_us);
    const context = evaluateRealMarketContext(activeInst, activeQuote.timestamp_us, shockGuardSimToggle);

    return {
      mode: marketHub.getMode(),
      live_error: marketHub.getLastLiveError(),
      simulation_only: true,
      holdout_lock: readHoldoutLockStatus(options.holdoutLockFilePath),
      session_clock: session,
      account: telemetry,
      demo_profiles: DEFAULT_DEMO_PROFILES,
      instruments: db.listInstruments(),
      quotes: Object.fromEntries(quotes.entries()),
      active_symbol: activeInst.symbol,
      active_quote: activeQuote,
      shock_guard: context.shock_guard,
      open_positions: openPositions,
      pending_orders: pendingOrders,
      recent_closed: recentClosed,
    };
  };

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = url.pathname;
    const method = req.method ?? 'GET';

    try {
      // 1. Health & Guardrails
      if (method === 'GET' && pathname === '/api/fx/health') {
        sendJson(res, 200, {
          ok: true,
          service: '@quantforge/fx-gateway',
          simulation_only: true,
          mode: marketHub.getMode(),
          holdout_lock: readHoldoutLockStatus(options.holdoutLockFilePath),
          instruments_count: db.listInstruments().length,
        });
        return;
      }

      // 2. SSE Stream
      if (method === 'GET' && pathname === '/api/fx/stream') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'Access-Control-Allow-Origin': '*',
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ schema_version: '1.0', mode: marketHub.getMode(), simulation_only: true })}\n\n`);
        eventBus.addClient(res);
        req.on('close', () => {
          eventBus.removeClient(res);
        });
        return;
      }

      // 3. Full Session Snapshot
      if (method === 'GET' && pathname === '/api/fx/session') {
        const refresh = url.searchParams.get('refresh') === '1';
        if (refresh) {
          await refreshLiveQuotesAndEvaluate();
        }
        sendJson(res, 200, buildSessionPayload(url.searchParams.get('symbol') ?? undefined));
        return;
      }

      // 4. Switch Data Mode (OFFLINE_REPLAY / LIVE_PUBLIC) or Shock Guard Sim
      if (method === 'POST' && pathname === '/api/fx/mode') {
        const body = await readJsonBody(req);
        if (typeof body.mode === 'string' && (body.mode === 'OFFLINE_REPLAY' || body.mode === 'LIVE_PUBLIC')) {
          marketHub.setMode(body.mode);
          if (body.mode === 'LIVE_PUBLIC') {
            marketHub.startBinancePublicWebSocket();
            await marketHub.refreshLiveQuotesIfEnabled();
          } else {
            marketHub.stopBinancePublicWebSocket();
          }
        }
        if (typeof body.shock_guard_sim === 'boolean') {
          shockGuardSimToggle = body.shock_guard_sim;
          emitContextAlertForSymbol('EURUSD', marketHub.getCurrentTimestampUs(), marketHub.getMode());
        }
        const snap = buildSessionPayload();
        broadcastEvent('session_update', snap);
        sendJson(res, 200, snap);
        return;
      }

      // 4b. Stream Real-Time Playback Controls (Active Symbol/TF, Pause/Resume, Speed 1x/3x/10x)
      if (method === 'POST' && pathname === '/api/fx/stream/control') {
        const body = await readJsonBody(req);
        if (typeof body.paused === 'boolean') streamPaused = body.paused;
        if (body.speed === 1 || body.speed === 3 || body.speed === 10) streamSpeed = body.speed;
        if (typeof body.active_symbol === 'string' && body.active_symbol.trim()) {
          activeStreamSymbol = body.active_symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
        }
        if (typeof body.active_timeframe === 'string') {
          activeStreamTimeframe = parseTimeframe(body.active_timeframe);
        }
        sendJson(res, 200, {
          paused: streamPaused,
          speed: streamSpeed,
          active_symbol: activeStreamSymbol,
          active_timeframe: activeStreamTimeframe,
        });
        return;
      }

      // 5. Reset / Switch Demo Account Profile
      if (method === 'POST' && pathname === '/api/fx/account/profile') {
        const body = await readJsonBody(req);
        const profileKey = typeof body.profile_key === 'string' ? body.profile_key : null;
        const presetProfile = DEFAULT_DEMO_PROFILES.find((p) => p.profile_key === profileKey);
        const initialBalance = Number(
          body.initial_balance_usd ?? presetProfile?.initial_balance_usd ?? 10_000,
        );
        const leverage = Number(body.leverage ?? presetProfile?.leverage ?? 100);
        const label = String(body.label ?? presetProfile?.label ?? `Demo Custom $${initialBalance} (1:${leverage})`);
        const frictionKey = String(
          body.friction_preset_key ?? presetProfile?.friction_preset_key ?? 'FOREX_MAJOR',
        );
        const marginCallPct = Number(body.margin_call_pct ?? 100);
        const stopOutPct = Number(body.stop_out_pct ?? 50);

        if (!Number.isFinite(initialBalance) || initialBalance < 100) {
          throw new ForexBrokerError('INVALID_BALANCE', 'initial_balance_usd must be >= 100');
        }
        if (!Number.isFinite(leverage) || leverage < 1 || leverage > 500) {
          throw new ForexBrokerError('INVALID_LEVERAGE', 'leverage must be between 1 and 500');
        }

        db.resetAccount({
          account_id: DEFAULT_ACCOUNT_ID,
          label,
          initial_balance_usd: initialBalance,
          leverage,
          friction_preset_key: frictionKey,
          margin_call_pct: marginCallPct,
          stop_out_pct: stopOutPct,
          timestamp_us: marketHub.getCurrentTimestampUs(),
        });

        const snap = buildSessionPayload();
        broadcastEvent('session_update', snap);
        sendJson(res, 200, snap);
        return;
      }

      // 6. Candles + Real 19 Causal Indicators (Phase 6.5)
      if (method === 'GET' && pathname === '/api/fx/candles') {
        const symbol = (url.searchParams.get('symbol') || 'EURUSD').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const tf = parseTimeframe(url.searchParams.get('tf'));
        const limit = Math.min(400, Math.max(30, Number(url.searchParams.get('limit') || 180)));
        const inst = db.getInstrument(symbol);
        const { bars, source, live_error } = await marketHub.getCandles(inst.symbol, tf, limit);

        // Parse optional indicator parameter overrides (e.g., ema_fast_period, rsi_period)
        const overrides: Record<string, number> = {};
        for (const [k, v] of url.searchParams.entries()) {
          if (k.startsWith('ind_')) {
            const n = Number(v);
            if (Number.isFinite(n) && n > 0) {
              overrides[k.slice(4)] = n;
            }
          }
        }

        const indicators = computeRealCausalIndicators(inst, bars, overrides);
        sendJson(res, 200, {
          symbol: inst.symbol,
          display_name: inst.display_name,
          timeframe: tf,
          source,
          live_error,
          quote: marketHub.getQuote(inst.symbol),
          indicator_config_hash: indicators.indicator_config_hash,
          bars,
          indicators: indicators.snapshots,
        });
        return;
      }

      // 7. Indicator Presets CRUD
      if (method === 'GET' && pathname === '/api/fx/indicators/presets') {
        sendJson(res, 200, { presets: db.listIndicatorPresets(DEFAULT_ACCOUNT_ID) });
        return;
      }

      if (method === 'POST' && pathname === '/api/fx/indicators/presets') {
        const body = await readJsonBody(req);
        const name = String(body.name ?? '').trim();
        if (!name) throw new ForexBrokerError('INVALID_PRESET_NAME', 'Preset name is required');
        const indicators = Array.isArray(body.indicators)
          ? (body.indicators as IndicatorItemConfig[])
          : [];
        const ts = marketHub.getCurrentTimestampUs();
        const presetId =
          typeof body.preset_id === 'string' && body.preset_id.trim()
            ? body.preset_id.trim()
            : `preset-custom-${ts}`;

        db.saveIndicatorPreset({
          preset_id: presetId,
          account_id: DEFAULT_ACCOUNT_ID,
          name,
          description: String(body.description ?? 'Custom local indicator preset'),
          indicators,
          is_builtin: false,
          created_at_us: ts,
        });
        sendJson(res, 201, { presets: db.listIndicatorPresets(DEFAULT_ACCOUNT_ID) });
        return;
      }

      if (method === 'DELETE' && pathname.startsWith('/api/fx/indicators/presets/')) {
        const presetId = decodeURIComponent(pathname.slice('/api/fx/indicators/presets/'.length));
        const deleted = db.deleteIndicatorPreset(presetId);
        sendJson(res, 200, { deleted, presets: db.listIndicatorPresets(DEFAULT_ACCOUNT_ID) });
        return;
      }

      // 8. Orders: Place, Modify, Cancel
      if (method === 'POST' && pathname === '/api/fx/orders') {
        const body = await readJsonBody(req);
        const symbol = String(body.symbol ?? 'EURUSD').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const inst = db.getInstrument(symbol);
        const quote = marketHub.getQuote(inst.symbol);
        const ctx = evaluateRealMarketContext(inst, quote.timestamp_us, shockGuardSimToggle);

        const result = broker.placeOrder(
          {
            account_id: DEFAULT_ACCOUNT_ID,
            symbol: inst.symbol,
            source_type: body.source_type === 'AUTO_SIGNAL' ? 'AUTO_SIGNAL' : 'MANUAL',
            signal_id: typeof body.signal_id === 'string' ? body.signal_id : null,
            side: String(body.side ?? 'BUY').toUpperCase() as ForexSide,
            order_type: String(body.order_type ?? 'MARKET').toUpperCase() as ForexOrderType,
            lot_size: Number(body.lot_size),
            limit_or_stop_price:
              body.limit_or_stop_price !== undefined && body.limit_or_stop_price !== null
                ? Number(body.limit_or_stop_price)
                : null,
            tp_price:
              body.tp_price !== undefined && body.tp_price !== null ? Number(body.tp_price) : null,
            sl_price:
              body.sl_price !== undefined && body.sl_price !== null ? Number(body.sl_price) : null,
            acknowledge_context_warning: Boolean(body.acknowledge_context_warning),
            timestamp_us: quote.timestamp_us,
          },
          marketHub.getQuotesMap(),
          ctx.shock_guard,
        );

        const session = buildSessionPayload(inst.symbol);
        if (result.position) {
          eventBus.emitGranular('order.filled', quote.timestamp_us, marketHub.getMode(), {
            order_id: result.order.order_id,
            position_id: result.position.position_id,
            symbol: result.position.symbol,
            side: result.position.side,
            order_type: result.order.order_type,
            lot_size: result.position.lot_size,
            requested_price: result.order.requested_price,
            fill_price: result.position.open_price,
            slippage_pips: result.order.slippage_pips,
            commission_usd: result.position.commission_usd,
            margin_locked_usd: result.position.margin_locked_usd,
          });
          emitPositionPnlSnapshot(quote.timestamp_us, marketHub.getMode());
        }
        broadcastEvent('session_update', session);
        sendJson(res, 201, { ...result, session });
        return;
      }

      if (method === 'PATCH' && pathname.startsWith('/api/fx/orders/')) {
        const orderId = decodeURIComponent(pathname.slice('/api/fx/orders/'.length));
        const body = await readJsonBody(req);
        const updated = broker.modifyPendingOrder(
          orderId,
          {
            entry_price_quote:
              body.entry_price_quote !== undefined ? Number(body.entry_price_quote) : undefined,
            tp_price:
              body.tp_price === undefined
                ? undefined
                : body.tp_price === null
                  ? null
                  : Number(body.tp_price),
            sl_price:
              body.sl_price === undefined
                ? undefined
                : body.sl_price === null
                  ? null
                  : Number(body.sl_price),
          },
          marketHub.getQuotesMap(),
        );
        const session = buildSessionPayload(updated.symbol);
        broadcastEvent('session_update', session);
        sendJson(res, 200, { order: updated, session });
        return;
      }

      if (method === 'DELETE' && pathname.startsWith('/api/fx/orders/')) {
        const orderId = decodeURIComponent(pathname.slice('/api/fx/orders/'.length));
        const cancelled = broker.cancelPendingOrder(orderId);
        const session = buildSessionPayload(cancelled.symbol);
        broadcastEvent('session_update', session);
        sendJson(res, 200, { order: cancelled, session });
        return;
      }

      // 9. Positions: Bulk Ops, Cancel All Pending, Modify TP/SL, Set BEP, Partial Close, Close, Close All
      if (method === 'POST' && pathname === '/api/fx/orders/cancel-all') {
        const cancelled = broker.cancelAllPendingOrders(DEFAULT_ACCOUNT_ID);
        const session = buildSessionPayload();
        broadcastEvent('session_update', session);
        sendJson(res, 200, { cancelled_count: cancelled.length, cancelled, session });
        return;
      }

      if (method === 'POST' && pathname === '/api/fx/positions/bulk') {
        const body = await readJsonBody(req);
        const action = String(body.action ?? 'CLOSE_ALL').toUpperCase() as
          | 'CLOSE_ALL'
          | 'CLOSE_PROFITABLE'
          | 'CLOSE_LOSING'
          | 'SET_ALL_BEP'
          | 'CLOSE_SELECTED';
        const positionIds = Array.isArray(body.position_ids)
          ? body.position_ids.map((v) => String(v))
          : undefined;
        const nowTs = marketHub.getCurrentTimestampUs();
        const result = broker.bulkOperatePositions(
          action,
          marketHub.getQuotesMap(),
          nowTs,
          positionIds,
          DEFAULT_ACCOUNT_ID,
        );
        for (const c of result.closed_positions) {
          emitClosedPositionEvent(c, nowTs, marketHub.getMode());
        }
        emitPositionPnlSnapshot(nowTs, marketHub.getMode());
        const session = buildSessionPayload();
        broadcastEvent('session_update', session);
        sendJson(res, 200, { ...result, session });
        return;
      }

      if (method === 'POST' && pathname === '/api/fx/positions/close-all') {
        const closed = broker.closeAllPositions(
          marketHub.getQuotesMap(),
          marketHub.getCurrentTimestampUs(),
          DEFAULT_ACCOUNT_ID,
        );
        const nowTs = marketHub.getCurrentTimestampUs();
        for (const c of closed) {
          emitClosedPositionEvent(c, nowTs, marketHub.getMode());
        }
        emitPositionPnlSnapshot(nowTs, marketHub.getMode());
        const session = buildSessionPayload();
        broadcastEvent('session_update', session);
        sendJson(res, 200, { closed, session });
        return;
      }

      if (pathname.startsWith('/api/fx/positions/')) {
        const tail = pathname.slice('/api/fx/positions/'.length);
        const parts = tail.split('/');
        const positionId = decodeURIComponent(parts[0] ?? '');
        const action = parts[1] ?? '';

        if (method === 'PATCH' && !action) {
          const body = await readJsonBody(req);
          const pos = db.getPosition(positionId);
          if (!pos) throw new ForexBrokerError('POSITION_NOT_FOUND', `Position ${positionId} not found`, 404);
          const nextTp =
            body.tp_price === undefined
              ? pos.tp_price
              : body.tp_price === null
                ? null
                : Number(body.tp_price);
          const nextSl =
            body.sl_price === undefined
              ? pos.sl_price
              : body.sl_price === null
                ? null
                : Number(body.sl_price);
          const updated = broker.modifyPositionTpSl(
            positionId,
            nextTp,
            nextSl,
            marketHub.getQuotesMap(),
          );
          const session = buildSessionPayload(updated.symbol);
          broadcastEvent('session_update', session);
          sendJson(res, 200, { position: updated, session });
          return;
        }

        if (method === 'POST' && action === 'bep') {
          const updated = broker.setBreakEven(positionId, marketHub.getQuotesMap());
          const session = buildSessionPayload(updated.symbol);
          broadcastEvent('session_update', session);
          sendJson(res, 200, { position: updated, session });
          return;
        }

        if (method === 'POST' && action === 'partial-close') {
          const body = await readJsonBody(req);
          const closeLot = Number(body.close_lot);
          const pos = db.getPosition(positionId);
          const ts = pos ? marketHub.getQuote(pos.symbol).timestamp_us : marketHub.getCurrentTimestampUs();
          const result = broker.partialClosePosition(
            positionId,
            closeLot,
            marketHub.getQuotesMap(),
            ts,
          );
          const session = buildSessionPayload(result.remaining.symbol);
          broadcastEvent('session_update', session);
          sendJson(res, 200, { ...result, session });
          return;
        }

        if (method === 'POST' && action === 'close') {
          const pos = db.getPosition(positionId);
          const ts = pos ? marketHub.getQuote(pos.symbol).timestamp_us : marketHub.getCurrentTimestampUs();
          const closed = broker.closePosition(
            positionId,
            'MANUAL_CLOSE',
            marketHub.getQuotesMap(),
            ts,
          );
          const session = buildSessionPayload(closed.symbol);
          emitClosedPositionEvent(closed, ts, marketHub.getMode());
          emitPositionPnlSnapshot(ts, marketHub.getMode());
          broadcastEvent('session_update', session);
          sendJson(res, 200, { position: closed, session });
          return;
        }
      }

      // 10. Deterministic Replay Step / Reset
      if (method === 'POST' && pathname === '/api/fx/replay/step') {
        const body = await readJsonBody(req);
        const symbol = String(body.symbol ?? 'EURUSD').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const tf = parseTimeframe(typeof body.timeframe === 'string' ? body.timeframe : '1h');
        const steps = Math.min(50, Math.max(1, Math.round(Number(body.steps ?? 1))));
        const allEvents: EvaluationEvent[] = [];
        let lastBar = null;

        for (let i = 0; i < steps; i++) {
          const bar = marketHub.stepReplayBar(symbol, tf);
          lastBar = bar;
          const evs = broker.evaluateMarketBar(bar, marketHub.getQuotesMap(), DEFAULT_ACCOUNT_ID);
          allEvents.push(...evs);
        }

        const session = buildSessionPayload(symbol);
        if (lastBar) {
          const q = marketHub.getQuote(symbol);
          const sessName = detectActiveUtcSessions(q.timestamp_us).primary_session;
          eventBus.emitGranular('quote.tick', q.timestamp_us, 'OFFLINE_REPLAY', {
            symbol: q.symbol,
            bid: q.bid,
            ask: q.ask,
            spread_pips: q.spread_pips,
            session: sessName,
          });
          eventBus.emitGranular('candle.update', lastBar.timestamp_us, 'OFFLINE_REPLAY', {
            symbol: lastBar.symbol,
            timeframe: lastBar.timeframe,
            start_time_us: lastBar.start_time_us,
            open: lastBar.open,
            high: lastBar.high,
            low: lastBar.low,
            close: lastBar.close,
            volume: lastBar.volume,
            is_closed: true,
          });
          emitBrokerEvents(allEvents, 'OFFLINE_REPLAY');
          emitPositionPnlSnapshot(lastBar.timestamp_us, 'OFFLINE_REPLAY');
        }
        broadcastEvent('replay_step', { bar: lastBar, events: allEvents, session });
        sendJson(res, 200, { bar: lastBar, events: allEvents, session });
        return;
      }

      if (method === 'POST' && pathname === '/api/fx/replay/reset') {
        const body = await readJsonBody(req);
        const symbol = typeof body.symbol === 'string' ? body.symbol : undefined;
        marketHub.resetReplay(symbol);
        const session = buildSessionPayload(symbol);
        broadcastEvent('session_update', session);
        sendJson(res, 200, session);
        return;
      }

      // 11. Context Intelligence & Economic Calendar (Phase 7 + 8)
      if (method === 'GET' && pathname === '/api/fx/context') {
        const symbol = (url.searchParams.get('symbol') || 'EURUSD').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const inst = db.getInstrument(symbol);
        const quote = marketHub.getQuote(inst.symbol);
        const payload = evaluateRealMarketContext(inst, quote.timestamp_us, shockGuardSimToggle);
        sendJson(res, 200, payload);
        return;
      }

      // 12. Strategy Lab & Multiple-Testing Arena (Phase 6.5)
      if (method === 'POST' && pathname === '/api/fx/strategy-lab/run') {
        const body = await readJsonBody(req);
        const symbol = String(body.symbol ?? 'EURUSD').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const tf = parseTimeframe(typeof body.timeframe === 'string' ? body.timeframe : '1h');
        const rawH = Number(body.horizon ?? 15);
        const horizon: 5 | 15 | 60 = rawH === 5 ? 5 : rawH === 60 ? 60 : 15;
        const inst = db.getInstrument(symbol);
        const { bars } = await marketHub.getCandles(inst.symbol, tf, 220);
        const report = runRealStrategyLabArena(inst, bars, horizon);

        db.recordExperimentRun({
          run_id: `arena-${inst.symbol}-${tf}-${marketHub.getCurrentTimestampUs(inst.symbol)}`,
          run_type: 'ARENA',
          symbol: inst.symbol,
          timeframe: tf,
          verdict:
            report.strategies_surviving_multiple_testing > 0
              ? 'POSITIVE_EDGE_CANDIDATE'
              : 'INCONCLUSIVE_NEUTRAL',
          total_trials_evaluated: report.total_trials_evaluated,
          report_hash_sha256: report.report_hash,
          summary_json: JSON.stringify({
            top_strategy: report.leaderboard[0]?.display_name ?? null,
            surviving: report.strategies_surviving_multiple_testing,
          }),
          created_at_us: marketHub.getCurrentTimestampUs(inst.symbol),
        });

        sendJson(res, 200, report);
        return;
      }

      // 13. Trade History, Performance Analytics, & Journal Notes
      if (method === 'GET' && pathname === '/api/fx/journal') {
        const acct = db.getAccount(DEFAULT_ACCOUNT_ID);
        const closed = db.listPositions(DEFAULT_ACCOUNT_ID, 'CLOSED');
        const notes = db.listJournalNotes();

        let grossWin = 0;
        let grossLoss = 0;
        let wins = 0;
        let totalNet = 0;
        let totalComm = 0;
        let totalSwap = 0;
        let totalPips = 0;
        let eq = acct.initial_balance_usd;
        let peak = eq;
        let maxDdPct = 0;

        const chronological = [...closed].sort(
          (a, b) => (a.closed_at_us ?? a.opened_at_us) - (b.closed_at_us ?? b.opened_at_us),
        );
        const equityCurve: Array<{ label: string; equity: number }> = [
          { label: 'Start', equity: roundTo(eq, 2) },
        ];
        const byPair = new Map<string, { trades: number; wins: number; net_pnl: number; pips: number }>();
        const bySession = new Map<string, { trades: number; wins: number; net_pnl: number; pips: number }>();

        for (let i = 0; i < chronological.length; i++) {
          const p = chronological[i];
          const net = p.net_pnl_usd ?? 0;
          const pips = p.realized_pips ?? 0;
          totalNet += net;
          totalComm += p.commission_usd;
          totalSwap += p.accrued_swap_usd;
          totalPips += pips;
          if (net > 0) {
            wins++;
            grossWin += net;
          } else if (net < 0) {
            grossLoss += Math.abs(net);
          }

          eq += net;
          if (eq > peak) peak = eq;
          const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
          if (dd > maxDdPct) maxDdPct = dd;
          equityCurve.push({ label: `#${i + 1}`, equity: roundTo(eq, 2) });

          const pairStat = byPair.get(p.symbol) ?? { trades: 0, wins: 0, net_pnl: 0, pips: 0 };
          pairStat.trades++;
          if (net > 0) pairStat.wins++;
          pairStat.net_pnl = roundTo(pairStat.net_pnl + net, 2);
          pairStat.pips = roundTo(pairStat.pips + pips, 1);
          byPair.set(p.symbol, pairStat);

          const sess = notes.get(p.position_id)?.trading_session ?? detectActiveUtcSessions(p.opened_at_us).primary_session;
          const sessStat = bySession.get(sess) ?? { trades: 0, wins: 0, net_pnl: 0, pips: 0 };
          sessStat.trades++;
          if (net > 0) sessStat.wins++;
          sessStat.net_pnl = roundTo(sessStat.net_pnl + net, 2);
          sessStat.pips = roundTo(sessStat.pips + pips, 1);
          bySession.set(sess, sessStat);
        }

        const winRate = closed.length > 0 ? roundTo((wins / closed.length) * 100, 1) : 0;
        const profitFactor =
          grossLoss > 0 ? roundTo(grossWin / grossLoss, 2) : grossWin > 0 ? 99.99 : null;

        sendJson(res, 200, {
          summary: {
            total_trades: closed.length,
            wins,
            losses: closed.length - wins,
            win_rate_pct: winRate,
            profit_factor_net: profitFactor,
            net_pnl_usd: roundTo(totalNet, 2),
            total_pips: roundTo(totalPips, 1),
            total_commission_usd: roundTo(totalComm, 2),
            total_swap_usd: roundTo(totalSwap, 2),
            max_drawdown_pct: roundTo(maxDdPct, 2),
          },
          equity_curve: equityCurve,
          by_pair: [...byPair.entries()].map(([symbol, s]) => ({ symbol, ...s })),
          by_session: [...bySession.entries()].map(([session, s]) => ({ session, ...s })),
          entries: closed.map((p) => ({
            position: p,
            note: notes.get(p.position_id) ?? null,
          })),
        });
        return;
      }

      if (method === 'PUT' && pathname.startsWith('/api/fx/journal/')) {
        const positionId = decodeURIComponent(pathname.slice('/api/fx/journal/'.length));
        const pos = db.getPosition(positionId);
        if (!pos) throw new ForexBrokerError('POSITION_NOT_FOUND', `Position ${positionId} not found`, 404);
        const body = await readJsonBody(req);
        const ts = marketHub.getCurrentTimestampUs(pos.symbol);
        const existing = db.listJournalNotes().get(positionId);

        const note = {
          note_id: existing?.note_id ?? `jrn-${positionId}`,
          position_id: positionId,
          trading_session: (typeof body.trading_session === 'string'
            ? body.trading_session
            : existing?.trading_session ?? detectActiveUtcSessions(pos.opened_at_us).primary_session) as TradingSessionName,
          setup_tag: String(body.setup_tag ?? existing?.setup_tag ?? 'MANUAL_FX'),
          emotion_tag: String(body.emotion_tag ?? existing?.emotion_tag ?? 'DISCIPLINED'),
          aligned_with_quantforge_signal: Boolean(
            body.aligned_with_quantforge_signal ?? existing?.aligned_with_quantforge_signal ?? false,
          ),
          context_regime_at_entry: String(
            body.context_regime_at_entry ?? existing?.context_regime_at_entry ?? 'NORMAL_RISK',
          ),
          notes_text: String(body.notes_text ?? existing?.notes_text ?? ''),
          updated_at_us: ts,
        };
        db.upsertJournalNote(note);
        sendJson(res, 200, { note });
        return;
      }

      sendJson(res, 404, { error: 'NOT_FOUND', message: `No route for ${method} ${pathname}` });
    } catch (err) {
      if (err instanceof ForexBrokerError) {
        sendJson(res, err.statusCode, {
          error: err.code,
          message: err.message,
          details: err.details,
        });
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      const code = message.includes(':') ? message.split(':')[0] : 'INTERNAL_ERROR';
      sendJson(res, 400, { error: code, message });
    }
  });

  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 4010;

  return {
    server,
    db,
    broker,
    marketHub,
    eventBus,
    listen: () =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          const addr = server.address();
          const boundPort = typeof addr === 'object' && addr ? addr.port : port;
          if (options.enableLiveScheduler !== false) {
            if (options.allowLiveNetwork !== false) {
              marketHub.setExternalLiveTickHandler((sym, prevBid, q) => {
                if (streamPaused) return;
                const sess = detectActiveUtcSessions(q.timestamp_us).primary_session;
                eventBus.emitGranular('quote.tick', q.timestamp_us, 'LIVE_PUBLIC', {
                  symbol: q.symbol,
                  bid: q.bid,
                  ask: q.ask,
                  spread_pips: q.spread_pips,
                  session: sess,
                });
                const evs = broker.evaluateLiveQuoteTick(prevBid, q, marketHub.getQuotesMap(), DEFAULT_ACCOUNT_ID);
                if (evs.length > 0) {
                  emitBrokerEvents(evs, 'LIVE_PUBLIC');
                  broadcastEvent('session_update', buildSessionPayload(sym));
                }
                if (sym === activeStreamSymbol) {
                  const last = marketHub.getLatestBar(sym, activeStreamTimeframe);
                  if (last) {
                    eventBus.emitGranular('candle.update', q.timestamp_us, 'LIVE_PUBLIC', {
                      symbol: last.symbol,
                      timeframe: last.timeframe,
                      start_time_us: last.start_time_us,
                      open: last.open,
                      high: last.high,
                      low: last.low,
                      close: last.close,
                      volume: last.volume,
                      is_closed: false,
                    });
                  }
                  emitPositionPnlSnapshot(q.timestamp_us, 'LIVE_PUBLIC');
                }
              });
              if (marketHub.getMode() === 'LIVE_PUBLIC') {
                marketHub.startBinancePublicWebSocket();
              }
              liveSchedulerTimer = setInterval(() => {
                if (!streamPaused) void refreshLiveQuotesAndEvaluate();
              }, 6_000);
              liveSchedulerTimer.unref();
            }

            // Continuous 1-second real-time tick pulse so charts & prices visibly breathe in real time!
            microTickTimer = setInterval(() => {
              if (streamPaused) return;
              const tick = marketHub.emitLiveMicroTick(
                activeStreamSymbol,
                activeStreamTimeframe,
                streamSpeed,
              );
              if (!tick) return;
              const modeNow = marketHub.getMode();
              const sess = detectActiveUtcSessions(tick.quote.timestamp_us).primary_session;
              eventBus.emitGranular('quote.tick', tick.quote.timestamp_us, modeNow, {
                symbol: tick.quote.symbol,
                bid: tick.quote.bid,
                ask: tick.quote.ask,
                spread_pips: tick.quote.spread_pips,
                session: sess,
              });
              eventBus.emitGranular('candle.update', tick.quote.timestamp_us, modeNow, {
                symbol: tick.bar.symbol,
                timeframe: tick.bar.timeframe,
                start_time_us: tick.bar.start_time_us,
                open: tick.bar.open,
                high: tick.bar.high,
                low: tick.bar.low,
                close: tick.bar.close,
                volume: tick.bar.volume,
                is_closed: tick.barClosed,
              });
              const evs = broker.evaluateLiveQuoteTick(
                tick.prevBid,
                tick.quote,
                marketHub.getQuotesMap(),
                DEFAULT_ACCOUNT_ID,
              );
              if (evs.length > 0) {
                emitBrokerEvents(evs, modeNow);
                broadcastEvent('session_update', buildSessionPayload(activeStreamSymbol));
              }
              emitPositionPnlSnapshot(tick.quote.timestamp_us, modeNow);
            }, 900);
            microTickTimer.unref();
          }
          resolve({ host, port: boundPort });
        });
      }),
    close: () =>
      new Promise((resolve) => {
        if (liveSchedulerTimer) {
          clearInterval(liveSchedulerTimer);
          liveSchedulerTimer = null;
        }
        if (microTickTimer) {
          clearInterval(microTickTimer);
          microTickTimer = null;
        }
        marketHub.stopBinancePublicWebSocket();
        eventBus.closeAll();
        server.close(() => {
          db.close();
          resolve();
        });
      }),
  };
}

export function resolveDefaultPaths(baseDir: string): { dbPath: string; holdoutLockFilePath: string } {
  return {
    dbPath: path.resolve(baseDir, '../.local-data/fx-paper.sqlite'),
    holdoutLockFilePath: path.resolve(baseDir, '../../../research/preregistration/holdout_lock.json'),
  };
}
