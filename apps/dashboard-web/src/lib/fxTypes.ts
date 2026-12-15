export type AssetClass =
  | "FOREX_MAJOR"
  | "FOREX_CROSS"
  | "XAUUSD_GOLD"
  | "CRYPTO_SPOT"
  | "ID_EQUITIES_IDX"

export type ForexSide = "BUY" | "SELL"
export type ForexOrderType =
  | "MARKET"
  | "BUY_LIMIT"
  | "SELL_LIMIT"
  | "BUY_STOP"
  | "SELL_STOP"
export type FeedMode = "OFFLINE_REPLAY" | "LIVE_PUBLIC"
export type TimeframeKey = "1s" | "5s" | "15s" | "30s" | "1m" | "5m" | "15m" | "1h" | "4h" | "1d"
export type TradingSessionName =
  | "SYDNEY"
  | "TOKYO"
  | "LONDON"
  | "NEW_YORK"
  | "OVERLAP_LDN_NY"
  | "OFF_HOURS"

export interface DemoProfileOption {
  profile_key: string
  label: string
  initial_balance_usd: number
  leverage: number
  friction_preset_key: string
  description: string
}

export interface FxInstrumentMeta {
  symbol: string
  display_name: string
  base_currency: string
  quote_currency: string
  asset_class: AssetClass
  contract_size: number
  pip_size: number
  price_precision: number
  min_lot: number
  lot_step: number
  default_spread_pips: number
  commission_per_lot_usd: number
  swap_long_points: number
  swap_short_points: number
  triple_swap_weekday: number
  friction_preset_key: string
}

export interface FxQuote {
  symbol: string
  bid: number
  ask: number
  mid: number
  spread_price: number
  spread_pips: number
  change_pct_24h: number
  high_24h: number
  low_24h: number
  timestamp_us: number
  source: FeedMode
}

export interface AccountTelemetry {
  account_id: string
  label: string
  account_currency: string
  leverage: number
  initial_balance_usd: number
  balance_usd: number
  floating_pnl_usd: number
  accrued_swap_usd: number
  equity_usd: number
  used_margin_usd: number
  free_margin_usd: number
  margin_level_pct: number | null
  margin_call_active: boolean
  stop_out_pct: number
  friction_preset_key: string
}

export interface FxOrder {
  order_id: string
  account_id: string
  symbol: string
  source_type: "MANUAL" | "AUTO_SIGNAL"
  signal_id: string | null
  side: ForexSide
  order_type: ForexOrderType
  lot_size: number
  units: number
  entry_price_quote: number
  spread_pips: number
  pip_value_usd: number
  required_margin_usd: number
  tp_price: number | null
  sl_price: number | null
  status: "PENDING" | "FILLED" | "CANCELLED" | "EXPIRED"
  fill_price: number | null
  commission_usd: number
  reject_or_expire_reason: string | null
  created_at_us: number
  filled_at_us: number | null
}

export interface FxPosition {
  position_id: string
  account_id: string
  symbol: string
  entry_order_id: string
  side: ForexSide
  lot_size: number
  units: number
  pip_size: number
  pip_value_usd: number
  open_price: number
  margin_locked_usd: number
  tp_price: number | null
  sl_price: number | null
  status: "OPEN" | "CLOSED"
  close_price: number | null
  close_reason: string | null
  realized_pips: number | null
  gross_pnl_usd: number | null
  commission_usd: number
  accrued_swap_usd: number
  net_pnl_usd: number | null
  intrabar_policy_note: string | null
  opened_at_us: number
  closed_at_us: number | null
}

export interface OpenPositionLiveView extends FxPosition {
  mark_price: number
  current_bid: number
  current_ask: number
  floating_pips: number
  floating_pnl_usd: number
}

export interface ContextShockGuardStatus {
  regime: string
  warning_active: boolean
  headline_summary: string
  sentiment_score: number
  confidence_score: number
  upcoming_high_impact_event: string | null
  minutes_to_event: number | null
}

export interface SessionClock {
  primary_session: TradingSessionName
  active_sessions: TradingSessionName[]
  utc_hour: number
  utc_minute: number
  is_london_ny_overlap: boolean
}

export interface FxSessionPayload {
  mode: FeedMode
  live_error: string | null
  simulation_only: boolean
  holdout_lock: { status: string; unlock_count: number }
  session_clock: SessionClock
  account: AccountTelemetry
  demo_profiles: DemoProfileOption[]
  instruments: FxInstrumentMeta[]
  quotes: Record<string, FxQuote>
  active_symbol: string
  active_quote: FxQuote
  shock_guard: ContextShockGuardStatus
  open_positions: OpenPositionLiveView[]
  pending_orders: FxOrder[]
  recent_closed: FxPosition[]
}

export interface ReplayOhlcBar {
  symbol: string
  timeframe: TimeframeKey
  timestamp_us: number
  start_time_us: number
  open: number
  high: number
  low: number
  close: number
  volume: number
  spread_price: number
}

export interface IndicatorSnapshotLite {
  candle_index: number
  timestamp_us: number
  close: number
  sma_fast: number | null
  sma_slow: number | null
  ema_fast: number | null
  ema_mid: number | null
  ema_slow: number | null
  ema_trend: number | null
  wma: number | null
  vwma: number | null
  rsi: number | null
  stoch_rsi: { k: number | null; d: number | null }
  macd: { macd_line: number | null; signal_line: number | null; histogram: number | null }
  roc: number | null
  cci: number | null
  williams_r: number | null
  bollinger: { middle: number; upper: number; lower: number; bandwidth: number; percent_b: number | null } | null
  atr: number | null
  atr_pct: number | null
  keltner: { middle: number; upper: number; lower: number } | null
  ttm_squeeze_on: boolean | null
  donchian: { upper: number; lower: number; middle: number; width_pct: number } | null
  dmi_adx: { plus_di: number | null; minus_di: number | null; dx: number | null; adx: number | null }
  supertrend: { value: number; direction: 1 | -1; upper_band: number; lower_band: number } | null
  ichimoku: {
    tenkan_sen: number | null
    kijun_sen: number | null
    senkou_span_a_current: number | null
    senkou_span_b_current: number | null
    cloud_bullish: boolean | null
    price_vs_cloud: string | null
  }
  session_vwap: { vwap: number | null; deviation_pct: number | null }
  rolling_vwap: { vwap: number | null; deviation_pct: number | null }
  obv: { obv: number; obv_ema: number | null }
  mfi: number | null
  cmf: number | null
}

export interface CandlesResponse {
  symbol: string
  display_name: string
  timeframe: TimeframeKey
  source: FeedMode
  live_error: string | null
  quote: FxQuote
  indicator_config_hash: string
  bars: ReplayOhlcBar[]
  indicators: IndicatorSnapshotLite[]
}

export interface ActiveIndicatorConfig {
  id: string
  key: string
  label: string
  category: "trend" | "momentum" | "volatility" | "volume"
  pane: "overlay" | "subpane"
  visible: boolean
  color: string
  params: Record<string, number>
}

export interface IndicatorPresetRecord {
  preset_id: string
  account_id: string
  name: string
  description: string
  indicators: ActiveIndicatorConfig[]
  is_builtin: boolean
  created_at_us: number
}

export interface ContextDashboardPayload {
  symbol: string
  asset_class: string
  as_of_timestamp_us: number
  shock_guard: ContextShockGuardStatus
  currency_bias: Array<{ currency: string; score: number; regime: string }>
  calendar: Array<{
    id: string
    currency: string
    title: string
    impact: "HIGH" | "MEDIUM" | "LOW"
    time_utc: string
    minutes_from_now: number
    forecast: string
    previous: string
    actual: string | null
    spread_warning: boolean
  }>
  headlines: Array<{
    id: string
    source: string
    title: string
    category: string
    sentiment: number
    reliability: number
    is_policy_leader: boolean
    available_timestamp_us: number
  }>
}

export interface StrategyLabReport {
  symbol: string
  timeframe: string
  candle_count: number
  preset_name: string
  report_hash: string
  total_trials_evaluated: number
  strategies_surviving_multiple_testing: number
  leaderboard: Array<{
    rank: number
    strategy_id: string
    display_name: string
    long_signals: number
    short_signals: number
    closed_trades: number
    win_rate_pct: number | null
    net_pnl_usdt: number
    cumulative_return_pct: number
    max_drawdown_pct: number
    sharpe_ratio: number | null
    profit_factor: number | null
    deflated_sharpe_ratio: number | null
    bh_q_value: number | null
    passes_multiple_testing: boolean
  }>
  top_confluence: Array<{
    pair: string
    agreed_bars: number
    agreement_rate_pct: number | null
    agreed_closed_trades: number
    agreed_win_rate_pct: number | null
    agreed_avg_net_return_bps: number | null
  }>
  latest_signals: Array<{
    strategy_id: string
    display_name: string
    action: "LONG" | "SHORT" | "ABSTAIN"
    confidence: number
    reason: string
  }>
  cta_trailing?: {
    strategy_id: "chandelier_55_atr3_cta"
    display_name: string
    active_position: "LONG" | "SHORT" | "FLAT"
    latest_action: "LONG" | "SHORT" | "ABSTAIN"
    reason: string
    risk_weight: number
    atr14: number | null
    init_stop_price: number | null
    active_trailing_stop_price: number | null
    entry_price: number | null
    closed_trades: number
    win_rate_pct: number | null
    profit_factor: number | null
    mean_vol_return_pct: number
    cumulative_vol_return_pct: number
    max_drawdown_vol_pct: number
  }
}

export interface JournalResponse {
  summary: {
    total_trades: number
    wins: number
    losses: number
    win_rate_pct: number
    profit_factor_net: number | null
    net_pnl_usd: number
    total_pips: number
    total_commission_usd: number
    total_swap_usd: number
    max_drawdown_pct: number
  }
  equity_curve: Array<{ label: string; equity: number }>
  by_pair: Array<{ symbol: string; trades: number; wins: number; net_pnl: number; pips: number }>
  by_session: Array<{ session: string; trades: number; wins: number; net_pnl: number; pips: number }>
  entries: Array<{
    position: FxPosition
    note: {
      note_id: string
      position_id: string
      trading_session: TradingSessionName
      setup_tag: string
      emotion_tag: string
      aligned_with_quantforge_signal: boolean
      context_regime_at_entry: string
      notes_text: string
      updated_at_us: number
    } | null
  }>
}
