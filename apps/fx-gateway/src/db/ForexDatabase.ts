/**
 * QuantForge Phase 10 — Local SQLite Persistence Layer (node:sqlite built-in).
 *
 * Zero native C++ addons, zero npm bloat, WAL mode + strict foreign keys + CHECK constraints.
 */

import { createRequire } from 'node:module';
import type { DatabaseSync as NodeSqliteDatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const requireBuiltin = createRequire(import.meta.url);
const { DatabaseSync } = requireBuiltin('node:sqlite') as {
  DatabaseSync: new (location: string) => NodeSqliteDatabaseSync;
};
import type {
  ForexDemoAccount,
  FxInstrumentMeta,
  FxJournalNote,
  FxOrder,
  FxPosition,
  IndicatorItemConfig,
  IndicatorPresetRecord,
  TradingSessionName,
} from '../types.js';

export const DEFAULT_DEMO_PROFILES: ReadonlyArray<{
  readonly profile_key: string;
  readonly label: string;
  readonly initial_balance_usd: number;
  readonly leverage: number;
  readonly friction_preset_key: string;
  readonly description: string;
}> = [
  {
    profile_key: 'standard_10k',
    label: 'Demo Standard $10,000 (1:100)',
    initial_balance_usd: 10_000,
    leverage: 100,
    friction_preset_key: 'FOREX_MAJOR',
    description: 'Standar Forex ECN dengan modal virtual $10,000 & leverage simulasi 1:100',
  },
  {
    profile_key: 'pro_50k',
    label: 'Demo Pro ECN $50,000 (1:200)',
    initial_balance_usd: 50_000,
    leverage: 200,
    friction_preset_key: 'FOREX_MAJOR',
    description: 'Akun institusional virtual $50,000 untuk pengujian multi-pair & XAU/USD',
  },
  {
    profile_key: 'conservative_10k',
    label: 'Demo Conservative $10,000 (1:30)',
    initial_balance_usd: 10_000,
    leverage: 30,
    friction_preset_key: 'XAUUSD_GOLD_STRESS',
    description: 'Leverage konservatif 1:30 (standar regulasi EU/ESMA) dengan stress spread',
  },
];

export const DEFAULT_INSTRUMENTS: ReadonlyArray<FxInstrumentMeta> = [
  {
    symbol: 'EURUSD',
    display_name: 'EUR/USD',
    base_currency: 'EUR',
    quote_currency: 'USD',
    asset_class: 'FOREX_MAJOR',
    contract_size: 100_000,
    pip_size: 0.0001,
    price_precision: 5,
    min_lot: 0.01,
    lot_step: 0.01,
    default_spread_pips: 1.2,
    base_slippage_pips: 0.2,
    commission_per_lot_usd: 7.0,
    swap_long_points: -6.5,
    swap_short_points: 2.1,
    triple_swap_weekday: 3,
    friction_preset_key: 'FOREX_MAJOR',
  },
  {
    symbol: 'GBPUSD',
    display_name: 'GBP/USD',
    base_currency: 'GBP',
    quote_currency: 'USD',
    asset_class: 'FOREX_MAJOR',
    contract_size: 100_000,
    pip_size: 0.0001,
    price_precision: 5,
    min_lot: 0.01,
    lot_step: 0.01,
    default_spread_pips: 1.5,
    base_slippage_pips: 0.2,
    commission_per_lot_usd: 7.0,
    swap_long_points: -4.2,
    swap_short_points: 0.8,
    triple_swap_weekday: 3,
    friction_preset_key: 'FOREX_MAJOR',
  },
  {
    symbol: 'USDJPY',
    display_name: 'USD/JPY',
    base_currency: 'USD',
    quote_currency: 'JPY',
    asset_class: 'FOREX_MAJOR',
    contract_size: 100_000,
    pip_size: 0.01,
    price_precision: 3,
    min_lot: 0.01,
    lot_step: 0.01,
    default_spread_pips: 1.3,
    base_slippage_pips: 0.2,
    commission_per_lot_usd: 7.0,
    swap_long_points: 11.4,
    swap_short_points: -18.2,
    triple_swap_weekday: 3,
    friction_preset_key: 'FOREX_MAJOR',
  },
  {
    symbol: 'GBPJPY',
    display_name: 'GBP/JPY',
    base_currency: 'GBP',
    quote_currency: 'JPY',
    asset_class: 'FOREX_CROSS',
    contract_size: 100_000,
    pip_size: 0.01,
    price_precision: 3,
    min_lot: 0.01,
    lot_step: 0.01,
    default_spread_pips: 2.4,
    base_slippage_pips: 0.3,
    commission_per_lot_usd: 7.0,
    swap_long_points: 12.1,
    swap_short_points: -21.5,
    triple_swap_weekday: 3,
    friction_preset_key: 'FOREX_MAJOR',
  },
  {
    symbol: 'AUDUSD',
    display_name: 'AUD/USD',
    base_currency: 'AUD',
    quote_currency: 'USD',
    asset_class: 'FOREX_MAJOR',
    contract_size: 100_000,
    pip_size: 0.0001,
    price_precision: 5,
    min_lot: 0.01,
    lot_step: 0.01,
    default_spread_pips: 1.4,
    base_slippage_pips: 0.2,
    commission_per_lot_usd: 7.0,
    swap_long_points: -3.5,
    swap_short_points: 0.4,
    triple_swap_weekday: 3,
    friction_preset_key: 'FOREX_MAJOR',
  },
  {
    symbol: 'XAUUSD',
    display_name: 'XAU/USD',
    base_currency: 'XAU',
    quote_currency: 'USD',
    asset_class: 'XAUUSD_GOLD',
    contract_size: 100,
    pip_size: 0.1,
    price_precision: 2,
    min_lot: 0.01,
    lot_step: 0.01,
    default_spread_pips: 2.5,
    base_slippage_pips: 0.5,
    commission_per_lot_usd: 8.0,
    swap_long_points: -28.0,
    swap_short_points: 9.5,
    triple_swap_weekday: 3,
    friction_preset_key: 'XAUUSD_GOLD',
  },
  {
    symbol: 'BTCUSDT',
    display_name: 'BTC/USDT',
    base_currency: 'BTC',
    quote_currency: 'USDT',
    asset_class: 'CRYPTO_SPOT',
    contract_size: 1,
    pip_size: 1.0,
    price_precision: 2,
    min_lot: 0.01,
    lot_step: 0.01,
    default_spread_pips: 5.0,
    base_slippage_pips: 1.0,
    commission_per_lot_usd: 45.0,
    swap_long_points: -8.0,
    swap_short_points: -8.0,
    triple_swap_weekday: 3,
    friction_preset_key: 'CRYPTO_SPOT',
  },
  {
    symbol: 'BBCAIDR',
    display_name: 'BBCA/IDR',
    base_currency: 'BBCA',
    quote_currency: 'IDR',
    asset_class: 'ID_EQUITIES_IDX',
    contract_size: 100,
    pip_size: 25,
    price_precision: 0,
    min_lot: 1,
    lot_step: 1,
    default_spread_pips: 1.0,
    base_slippage_pips: 0.5,
    commission_per_lot_usd: 0.25,
    swap_long_points: 0,
    swap_short_points: 0,
    triple_swap_weekday: 3,
    friction_preset_key: 'ID_EQUITIES_IDX',
  },
];

export const DEFAULT_INDICATOR_PRESETS: ReadonlyArray<{
  readonly preset_id: string;
  readonly name: string;
  readonly description: string;
  readonly indicators: IndicatorItemConfig[];
}> = [
  {
    preset_id: 'preset-london-breakout',
    name: 'London Breakout',
    description: 'EMA 9/21 + Session VWAP + ATR(14) + RSI(14) untuk breakout sesi London–NY',
    indicators: [
      { id: 'ind-ema9', key: 'ema_fast', label: 'EMA (9)', category: 'trend', pane: 'overlay', visible: true, color: '#fcd535', params: { period: 9 } },
      { id: 'ind-ema21', key: 'ema_mid', label: 'EMA (21)', category: 'trend', pane: 'overlay', visible: true, color: '#38bdf8', params: { period: 21 } },
      { id: 'ind-vwap', key: 'session_vwap', label: 'Session VWAP (UTC)', category: 'volume', pane: 'overlay', visible: true, color: '#c084fc', params: {} },
      { id: 'ind-rsi14', key: 'rsi', label: 'RSI (14)', category: 'momentum', pane: 'subpane', visible: true, color: '#0ecb81', params: { period: 14, overbought: 70, oversold: 30 } },
    ],
  },
  {
    preset_id: 'preset-h4-trend',
    name: 'H4 Institutional Trend',
    description: 'EMA 50/200 + Supertrend + ADX(14) + MACD(12,26,9)',
    indicators: [
      { id: 'ind-ema50', key: 'ema_slow', label: 'EMA (50)', category: 'trend', pane: 'overlay', visible: true, color: '#f59e0b', params: { period: 50 } },
      { id: 'ind-supertrend', key: 'supertrend', label: 'Supertrend (10, 3.0)', category: 'trend', pane: 'overlay', visible: true, color: '#0ecb81', params: { period: 10, multiplier: 3 } },
      { id: 'ind-macd', key: 'macd', label: 'MACD (12, 26, 9)', category: 'momentum', pane: 'subpane', visible: true, color: '#38bdf8', params: { fast: 12, slow: 26, signal: 9 } },
    ],
  },
  {
    preset_id: 'preset-xau-meanrev',
    name: 'XAUUSD Volatility MeanRev',
    description: 'Bollinger Bands (20, 2.0) + Keltner Squeeze + RSI(14)',
    indicators: [
      { id: 'ind-bb', key: 'bollinger', label: 'Bollinger Bands (20, 2.0)', category: 'volatility', pane: 'overlay', visible: true, color: '#60a5fa', params: { period: 20, std: 2 } },
      { id: 'ind-atr', key: 'atr', label: 'ATR (14)', category: 'volatility', pane: 'subpane', visible: true, color: '#fbbf24', params: { period: 14 } },
    ],
  },
];

const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS forex_demo_account (
  account_id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  account_currency TEXT NOT NULL DEFAULT 'USD',
  leverage REAL NOT NULL CHECK (leverage > 0 AND leverage <= 1000),
  initial_balance_usd REAL NOT NULL CHECK (initial_balance_usd > 0),
  balance_usd REAL NOT NULL,
  used_margin_usd REAL NOT NULL DEFAULT 0 CHECK (used_margin_usd >= 0),
  margin_call_pct REAL NOT NULL DEFAULT 100 CHECK (margin_call_pct > 0),
  stop_out_pct REAL NOT NULL DEFAULT 50 CHECK (stop_out_pct >= 0 AND stop_out_pct < margin_call_pct),
  friction_preset_key TEXT NOT NULL DEFAULT 'FOREX_MAJOR',
  created_at_us INTEGER NOT NULL,
  updated_at_us INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS fx_instrument_meta (
  symbol TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  base_currency TEXT NOT NULL,
  quote_currency TEXT NOT NULL,
  asset_class TEXT NOT NULL CHECK (asset_class IN ('FOREX_MAJOR', 'FOREX_CROSS', 'XAUUSD_GOLD', 'CRYPTO_SPOT', 'ID_EQUITIES_IDX')),
  contract_size REAL NOT NULL CHECK (contract_size > 0),
  pip_size REAL NOT NULL CHECK (pip_size > 0),
  price_precision INTEGER NOT NULL DEFAULT 5 CHECK (price_precision >= 0 AND price_precision <= 8),
  min_lot REAL NOT NULL DEFAULT 0.01 CHECK (min_lot > 0),
  lot_step REAL NOT NULL DEFAULT 0.01 CHECK (lot_step > 0),
  default_spread_pips REAL NOT NULL DEFAULT 1.2 CHECK (default_spread_pips >= 0),
  base_slippage_pips REAL NOT NULL DEFAULT 0.2 CHECK (base_slippage_pips >= 0),
  commission_per_lot_usd REAL NOT NULL DEFAULT 7.0 CHECK (commission_per_lot_usd >= 0),
  swap_long_points REAL NOT NULL DEFAULT 0,
  swap_short_points REAL NOT NULL DEFAULT 0,
  triple_swap_weekday INTEGER NOT NULL DEFAULT 3 CHECK (triple_swap_weekday BETWEEN 0 AND 6),
  friction_preset_key TEXT NOT NULL DEFAULT 'FOREX_MAJOR'
);

CREATE TABLE IF NOT EXISTS indicator_preset (
  preset_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES forex_demo_account(account_id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  indicators_json TEXT NOT NULL,
  is_builtin INTEGER NOT NULL DEFAULT 0 CHECK (is_builtin IN (0, 1)),
  created_at_us INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS fx_order (
  order_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES forex_demo_account(account_id) ON DELETE CASCADE,
  symbol TEXT NOT NULL REFERENCES fx_instrument_meta(symbol),
  source_type TEXT NOT NULL DEFAULT 'MANUAL' CHECK (source_type IN ('MANUAL', 'AUTO_SIGNAL')),
  signal_id TEXT,
  side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
  order_type TEXT NOT NULL CHECK (order_type IN ('MARKET', 'BUY_LIMIT', 'SELL_LIMIT', 'BUY_STOP', 'SELL_STOP')),
  lot_size REAL NOT NULL CHECK (lot_size > 0),
  units REAL NOT NULL CHECK (units > 0),
  entry_price_quote REAL NOT NULL CHECK (entry_price_quote > 0),
  requested_price REAL NOT NULL DEFAULT 0,
  slippage_pips REAL NOT NULL DEFAULT 0 CHECK (slippage_pips >= 0),
  spread_pips REAL NOT NULL DEFAULT 0 CHECK (spread_pips >= 0),
  pip_value_usd REAL NOT NULL CHECK (pip_value_usd > 0),
  required_margin_usd REAL NOT NULL CHECK (required_margin_usd >= 0),
  tp_price REAL,
  sl_price REAL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'FILLED', 'CANCELLED', 'EXPIRED')),
  fill_price REAL,
  commission_usd REAL NOT NULL DEFAULT 0 CHECK (commission_usd >= 0),
  reject_or_expire_reason TEXT,
  created_at_us INTEGER NOT NULL,
  filled_at_us INTEGER
);

CREATE TABLE IF NOT EXISTS fx_position (
  position_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES forex_demo_account(account_id) ON DELETE CASCADE,
  symbol TEXT NOT NULL REFERENCES fx_instrument_meta(symbol),
  entry_order_id TEXT NOT NULL REFERENCES fx_order(order_id),
  experiment_run_id TEXT,
  side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
  lot_size REAL NOT NULL CHECK (lot_size > 0),
  units REAL NOT NULL CHECK (units > 0),
  pip_size REAL NOT NULL CHECK (pip_size > 0),
  pip_value_usd REAL NOT NULL CHECK (pip_value_usd > 0),
  open_price REAL NOT NULL CHECK (open_price > 0),
  margin_locked_usd REAL NOT NULL DEFAULT 0 CHECK (margin_locked_usd >= 0),
  tp_price REAL,
  sl_price REAL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
  close_price REAL,
  close_reason TEXT CHECK (
    close_reason IN ('TP_HIT', 'SL_HIT', 'MANUAL_CLOSE', 'PARTIAL_CLOSE', 'STOP_OUT', 'HORIZON_EXIT')
    OR close_reason IS NULL
  ),
  realized_pips REAL,
  gross_pnl_usd REAL,
  commission_usd REAL NOT NULL DEFAULT 0 CHECK (commission_usd >= 0),
  accrued_swap_usd REAL NOT NULL DEFAULT 0,
  net_pnl_usd REAL,
  intrabar_policy_note TEXT,
  opened_at_us INTEGER NOT NULL,
  closed_at_us INTEGER,
  last_swap_eval_us INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS fx_journal_note (
  note_id TEXT PRIMARY KEY,
  position_id TEXT NOT NULL UNIQUE REFERENCES fx_position(position_id) ON DELETE CASCADE,
  trading_session TEXT NOT NULL DEFAULT 'OFF_HOURS' CHECK (
    trading_session IN ('SYDNEY', 'TOKYO', 'LONDON', 'NEW_YORK', 'OVERLAP_LDN_NY', 'OFF_HOURS')
  ),
  setup_tag TEXT NOT NULL DEFAULT 'GENERAL',
  emotion_tag TEXT NOT NULL DEFAULT 'CALM',
  aligned_with_quantforge_signal INTEGER NOT NULL DEFAULT 0 CHECK (aligned_with_quantforge_signal IN (0, 1)),
  context_regime_at_entry TEXT NOT NULL DEFAULT 'NORMAL_RISK',
  notes_text TEXT NOT NULL DEFAULT '',
  updated_at_us INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS experiment_run (
  run_id TEXT PRIMARY KEY,
  run_type TEXT NOT NULL CHECK (run_type IN ('ARENA', 'ABLATION_P9', 'SYS2_WALKFORWARD')),
  symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  verdict TEXT,
  total_trials_evaluated INTEGER NOT NULL DEFAULT 1,
  report_hash_sha256 TEXT NOT NULL,
  summary_json TEXT NOT NULL,
  created_at_us INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fx_order_acct_status ON fx_order(account_id, status, created_at_us DESC);
CREATE INDEX IF NOT EXISTS idx_fx_pos_acct_status ON fx_position(account_id, status, opened_at_us DESC);
`;

export const DEFAULT_ACCOUNT_ID = 'fx-demo-main';

export class ForexDatabase {
  private readonly db: NodeSqliteDatabaseSync;

  constructor(dbPath: string, seedTimestampUs = 1_736_956_800_000_000) {
    if (dbPath !== ':memory:') {
      const dir = path.dirname(dbPath);
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec(SCHEMA_SQL);
    this.ensurePhase101Migrations();
    this.seedDefaults(seedTimestampUs);
  }

  private ensurePhase101Migrations(): void {
    const safeAlter = (sql: string) => {
      try {
        this.db.exec(sql);
      } catch {
        // column already exists
      }
    };
    safeAlter('ALTER TABLE fx_instrument_meta ADD COLUMN base_slippage_pips REAL NOT NULL DEFAULT 0.2');
    safeAlter('ALTER TABLE fx_order ADD COLUMN requested_price REAL NOT NULL DEFAULT 0');
    safeAlter('ALTER TABLE fx_order ADD COLUMN slippage_pips REAL NOT NULL DEFAULT 0');
  }

  close(): void {
    this.db.close();
  }

  private seedDefaults(tsUs: number): void {
    const insertInst = this.db.prepare(`
      INSERT OR IGNORE INTO fx_instrument_meta (
        symbol, display_name, base_currency, quote_currency, asset_class,
        contract_size, pip_size, price_precision, min_lot, lot_step,
        default_spread_pips, base_slippage_pips, commission_per_lot_usd, swap_long_points,
        swap_short_points, triple_swap_weekday, friction_preset_key
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const inst of DEFAULT_INSTRUMENTS) {
      insertInst.run(
        inst.symbol,
        inst.display_name,
        inst.base_currency,
        inst.quote_currency,
        inst.asset_class,
        inst.contract_size,
        inst.pip_size,
        inst.price_precision,
        inst.min_lot,
        inst.lot_step,
        inst.default_spread_pips,
        inst.base_slippage_pips,
        inst.commission_per_lot_usd,
        inst.swap_long_points,
        inst.swap_short_points,
        inst.triple_swap_weekday,
        inst.friction_preset_key,
      );
    }

    const existingAcct = this.db
      .prepare('SELECT account_id FROM forex_demo_account WHERE account_id = ?')
      .get(DEFAULT_ACCOUNT_ID);

    if (!existingAcct) {
      const def = DEFAULT_DEMO_PROFILES[0];
      this.db
        .prepare(`
          INSERT INTO forex_demo_account (
            account_id, label, account_currency, leverage, initial_balance_usd,
            balance_usd, used_margin_usd, margin_call_pct, stop_out_pct,
            friction_preset_key, created_at_us, updated_at_us
          ) VALUES (?, ?, 'USD', ?, ?, ?, 0, 100, 50, ?, ?, ?)
        `)
        .run(
          DEFAULT_ACCOUNT_ID,
          def.label,
          def.leverage,
          def.initial_balance_usd,
          def.initial_balance_usd,
          def.friction_preset_key,
          tsUs,
          tsUs,
        );
    }

    const insertPreset = this.db.prepare(`
      INSERT OR IGNORE INTO indicator_preset (
        preset_id, account_id, name, description, indicators_json, is_builtin, created_at_us
      ) VALUES (?, ?, ?, ?, ?, 1, ?)
    `);
    for (const p of DEFAULT_INDICATOR_PRESETS) {
      insertPreset.run(
        p.preset_id,
        DEFAULT_ACCOUNT_ID,
        p.name,
        p.description,
        JSON.stringify(p.indicators),
        tsUs,
      );
    }
  }

  getAccount(accountId = DEFAULT_ACCOUNT_ID): ForexDemoAccount {
    const row = this.db
      .prepare('SELECT * FROM forex_demo_account WHERE account_id = ?')
      .get(accountId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new Error(`ACCOUNT_NOT_FOUND: ${accountId}`);
    }
    return {
      account_id: String(row.account_id),
      label: String(row.label),
      account_currency: String(row.account_currency),
      leverage: Number(row.leverage),
      initial_balance_usd: Number(row.initial_balance_usd),
      balance_usd: Number(row.balance_usd),
      used_margin_usd: Number(row.used_margin_usd),
      margin_call_pct: Number(row.margin_call_pct),
      stop_out_pct: Number(row.stop_out_pct),
      friction_preset_key: String(row.friction_preset_key),
      created_at_us: Number(row.created_at_us),
      updated_at_us: Number(row.updated_at_us),
    };
  }

  updateAccount(account: ForexDemoAccount): void {
    this.db
      .prepare(`
        UPDATE forex_demo_account
        SET label = ?, leverage = ?, initial_balance_usd = ?, balance_usd = ?,
            used_margin_usd = ?, margin_call_pct = ?, stop_out_pct = ?,
            friction_preset_key = ?, updated_at_us = ?
        WHERE account_id = ?
      `)
      .run(
        account.label,
        account.leverage,
        account.initial_balance_usd,
        account.balance_usd,
        account.used_margin_usd,
        account.margin_call_pct,
        account.stop_out_pct,
        account.friction_preset_key,
        account.updated_at_us,
        account.account_id,
      );
  }

  resetAccount(params: {
    readonly account_id?: string;
    readonly label: string;
    readonly initial_balance_usd: number;
    readonly leverage: number;
    readonly friction_preset_key: string;
    readonly margin_call_pct?: number;
    readonly stop_out_pct?: number;
    readonly timestamp_us: number;
  }): ForexDemoAccount {
    const accountId = params.account_id ?? DEFAULT_ACCOUNT_ID;
    this.db.prepare('DELETE FROM fx_position WHERE account_id = ?').run(accountId);
    this.db.prepare('DELETE FROM fx_order WHERE account_id = ?').run(accountId);
    this.db
      .prepare(`
        UPDATE forex_demo_account
        SET label = ?, leverage = ?, initial_balance_usd = ?, balance_usd = ?,
            used_margin_usd = 0, margin_call_pct = ?, stop_out_pct = ?,
            friction_preset_key = ?, updated_at_us = ?
        WHERE account_id = ?
      `)
      .run(
        params.label,
        params.leverage,
        params.initial_balance_usd,
        params.initial_balance_usd,
        params.margin_call_pct ?? 100,
        params.stop_out_pct ?? 50,
        params.friction_preset_key,
        params.timestamp_us,
        accountId,
      );
    return this.getAccount(accountId);
  }

  listInstruments(): FxInstrumentMeta[] {
    const rows = this.db
      .prepare('SELECT * FROM fx_instrument_meta ORDER BY rowid ASC')
      .all() as Record<string, unknown>[];
    return rows.map((r) => ({
      symbol: String(r.symbol),
      display_name: String(r.display_name),
      base_currency: String(r.base_currency),
      quote_currency: String(r.quote_currency),
      asset_class: String(r.asset_class) as FxInstrumentMeta['asset_class'],
      contract_size: Number(r.contract_size),
      pip_size: Number(r.pip_size),
      price_precision: Number(r.price_precision),
      min_lot: Number(r.min_lot),
      lot_step: Number(r.lot_step),
      default_spread_pips: Number(r.default_spread_pips),
      base_slippage_pips: Number(r.base_slippage_pips ?? 0.2),
      commission_per_lot_usd: Number(r.commission_per_lot_usd),
      swap_long_points: Number(r.swap_long_points),
      swap_short_points: Number(r.swap_short_points),
      triple_swap_weekday: Number(r.triple_swap_weekday),
      friction_preset_key: String(r.friction_preset_key),
    }));
  }

  getInstrument(symbol: string): FxInstrumentMeta {
    const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const inst = this.listInstruments().find((i) => i.symbol === clean);
    if (!inst) {
      throw new Error(`UNKNOWN_INSTRUMENT: ${symbol}`);
    }
    return inst;
  }

  upsertOrder(order: FxOrder): void {
    this.db
      .prepare(`
        INSERT INTO fx_order (
          order_id, account_id, symbol, source_type, signal_id, side, order_type,
          lot_size, units, entry_price_quote, requested_price, slippage_pips, spread_pips, pip_value_usd,
          required_margin_usd, tp_price, sl_price, status, fill_price,
          commission_usd, reject_or_expire_reason, created_at_us, filled_at_us
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(order_id) DO UPDATE SET
          entry_price_quote = excluded.entry_price_quote,
          requested_price = excluded.requested_price,
          slippage_pips = excluded.slippage_pips,
          tp_price = excluded.tp_price,
          sl_price = excluded.sl_price,
          status = excluded.status,
          fill_price = excluded.fill_price,
          commission_usd = excluded.commission_usd,
          reject_or_expire_reason = excluded.reject_or_expire_reason,
          filled_at_us = excluded.filled_at_us
      `)
      .run(
        order.order_id,
        order.account_id,
        order.symbol,
        order.source_type,
        order.signal_id,
        order.side,
        order.order_type,
        order.lot_size,
        order.units,
        order.entry_price_quote,
        order.requested_price,
        order.slippage_pips,
        order.spread_pips,
        order.pip_value_usd,
        order.required_margin_usd,
        order.tp_price,
        order.sl_price,
        order.status,
        order.fill_price,
        order.commission_usd,
        order.reject_or_expire_reason,
        order.created_at_us,
        order.filled_at_us,
      );
  }

  getOrder(orderId: string): FxOrder | null {
    const row = this.db
      .prepare('SELECT * FROM fx_order WHERE order_id = ?')
      .get(orderId) as Record<string, unknown> | undefined;
    return row ? this.mapOrder(row) : null;
  }

  listOrders(accountId = DEFAULT_ACCOUNT_ID, status?: FxOrder['status']): FxOrder[] {
    const rows = status
      ? (this.db
          .prepare('SELECT * FROM fx_order WHERE account_id = ? AND status = ? ORDER BY created_at_us DESC')
          .all(accountId, status) as Record<string, unknown>[])
      : (this.db
          .prepare('SELECT * FROM fx_order WHERE account_id = ? ORDER BY created_at_us DESC LIMIT 200')
          .all(accountId) as Record<string, unknown>[]);
    return rows.map((r) => this.mapOrder(r));
  }

  upsertPosition(pos: FxPosition): void {
    this.db
      .prepare(`
        INSERT INTO fx_position (
          position_id, account_id, symbol, entry_order_id, experiment_run_id,
          side, lot_size, units, pip_size, pip_value_usd, open_price,
          margin_locked_usd, tp_price, sl_price, status, close_price,
          close_reason, realized_pips, gross_pnl_usd, commission_usd,
          accrued_swap_usd, net_pnl_usd, intrabar_policy_note,
          opened_at_us, closed_at_us, last_swap_eval_us
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(position_id) DO UPDATE SET
          lot_size = excluded.lot_size,
          units = excluded.units,
          pip_value_usd = excluded.pip_value_usd,
          margin_locked_usd = excluded.margin_locked_usd,
          tp_price = excluded.tp_price,
          sl_price = excluded.sl_price,
          status = excluded.status,
          close_price = excluded.close_price,
          close_reason = excluded.close_reason,
          realized_pips = excluded.realized_pips,
          gross_pnl_usd = excluded.gross_pnl_usd,
          commission_usd = excluded.commission_usd,
          accrued_swap_usd = excluded.accrued_swap_usd,
          net_pnl_usd = excluded.net_pnl_usd,
          intrabar_policy_note = excluded.intrabar_policy_note,
          closed_at_us = excluded.closed_at_us,
          last_swap_eval_us = excluded.last_swap_eval_us
      `)
      .run(
        pos.position_id,
        pos.account_id,
        pos.symbol,
        pos.entry_order_id,
        pos.experiment_run_id,
        pos.side,
        pos.lot_size,
        pos.units,
        pos.pip_size,
        pos.pip_value_usd,
        pos.open_price,
        pos.margin_locked_usd,
        pos.tp_price,
        pos.sl_price,
        pos.status,
        pos.close_price,
        pos.close_reason,
        pos.realized_pips,
        pos.gross_pnl_usd,
        pos.commission_usd,
        pos.accrued_swap_usd,
        pos.net_pnl_usd,
        pos.intrabar_policy_note,
        pos.opened_at_us,
        pos.closed_at_us,
        pos.last_swap_eval_us,
      );
  }

  getPosition(positionId: string): FxPosition | null {
    const row = this.db
      .prepare('SELECT * FROM fx_position WHERE position_id = ?')
      .get(positionId) as Record<string, unknown> | undefined;
    return row ? this.mapPosition(row) : null;
  }

  listPositions(accountId = DEFAULT_ACCOUNT_ID, status?: FxPosition['status']): FxPosition[] {
    const rows = status
      ? (this.db
          .prepare('SELECT * FROM fx_position WHERE account_id = ? AND status = ? ORDER BY opened_at_us DESC')
          .all(accountId, status) as Record<string, unknown>[])
      : (this.db
          .prepare('SELECT * FROM fx_position WHERE account_id = ? ORDER BY opened_at_us DESC LIMIT 300')
          .all(accountId) as Record<string, unknown>[]);
    return rows.map((r) => this.mapPosition(r));
  }

  upsertJournalNote(note: FxJournalNote): void {
    this.db
      .prepare(`
        INSERT INTO fx_journal_note (
          note_id, position_id, trading_session, setup_tag, emotion_tag,
          aligned_with_quantforge_signal, context_regime_at_entry, notes_text, updated_at_us
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(position_id) DO UPDATE SET
          trading_session = excluded.trading_session,
          setup_tag = excluded.setup_tag,
          emotion_tag = excluded.emotion_tag,
          aligned_with_quantforge_signal = excluded.aligned_with_quantforge_signal,
          context_regime_at_entry = excluded.context_regime_at_entry,
          notes_text = excluded.notes_text,
          updated_at_us = excluded.updated_at_us
      `)
      .run(
        note.note_id,
        note.position_id,
        note.trading_session,
        note.setup_tag,
        note.emotion_tag,
        note.aligned_with_quantforge_signal ? 1 : 0,
        note.context_regime_at_entry,
        note.notes_text,
        note.updated_at_us,
      );
  }

  listJournalNotes(): Map<string, FxJournalNote> {
    const rows = this.db
      .prepare('SELECT * FROM fx_journal_note')
      .all() as Record<string, unknown>[];
    const map = new Map<string, FxJournalNote>();
    for (const r of rows) {
      const note: FxJournalNote = {
        note_id: String(r.note_id),
        position_id: String(r.position_id),
        trading_session: String(r.trading_session) as TradingSessionName,
        setup_tag: String(r.setup_tag),
        emotion_tag: String(r.emotion_tag),
        aligned_with_quantforge_signal: Number(r.aligned_with_quantforge_signal) === 1,
        context_regime_at_entry: String(r.context_regime_at_entry),
        notes_text: String(r.notes_text),
        updated_at_us: Number(r.updated_at_us),
      };
      map.set(note.position_id, note);
    }
    return map;
  }

  listIndicatorPresets(accountId = DEFAULT_ACCOUNT_ID): IndicatorPresetRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM indicator_preset WHERE account_id = ? ORDER BY is_builtin DESC, created_at_us DESC')
      .all(accountId) as Record<string, unknown>[];
    return rows.map((r) => ({
      preset_id: String(r.preset_id),
      account_id: String(r.account_id),
      name: String(r.name),
      description: String(r.description),
      indicators: JSON.parse(String(r.indicators_json)) as IndicatorItemConfig[],
      is_builtin: Number(r.is_builtin) === 1,
      created_at_us: Number(r.created_at_us),
    }));
  }

  saveIndicatorPreset(preset: IndicatorPresetRecord): void {
    this.db
      .prepare(`
        INSERT INTO indicator_preset (
          preset_id, account_id, name, description, indicators_json, is_builtin, created_at_us
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(preset_id) DO UPDATE SET
          name = excluded.name,
          description = excluded.description,
          indicators_json = excluded.indicators_json
      `)
      .run(
        preset.preset_id,
        preset.account_id,
        preset.name,
        preset.description,
        JSON.stringify(preset.indicators),
        preset.is_builtin ? 1 : 0,
        preset.created_at_us,
      );
  }

  deleteIndicatorPreset(presetId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM indicator_preset WHERE preset_id = ? AND is_builtin = 0')
      .run(presetId);
    return Number(res.changes) > 0;
  }

  recordExperimentRun(run: {
    readonly run_id: string;
    readonly run_type: 'ARENA' | 'ABLATION_P9' | 'SYS2_WALKFORWARD';
    readonly symbol: string;
    readonly timeframe: string;
    readonly verdict: string | null;
    readonly total_trials_evaluated: number;
    readonly report_hash_sha256: string;
    readonly summary_json: string;
    readonly created_at_us: number;
  }): void {
    this.db
      .prepare(`
        INSERT OR REPLACE INTO experiment_run (
          run_id, run_type, symbol, timeframe, verdict,
          total_trials_evaluated, report_hash_sha256, summary_json, created_at_us
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        run.run_id,
        run.run_type,
        run.symbol,
        run.timeframe,
        run.verdict,
        run.total_trials_evaluated,
        run.report_hash_sha256,
        run.summary_json,
        run.created_at_us,
      );
  }

  private mapOrder(r: Record<string, unknown>): FxOrder {
    return {
      order_id: String(r.order_id),
      account_id: String(r.account_id),
      symbol: String(r.symbol),
      source_type: String(r.source_type) as FxOrder['source_type'],
      signal_id: r.signal_id === null ? null : String(r.signal_id),
      side: String(r.side) as FxOrder['side'],
      order_type: String(r.order_type) as FxOrder['order_type'],
      lot_size: Number(r.lot_size),
      units: Number(r.units),
      entry_price_quote: Number(r.entry_price_quote),
      requested_price: Number(r.requested_price || r.entry_price_quote),
      slippage_pips: Number(r.slippage_pips ?? 0),
      spread_pips: Number(r.spread_pips),
      pip_value_usd: Number(r.pip_value_usd),
      required_margin_usd: Number(r.required_margin_usd),
      tp_price: r.tp_price === null ? null : Number(r.tp_price),
      sl_price: r.sl_price === null ? null : Number(r.sl_price),
      status: String(r.status) as FxOrder['status'],
      fill_price: r.fill_price === null ? null : Number(r.fill_price),
      commission_usd: Number(r.commission_usd),
      reject_or_expire_reason:
        r.reject_or_expire_reason === null ? null : String(r.reject_or_expire_reason),
      created_at_us: Number(r.created_at_us),
      filled_at_us: r.filled_at_us === null ? null : Number(r.filled_at_us),
    };
  }

  private mapPosition(r: Record<string, unknown>): FxPosition {
    return {
      position_id: String(r.position_id),
      account_id: String(r.account_id),
      symbol: String(r.symbol),
      entry_order_id: String(r.entry_order_id),
      experiment_run_id: r.experiment_run_id === null ? null : String(r.experiment_run_id),
      side: String(r.side) as FxPosition['side'],
      lot_size: Number(r.lot_size),
      units: Number(r.units),
      pip_size: Number(r.pip_size),
      pip_value_usd: Number(r.pip_value_usd),
      open_price: Number(r.open_price),
      margin_locked_usd: Number(r.margin_locked_usd),
      tp_price: r.tp_price === null ? null : Number(r.tp_price),
      sl_price: r.sl_price === null ? null : Number(r.sl_price),
      status: String(r.status) as FxPosition['status'],
      close_price: r.close_price === null ? null : Number(r.close_price),
      close_reason: r.close_reason === null ? null : (String(r.close_reason) as FxPosition['close_reason']),
      realized_pips: r.realized_pips === null ? null : Number(r.realized_pips),
      gross_pnl_usd: r.gross_pnl_usd === null ? null : Number(r.gross_pnl_usd),
      commission_usd: Number(r.commission_usd),
      accrued_swap_usd: Number(r.accrued_swap_usd),
      net_pnl_usd: r.net_pnl_usd === null ? null : Number(r.net_pnl_usd),
      intrabar_policy_note:
        r.intrabar_policy_note === null ? null : String(r.intrabar_policy_note),
      opened_at_us: Number(r.opened_at_us),
      closed_at_us: r.closed_at_us === null ? null : Number(r.closed_at_us),
      last_swap_eval_us: Number(r.last_swap_eval_us),
    };
  }
}
