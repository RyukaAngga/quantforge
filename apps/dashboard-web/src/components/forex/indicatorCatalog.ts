import type { ActiveIndicatorConfig, IndicatorSnapshotLite } from "@/lib/fxTypes"

export interface IndicatorCatalogEntry {
  key: string
  label: string
  shortDesc: string
  category: "trend" | "momentum" | "volatility" | "volume"
  pane: "overlay" | "subpane"
  defaultColor: string
  defaultParams: Record<string, number>
  /** Query-string override mapping to Phase 6.5 TechnicalIndicatorEngine config keys */
  engineParamMap?: Record<string, string>
  /** Extract 1 or more named line/histogram series from Phase 6.5 IndicatorSnapshot */
  extractSeries: (
    snapshots: IndicatorSnapshotLite[],
    primaryColor: string,
  ) => Array<{
    name: string
    color: string
    kind?: "line" | "histogram"
    dashed?: boolean
    values: Array<number | null>
  }>
}

/**
 * 1-to-1 catalog of all 19 strictly-causal QuantForge Phase 6.5 indicators.
 */
export const INDICATOR_CATALOG: IndicatorCatalogEntry[] = [
  // ---- TREND & MOVING AVERAGES ----
  {
    key: "ema_fast",
    label: "EMA (Fast)",
    shortDesc: "Exponential Moving Average (default 9)",
    category: "trend",
    pane: "overlay",
    defaultColor: "#fcd535",
    defaultParams: { period: 9 },
    engineParamMap: { period: "ema_fast_period" },
    extractSeries: (snaps, color) => [
      { name: "EMA Fast", color, values: snaps.map((s) => s.ema_fast) },
    ],
  },
  {
    key: "ema_mid",
    label: "EMA (Mid)",
    shortDesc: "Exponential Moving Average (default 21)",
    category: "trend",
    pane: "overlay",
    defaultColor: "#38bdf8",
    defaultParams: { period: 21 },
    engineParamMap: { period: "ema_mid_period" },
    extractSeries: (snaps, color) => [
      { name: "EMA Mid", color, values: snaps.map((s) => s.ema_mid) },
    ],
  },
  {
    key: "ema_slow",
    label: "EMA (Slow 50)",
    shortDesc: "Institutional swing trend EMA (default 50)",
    category: "trend",
    pane: "overlay",
    defaultColor: "#f59e0b",
    defaultParams: { period: 50 },
    engineParamMap: { period: "ema_slow_period" },
    extractSeries: (snaps, color) => [
      { name: "EMA Slow", color, values: snaps.map((s) => s.ema_slow) },
    ],
  },
  {
    key: "sma_fast",
    label: "SMA (Fast / Slow)",
    shortDesc: "Simple Moving Average pair (20 / 50)",
    category: "trend",
    pane: "overlay",
    defaultColor: "#a78bfa",
    defaultParams: { period: 20 },
    engineParamMap: { period: "sma_fast_period" },
    extractSeries: (snaps, color) => [
      { name: "SMA Fast", color, values: snaps.map((s) => s.sma_fast) },
      { name: "SMA Slow", color: "#818cf8", dashed: true, values: snaps.map((s) => s.sma_slow) },
    ],
  },
  {
    key: "wma",
    label: "WMA / VWMA",
    shortDesc: "Linearly & Volume-Weighted Moving Averages",
    category: "trend",
    pane: "overlay",
    defaultColor: "#f472b6",
    defaultParams: { period: 20 },
    engineParamMap: { period: "wma_period" },
    extractSeries: (snaps, color) => [
      { name: "WMA", color, values: snaps.map((s) => s.wma) },
      { name: "VWMA", color: "#fb7185", dashed: true, values: snaps.map((s) => s.vwma) },
    ],
  },
  {
    key: "supertrend",
    label: "Supertrend (ATR)",
    shortDesc: "ATR-based causal trailing trend line",
    category: "trend",
    pane: "overlay",
    defaultColor: "#0ecb81",
    defaultParams: { period: 10, multiplier: 3 },
    engineParamMap: { period: "supertrend_atr_period", multiplier: "supertrend_multiplier" },
    extractSeries: (snaps, color) => [
      { name: "Supertrend", color, values: snaps.map((s) => s.supertrend?.value ?? null) },
    ],
  },
  {
    key: "ichimoku",
    label: "Ichimoku Cloud (Causal)",
    shortDesc: "Tenkan, Kijun & zero-lookahead active Senkou A/B",
    category: "trend",
    pane: "overlay",
    defaultColor: "#2dd4bf",
    defaultParams: { tenkan: 9, kijun: 26 },
    engineParamMap: { tenkan: "ichimoku_tenkan_period", kijun: "ichimoku_kijun_period" },
    extractSeries: (snaps, color) => [
      { name: "Tenkan", color, values: snaps.map((s) => s.ichimoku?.tenkan_sen ?? null) },
      { name: "Kijun", color: "#f97316", values: snaps.map((s) => s.ichimoku?.kijun_sen ?? null) },
      { name: "Senkou A", color: "#0ecb81", dashed: true, values: snaps.map((s) => s.ichimoku?.senkou_span_a_current ?? null) },
      { name: "Senkou B", color: "#f6465d", dashed: true, values: snaps.map((s) => s.ichimoku?.senkou_span_b_current ?? null) },
    ],
  },

  // ---- MOMENTUM & OSCILLATORS ----
  {
    key: "rsi",
    label: "RSI (Wilder)",
    shortDesc: "Relative Strength Index (0–100, OB 70 / OS 30)",
    category: "momentum",
    pane: "subpane",
    defaultColor: "#0ecb81",
    defaultParams: { period: 14, overbought: 70, oversold: 30 },
    engineParamMap: { period: "rsi_period" },
    extractSeries: (snaps, color) => [
      { name: "RSI", color, values: snaps.map((s) => s.rsi) },
    ],
  },
  {
    key: "stoch_rsi",
    label: "Stochastic RSI (%K / %D)",
    shortDesc: "Fast momentum oscillator on RSI",
    category: "momentum",
    pane: "subpane",
    defaultColor: "#38bdf8",
    defaultParams: { period: 14 },
    engineParamMap: { period: "stoch_rsi_period" },
    extractSeries: (snaps, color) => [
      { name: "%K", color, values: snaps.map((s) => s.stoch_rsi?.k ?? null) },
      { name: "%D", color: "#f59e0b", values: snaps.map((s) => s.stoch_rsi?.d ?? null) },
    ],
  },
  {
    key: "macd",
    label: "MACD (12, 26, 9)",
    shortDesc: "Moving Average Convergence Divergence + Histogram",
    category: "momentum",
    pane: "subpane",
    defaultColor: "#38bdf8",
    defaultParams: { fast: 12, slow: 26, signal: 9 },
    engineParamMap: {
      fast: "macd_fast_period",
      slow: "macd_slow_period",
      signal: "macd_signal_period",
    },
    extractSeries: (snaps, color) => [
      { name: "Histogram", color: "#0ecb81", kind: "histogram", values: snaps.map((s) => s.macd?.histogram ?? null) },
      { name: "MACD", color, values: snaps.map((s) => s.macd?.macd_line ?? null) },
      { name: "Signal", color: "#f59e0b", values: snaps.map((s) => s.macd?.signal_line ?? null) },
    ],
  },
  {
    key: "dmi_adx",
    label: "ADX / DMI (+DI / -DI)",
    shortDesc: "Wilder trend strength & directional movement",
    category: "momentum",
    pane: "subpane",
    defaultColor: "#fcd535",
    defaultParams: { period: 14 },
    engineParamMap: { period: "adx_period" },
    extractSeries: (snaps, color) => [
      { name: "ADX", color, values: snaps.map((s) => s.dmi_adx?.adx ?? null) },
      { name: "+DI", color: "#0ecb81", values: snaps.map((s) => s.dmi_adx?.plus_di ?? null) },
      { name: "-DI", color: "#f6465d", values: snaps.map((s) => s.dmi_adx?.minus_di ?? null) },
    ],
  },
  {
    key: "cci",
    label: "CCI (Commodity Channel)",
    shortDesc: "Mean-deviation oscillator (±100 thresholds)",
    category: "momentum",
    pane: "subpane",
    defaultColor: "#c084fc",
    defaultParams: { period: 20 },
    engineParamMap: { period: "cci_period" },
    extractSeries: (snaps, color) => [
      { name: "CCI", color, values: snaps.map((s) => s.cci) },
    ],
  },
  {
    key: "williams_r",
    label: "Williams %R & ROC",
    shortDesc: "Overbought/oversold close position (-100..0)",
    category: "momentum",
    pane: "subpane",
    defaultColor: "#fb7185",
    defaultParams: { period: 14 },
    engineParamMap: { period: "williams_r_period" },
    extractSeries: (snaps, color) => [
      { name: "Williams %R", color, values: snaps.map((s) => s.williams_r) },
    ],
  },

  // ---- VOLATILITY & CHANNELS ----
  {
    key: "bollinger",
    label: "Bollinger Bands (20, 2.0)",
    shortDesc: "Upper / Middle / Lower volatility envelope",
    category: "volatility",
    pane: "overlay",
    defaultColor: "#60a5fa",
    defaultParams: { period: 20, std: 2 },
    engineParamMap: { period: "bb_period", std: "bb_std_multiplier" },
    extractSeries: (snaps, color) => [
      { name: "BB Upper", color, values: snaps.map((s) => s.bollinger?.upper ?? null) },
      { name: "BB Mid", color: "#94a3b8", dashed: true, values: snaps.map((s) => s.bollinger?.middle ?? null) },
      { name: "BB Lower", color, values: snaps.map((s) => s.bollinger?.lower ?? null) },
    ],
  },
  {
    key: "keltner",
    label: "Keltner + TTM Squeeze",
    shortDesc: "ATR channel overlay for volatility compression",
    category: "volatility",
    pane: "overlay",
    defaultColor: "#f97316",
    defaultParams: { period: 20, multiplier: 1.5 },
    engineParamMap: { period: "kc_ema_period", multiplier: "kc_atr_multiplier" },
    extractSeries: (snaps, color) => [
      { name: "KC Upper", color, dashed: true, values: snaps.map((s) => s.keltner?.upper ?? null) },
      { name: "KC Lower", color, dashed: true, values: snaps.map((s) => s.keltner?.lower ?? null) },
    ],
  },
  {
    key: "donchian",
    label: "Donchian Channel (Turtle)",
    shortDesc: "N-bar breakout high/low channel",
    category: "volatility",
    pane: "overlay",
    defaultColor: "#22d3ee",
    defaultParams: { period: 20 },
    engineParamMap: { period: "donchian_period" },
    extractSeries: (snaps, color) => [
      { name: "DC Upper", color, values: snaps.map((s) => s.donchian?.upper ?? null) },
      { name: "DC Lower", color, values: snaps.map((s) => s.donchian?.lower ?? null) },
    ],
  },
  {
    key: "atr",
    label: "ATR (Average True Range)",
    shortDesc: "True volatility in price units for SL sizing",
    category: "volatility",
    pane: "subpane",
    defaultColor: "#fbbf24",
    defaultParams: { period: 14 },
    engineParamMap: { period: "atr_period" },
    extractSeries: (snaps, color) => [
      { name: "ATR", color, values: snaps.map((s) => s.atr) },
    ],
  },

  // ---- VOLUME & SESSION FLOW ----
  {
    key: "session_vwap",
    label: "UTC Session VWAP",
    shortDesc: "Institutional daily 00:00 UTC anchored VWAP",
    category: "volume",
    pane: "overlay",
    defaultColor: "#c084fc",
    defaultParams: {},
    extractSeries: (snaps, color) => [
      { name: "Session VWAP", color, dashed: true, values: snaps.map((s) => s.session_vwap?.vwap ?? null) },
    ],
  },
  {
    key: "mfi_cmf",
    label: "MFI / CMF / OBV Flow",
    shortDesc: "Money Flow Index (0–100) volume-weighted momentum",
    category: "volume",
    pane: "subpane",
    defaultColor: "#34d399",
    defaultParams: { period: 14 },
    engineParamMap: { period: "mfi_period" },
    extractSeries: (snaps, color) => [
      { name: "MFI", color, values: snaps.map((s) => s.mfi) },
    ],
  },
]

export const DEFAULT_ACTIVE_INDICATORS: ActiveIndicatorConfig[] = [
  {
    id: "ind-ema9",
    key: "ema_fast",
    label: "EMA (Fast)",
    category: "trend",
    pane: "overlay",
    visible: true,
    color: "#fcd535",
    params: { period: 9 },
  },
  {
    id: "ind-ema21",
    key: "ema_mid",
    label: "EMA (Mid)",
    category: "trend",
    pane: "overlay",
    visible: true,
    color: "#38bdf8",
    params: { period: 21 },
  },
  {
    id: "ind-vwap",
    key: "session_vwap",
    label: "UTC Session VWAP",
    category: "volume",
    pane: "overlay",
    visible: true,
    color: "#c084fc",
    params: {},
  },
  {
    id: "ind-rsi",
    key: "rsi",
    label: "RSI (Wilder)",
    category: "momentum",
    pane: "subpane",
    visible: true,
    color: "#0ecb81",
    params: { period: 14, overbought: 70, oversold: 30 },
  },
]

export function getCatalogEntry(key: string): IndicatorCatalogEntry | undefined {
  return INDICATOR_CATALOG.find((c) => c.key === key)
}
