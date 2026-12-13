/**
 * QuantForge Phase 10 — Canonical Forex Paper-Trading & Gateway Types.
 *
 * STRICT INVARIANTS:
 * - 100% Paper Execution Only (no live money, no broker credentials, no live routing).
 * - Deterministic pure simulation core (zero wall-clock Date.now() in broker evaluation).
 */

export type AssetClass =
  | 'FOREX_MAJOR'
  | 'FOREX_CROSS'
  | 'XAUUSD_GOLD'
  | 'CRYPTO_SPOT'
  | 'ID_EQUITIES_IDX';

export type ForexSide = 'BUY' | 'SELL';

export type ForexOrderType =
  | 'MARKET'
  | 'BUY_LIMIT'
  | 'SELL_LIMIT'
  | 'BUY_STOP'
  | 'SELL_STOP';

export type ForexOrderStatus = 'PENDING' | 'FILLED' | 'CANCELLED' | 'EXPIRED';

export type ForexPositionStatus = 'OPEN' | 'CLOSED';

export type ForexCloseReason =
  | 'TP_HIT'
  | 'SL_HIT'
  | 'MANUAL_CLOSE'
  | 'PARTIAL_CLOSE'
  | 'STOP_OUT'
  | 'HORIZON_EXIT';

export type TradingSessionName =
  | 'SYDNEY'
  | 'TOKYO'
  | 'LONDON'
  | 'NEW_YORK'
  | 'OVERLAP_LDN_NY'
  | 'OFF_HOURS';

export type FeedMode = 'OFFLINE_REPLAY' | 'LIVE_PUBLIC';

export type TimeframeKey = '1s' | '5s' | '15s' | '30s' | '1m' | '5m' | '15m' | '1h' | '4h' | '1d';

export interface ForexDemoAccount {
  readonly account_id: string;
  readonly label: string;
  readonly account_currency: string;
  readonly leverage: number;
  readonly initial_balance_usd: number;
  readonly balance_usd: number;
  readonly used_margin_usd: number;
  readonly margin_call_pct: number;
  readonly stop_out_pct: number;
  readonly friction_preset_key: string;
  readonly created_at_us: number;
  readonly updated_at_us: number;
}

export interface FxInstrumentMeta {
  readonly symbol: string;
  readonly display_name: string;
  readonly base_currency: string;
  readonly quote_currency: string;
  readonly asset_class: AssetClass;
  readonly contract_size: number;
  readonly pip_size: number;
  readonly price_precision: number;
  readonly min_lot: number;
  readonly lot_step: number;
  readonly default_spread_pips: number;
  readonly base_slippage_pips: number;
  readonly commission_per_lot_usd: number;
  readonly swap_long_points: number;
  readonly swap_short_points: number;
  readonly triple_swap_weekday: number;
  readonly friction_preset_key: string;
}

export interface FxQuote {
  readonly symbol: string;
  readonly bid: number;
  readonly ask: number;
  readonly mid: number;
  readonly spread_price: number;
  readonly spread_pips: number;
  readonly change_pct_24h: number;
  readonly high_24h: number;
  readonly low_24h: number;
  readonly timestamp_us: number;
  readonly source: FeedMode;
}

export interface FxRateMap {
  readonly [symbol: string]: number;
}

export interface FxOrder {
  readonly order_id: string;
  readonly account_id: string;
  readonly symbol: string;
  readonly source_type: 'MANUAL' | 'AUTO_SIGNAL';
  readonly signal_id: string | null;
  readonly side: ForexSide;
  readonly order_type: ForexOrderType;
  readonly lot_size: number;
  readonly units: number;
  readonly entry_price_quote: number;
  readonly requested_price: number;
  readonly slippage_pips: number;
  readonly spread_pips: number;
  readonly pip_value_usd: number;
  readonly required_margin_usd: number;
  readonly tp_price: number | null;
  readonly sl_price: number | null;
  readonly status: ForexOrderStatus;
  readonly fill_price: number | null;
  readonly commission_usd: number;
  readonly reject_or_expire_reason: string | null;
  readonly created_at_us: number;
  readonly filled_at_us: number | null;
}

export interface FxPosition {
  readonly position_id: string;
  readonly account_id: string;
  readonly symbol: string;
  readonly entry_order_id: string;
  readonly experiment_run_id: string | null;
  readonly side: ForexSide;
  readonly lot_size: number;
  readonly units: number;
  readonly pip_size: number;
  readonly pip_value_usd: number;
  readonly open_price: number;
  readonly margin_locked_usd: number;
  readonly tp_price: number | null;
  readonly sl_price: number | null;
  readonly status: ForexPositionStatus;
  readonly close_price: number | null;
  readonly close_reason: ForexCloseReason | null;
  readonly realized_pips: number | null;
  readonly gross_pnl_usd: number | null;
  readonly commission_usd: number;
  readonly accrued_swap_usd: number;
  readonly net_pnl_usd: number | null;
  readonly intrabar_policy_note: string | null;
  readonly opened_at_us: number;
  readonly closed_at_us: number | null;
  readonly last_swap_eval_us: number;
}

export interface OpenPositionLiveView extends FxPosition {
  readonly mark_price: number;
  readonly current_bid: number;
  readonly current_ask: number;
  readonly floating_pips: number;
  readonly floating_pnl_usd: number;
}

export interface FxJournalNote {
  readonly note_id: string;
  readonly position_id: string;
  readonly trading_session: TradingSessionName;
  readonly setup_tag: string;
  readonly emotion_tag: string;
  readonly aligned_with_quantforge_signal: boolean;
  readonly context_regime_at_entry: string;
  readonly notes_text: string;
  readonly updated_at_us: number;
}

export interface IndicatorItemConfig {
  readonly id: string;
  readonly key: string;
  readonly label: string;
  readonly category: 'trend' | 'momentum' | 'volatility' | 'volume';
  readonly pane: 'overlay' | 'subpane';
  readonly visible: boolean;
  readonly color: string;
  readonly params: Record<string, number>;
}

export interface IndicatorPresetRecord {
  readonly preset_id: string;
  readonly account_id: string;
  readonly name: string;
  readonly description: string;
  readonly indicators: IndicatorItemConfig[];
  readonly is_builtin: boolean;
  readonly created_at_us: number;
}

export interface AccountTelemetry {
  readonly account_id: string;
  readonly label: string;
  readonly account_currency: string;
  readonly leverage: number;
  readonly initial_balance_usd: number;
  readonly balance_usd: number;
  readonly floating_pnl_usd: number;
  readonly accrued_swap_usd: number;
  readonly equity_usd: number;
  readonly used_margin_usd: number;
  readonly free_margin_usd: number;
  readonly margin_level_pct: number | null;
  readonly margin_call_active: boolean;
  readonly stop_out_pct: number;
  readonly friction_preset_key: string;
}

export interface ReplayOhlcBar {
  readonly symbol: string;
  readonly timeframe: TimeframeKey;
  readonly timestamp_us: number;
  readonly start_time_us: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
  readonly spread_price: number;
}

export interface ContextShockGuardStatus {
  readonly regime: string;
  readonly warning_active: boolean;
  readonly headline_summary: string;
  readonly sentiment_score: number;
  readonly confidence_score: number;
  readonly upcoming_high_impact_event: string | null;
  readonly minutes_to_event: number | null;
}

export interface PlaceOrderInput {
  readonly account_id: string;
  readonly symbol: string;
  readonly source_type?: 'MANUAL' | 'AUTO_SIGNAL';
  readonly signal_id?: string | null;
  readonly side: ForexSide;
  readonly order_type: ForexOrderType;
  readonly lot_size: number;
  readonly limit_or_stop_price?: number | null;
  readonly tp_price?: number | null;
  readonly sl_price?: number | null;
  readonly acknowledge_context_warning?: boolean;
  readonly timestamp_us: number;
}

export interface EvaluationEvent {
  readonly event_type:
    | 'ORDER_FILLED'
    | 'ORDER_EXPIRED'
    | 'POSITION_CLOSED'
    | 'SWAP_CHARGED'
    | 'MARGIN_CALL'
    | 'STOP_OUT';
  readonly symbol: string;
  readonly entity_id: string;
  readonly message: string;
  readonly timestamp_us: number;
  readonly net_pnl_usd?: number;
  readonly realized_pips?: number;
  readonly close_reason?: ForexCloseReason;
}

export interface SessionStatusSummary {
  readonly primary_session: TradingSessionName;
  readonly active_sessions: TradingSessionName[];
  readonly utc_hour: number;
  readonly utc_minute: number;
  readonly is_london_ny_overlap: boolean;
}
