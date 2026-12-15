/**
 * QuantForge Phase 10 — Direct Read-Only Bridge to Phases 6.5, 7, 8, & 9 Engines.
 *
 * Imports compiled dist modules from protected services (zero edits to protected roots!):
 * - Phase 6.5: TechnicalIndicatorEngine (all 19 causal indicators), 9 built-in strategies,
 *              StrategyComparisonArena (Confluence Matrix + DSR + BH-FDR)
 * - Phase 7:   ContextIntelligenceEngine (bilingual EN+ID macro/news NLP + causal index)
 * - Phase 8:   classifyContextRegime (Context Shock Guard)
 */

import type { CanonicalCandleEvent } from '../../../../packages/event-schema/dist/index.js';
import {
  MARKET_EXECUTION_PRESETS,
  TechnicalIndicatorEngine,
  StrategyComparisonArena,
  createDefaultInstitutionalStrategySuite,
  createMarketExecutionConfig,
  type IndicatorConfigOptions,
  type IndicatorSnapshot,
  type MarketPresetName,
} from '../../../../services/strategy-lab/dist/index.js';
import { computeExecutableNetReturn } from '../../../../services/statistical-engine/dist/index.js';
import {
  ContextIntelligenceEngine,
  type ContextAssetClass,
  type RawContextItem,
} from '../../../../services/context-intelligence/dist/index.js';
import {
  classifyContextRegime,
  createContextFusionConfig,
} from '../../../../services/context-fusion/dist/index.js';
import type {
  ContextShockGuardStatus,
  FxInstrumentMeta,
  ReplayOhlcBar,
} from '../types.js';
import { roundTo } from './ForexMath.js';

export interface EconomicCalendarItem {
  readonly id: string;
  readonly currency: string;
  readonly title: string;
  readonly impact: 'HIGH' | 'MEDIUM' | 'LOW';
  readonly time_utc: string;
  readonly minutes_from_now: number;
  readonly forecast: string;
  readonly previous: string;
  readonly actual: string | null;
  readonly spread_warning: boolean;
}

export interface ContextDashboardPayload {
  readonly symbol: string;
  readonly asset_class: ContextAssetClass;
  readonly as_of_timestamp_us: number;
  readonly shock_guard: ContextShockGuardStatus;
  readonly currency_bias: Array<{
    readonly currency: string;
    readonly score: number;
    readonly regime: string;
  }>;
  readonly calendar: EconomicCalendarItem[];
  readonly headlines: Array<{
    readonly id: string;
    readonly source: string;
    readonly title: string;
    readonly category: string;
    readonly sentiment: number;
    readonly reliability: number;
    readonly is_policy_leader: boolean;
    readonly available_timestamp_us: number;
  }>;
}

export function mapInstrumentToContextAsset(inst: FxInstrumentMeta): ContextAssetClass {
  switch (inst.asset_class) {
    case 'XAUUSD_GOLD':
      return 'XAUUSD_GOLD';
    case 'CRYPTO_SPOT':
      return 'CRYPTO';
    case 'ID_EQUITIES_IDX':
      return 'ID_EQUITIES';
    default:
      return 'FOREX_USD';
  }
}

export function toCanonicalCandles(
  inst: FxInstrumentMeta,
  bars: readonly ReplayOhlcBar[],
): CanonicalCandleEvent[] {
  return bars.map((b, i) => ({
    event_id: `fx-${inst.symbol}-${b.timeframe}-${i}`,
    provider: 'quantforge_fx_gateway',
    instrument: inst.display_name,
    event_type: 'CANDLE',
    interval: b.timeframe,
    start_time: b.start_time_us,
    end_time: b.timestamp_us,
    open: String(b.open),
    high: String(b.high),
    low: String(b.low),
    close: String(b.close),
    volume: String(b.volume),
    quote_volume: String(roundTo(b.volume * b.close, 2)),
    trade_count: Math.max(1, Math.round(b.volume / 10)),
    is_closed: true,
    is_synthetic: true,
    timestamps: {
      event_time: b.timestamp_us,
      receive_time: b.timestamp_us,
      process_time: b.timestamp_us,
    },
  }));
}

/**
 * Compute all 19 strictly-causal QuantForge Phase 6.5 indicators for a bar series.
 */
export function computeRealCausalIndicators(
  inst: FxInstrumentMeta,
  bars: readonly ReplayOhlcBar[],
  overrides?: IndicatorConfigOptions,
): {
  readonly indicator_config_hash: string;
  readonly snapshots: readonly Readonly<IndicatorSnapshot>[];
} {
  const engine = new TechnicalIndicatorEngine(overrides);
  const canonical = toCanonicalCandles(inst, bars);
  const snapshots = engine.computeBatch(canonical);
  return {
    indicator_config_hash: engine.config.indicator_config_hash,
    snapshots,
  };
}

/**
 * Curated deterministic bilingual (EN+ID) macro news & policy events evaluated through
 * the real Phase 7 ContextIntelligenceEngine + Phase 8 ContextRegime classifier.
 */
function buildDeterministicContextItems(asOfTimestampUs: number): RawContextItem[] {
  const min = 60_000_000;
  const hr = 60 * min;
  return [
    {
      external_id: 'macro-fomc-1',
      source: 'Federal Reserve',
      title: 'Fed Chair Powell signals patient data-dependent rate path as core inflation cools gradually',
      body: 'FOMC policy statement underscores balanced labor market and steady treasury yields.',
      language: 'en',
      published_timestamp_us: asOfTimestampUs - 95 * min,
      available_timestamp_us: asOfTimestampUs - 90 * min,
      explicit_symbols: ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD'],
    },
    {
      external_id: 'macro-tariff-2',
      source: 'Reuters',
      title: 'Escalating global tariff uncertainty lifts safe-haven gold XAUUSD demand amid cautious risk sentiment',
      body: 'Investors rotate into gold and Swiss franc while monitoring trade tariff negotiations.',
      language: 'en',
      published_timestamp_us: asOfTimestampUs - 50 * min,
      available_timestamp_us: asOfTimestampUs - 45 * min,
      explicit_symbols: ['XAUUSD', 'USDJPY', 'EURUSD'],
    },
    {
      external_id: 'macro-ecb-3',
      source: 'ECB Official',
      title: 'ECB policymakers emphasize services disinflation before committing to further rate cuts',
      body: 'Eurozone PMI stabilizes in London session supporting EUR crosses.',
      language: 'en',
      published_timestamp_us: asOfTimestampUs - 3 * hr,
      available_timestamp_us: asOfTimestampUs - 3 * hr + 5 * min,
      explicit_symbols: ['EURUSD', 'GBPJPY'],
    },
    {
      external_id: 'macro-bi-4',
      source: 'Bank Indonesia',
      title: 'Bank Indonesia mempertahankan suku bunga acuan BI Rate untuk menjaga stabilitas Rupiah dan IHSG',
      body: 'Stabilitas nilai tukar Rupiah mendukung ketahanan saham perbankan besar seperti BBCA.',
      language: 'id',
      published_timestamp_us: asOfTimestampUs - 4 * hr,
      available_timestamp_us: asOfTimestampUs - 4 * hr + 5 * min,
      explicit_symbols: ['BBCAIDR'],
    },
    {
      external_id: 'macro-boj-5',
      source: 'Bank of Japan',
      title: 'BoJ monitors wage momentum and yen volatility closely around key psychological intervention levels',
      body: 'USDJPY and GBPJPY traders stay alert to Tokyo finance ministry verbal guidance.',
      language: 'en',
      published_timestamp_us: asOfTimestampUs - 2 * hr,
      available_timestamp_us: asOfTimestampUs - 2 * hr + 5 * min,
      explicit_symbols: ['USDJPY', 'GBPJPY'],
    },
    {
      external_id: 'macro-crypto-6',
      source: 'Bloomberg',
      title: 'Spot Bitcoin ETF net inflows stay resilient during New York session liquidity expansion',
      body: 'Institutional spot flows offset short-term derivatives funding volatility.',
      language: 'en',
      published_timestamp_us: asOfTimestampUs - 70 * min,
      available_timestamp_us: asOfTimestampUs - 65 * min,
      explicit_symbols: ['BTCUSDT'],
    },
  ];
}

function buildEconomicCalendar(asOfTimestampUs: number): EconomicCalendarItem[] {
  const utcHour = Math.floor((((asOfTimestampUs % 86_400_000_000) + 86_400_000_000) % 86_400_000_000) / 3_600_000_000);
  const nearEvent = utcHour === 13 || utcHour === 14;
  return [
    {
      id: 'cal-us-cpi',
      currency: 'USD',
      title: 'US Core CPI (MoM) & Headline Inflation',
      impact: 'HIGH',
      time_utc: '13:30 UTC',
      minutes_from_now: nearEvent ? 12 : 95,
      forecast: '0.3%',
      previous: '0.3%',
      actual: null,
      spread_warning: nearEvent,
    },
    {
      id: 'cal-fomc-powell',
      currency: 'USD',
      title: 'Fed Chair Powell Press Conference / Monetary Guidance',
      impact: 'HIGH',
      time_utc: '18:30 UTC',
      minutes_from_now: 210,
      forecast: 'Hold',
      previous: 'Hold',
      actual: null,
      spread_warning: false,
    },
    {
      id: 'cal-uk-gdp',
      currency: 'GBP',
      title: 'UK Monthly GDP & Industrial Production',
      impact: 'MEDIUM',
      time_utc: '07:00 UTC',
      minutes_from_now: -180,
      forecast: '0.1%',
      previous: '0.0%',
      actual: '0.2%',
      spread_warning: false,
    },
    {
      id: 'cal-eu-pmi',
      currency: 'EUR',
      title: 'Eurozone HCOB Flash Services PMI',
      impact: 'MEDIUM',
      time_utc: '09:00 UTC',
      minutes_from_now: -90,
      forecast: '51.2',
      previous: '50.8',
      actual: '51.5',
      spread_warning: false,
    },
    {
      id: 'cal-jp-boj',
      currency: 'JPY',
      title: 'BoJ Summary of Opinions & Core Machinery Orders',
      impact: 'HIGH',
      time_utc: '23:50 UTC',
      minutes_from_now: 420,
      forecast: '0.4%',
      previous: '-0.2%',
      actual: null,
      spread_warning: false,
    },
    {
      id: 'cal-id-bi',
      currency: 'IDR',
      title: 'Bank Indonesia (BI) Interest Rate Decision',
      impact: 'HIGH',
      time_utc: '07:30 UTC',
      minutes_from_now: -150,
      forecast: '5.75%',
      previous: '5.75%',
      actual: '5.75%',
      spread_warning: false,
    },
  ];
}

export function evaluateRealMarketContext(
  inst: FxInstrumentMeta,
  asOfTimestampUs: number,
  shockOverrideEnabled = false,
): ContextDashboardPayload {
  const engine = new ContextIntelligenceEngine();
  const fusionCfg = createContextFusionConfig();
  const rawItems = buildDeterministicContextItems(asOfTimestampUs);
  const classified = engine.ingestRawItems(rawItems);
  const targetAsset = mapInstrumentToContextAsset(inst);
  const snap = engine.computeSnapshot(asOfTimestampUs, targetAsset);
  const regime = classifyContextRegime(snap, fusionCfg);
  const calendar = buildEconomicCalendar(asOfTimestampUs);

  const imminent = calendar.find(
    (c) =>
      c.impact === 'HIGH' &&
      c.minutes_from_now >= 0 &&
      c.minutes_from_now <= 20 &&
      (c.currency === inst.base_currency || c.currency === inst.quote_currency || c.currency === 'USD'),
  );

  const warningActive =
    shockOverrideEnabled ||
    regime === 'LEADER_SHOCK_TURBULENCE' ||
    regime === 'VIRAL_PANIC' ||
    Boolean(imminent && imminent.minutes_from_now <= 15);

  const fxSnap = engine.computeSnapshot(asOfTimestampUs, 'FOREX_USD');
  const goldSnap = engine.computeSnapshot(asOfTimestampUs, 'XAUUSD_GOLD');
  const idSnap = engine.computeSnapshot(asOfTimestampUs, 'ID_EQUITIES');
  const cryptoSnap = engine.computeSnapshot(asOfTimestampUs, 'CRYPTO');

  return {
    symbol: inst.symbol,
    asset_class: targetAsset,
    as_of_timestamp_us: asOfTimestampUs,
    shock_guard: {
      regime: warningActive && imminent ? 'HIGH_IMPACT_EVENT_IMMINENT' : regime,
      warning_active: warningActive,
      headline_summary: imminent
        ? `${imminent.title} (${imminent.currency}) in ${imminent.minutes_from_now}m — spread widening risk`
        : `Regime ${regime} · Sentiment ${snap.asset_sentiment_score >= 0 ? '+' : ''}${snap.asset_sentiment_score.toFixed(2)} · Confidence ${(snap.context_confidence * 100).toFixed(0)}%`,
      sentiment_score: roundTo(snap.asset_sentiment_score, 3),
      confidence_score: roundTo(snap.context_confidence, 3),
      upcoming_high_impact_event: imminent?.title ?? null,
      minutes_to_event: imminent?.minutes_from_now ?? null,
    },
    currency_bias: [
      { currency: 'USD', score: roundTo(fxSnap.asset_sentiment_score, 2), regime: classifyContextRegime(fxSnap, fusionCfg) },
      { currency: 'EUR', score: roundTo(-fxSnap.asset_sentiment_score * 0.8 + 0.12, 2), regime: 'NEUTRAL_BALANCED' },
      { currency: 'GBP', score: roundTo(-fxSnap.asset_sentiment_score * 0.65 + 0.18, 2), regime: 'NORMAL_RISK' },
      { currency: 'JPY', score: roundTo(goldSnap.asset_sentiment_score * 0.5, 2), regime: 'SAFE_HAVEN_WATCH' },
      { currency: 'XAU', score: roundTo(goldSnap.asset_sentiment_score, 2), regime: classifyContextRegime(goldSnap, fusionCfg) },
      { currency: 'IDR', score: roundTo(idSnap.asset_sentiment_score, 2), regime: classifyContextRegime(idSnap, fusionCfg) },
      { currency: 'BTC', score: roundTo(cryptoSnap.asset_sentiment_score, 2), regime: classifyContextRegime(cryptoSnap, fusionCfg) },
    ],
    calendar,
    headlines: classified.map((c) => ({
      id: c.context_event_id,
      source: c.source,
      title: c.title,
      category: c.category,
      sentiment: roundTo(c.raw_sentiment, 3),
      reliability: roundTo(c.source_reliability.reliability_score, 2),
      is_policy_leader: c.is_policy_leader_speech,
      available_timestamp_us: c.available_timestamp_us,
    })),
  };
}

export interface CtaTrailingSnapshot {
  readonly strategy_id: 'chandelier_55_atr3_cta';
  readonly display_name: string;
  readonly active_position: 'LONG' | 'SHORT' | 'FLAT';
  readonly latest_action: 'LONG' | 'SHORT' | 'ABSTAIN';
  readonly reason: string;
  readonly risk_weight: number;
  readonly atr14: number | null;
  readonly init_stop_price: number | null;
  readonly active_trailing_stop_price: number | null;
  readonly entry_price: number | null;
  readonly closed_trades: number;
  readonly win_rate_pct: number | null;
  readonly profit_factor: number | null;
  readonly mean_vol_return_pct: number;
  readonly cumulative_vol_return_pct: number;
  readonly max_drawdown_vol_pct: number;
}

function computeCtaRiskWeight(entryPrice: number, initStopPrice: number): number {
  if (!(entryPrice > 0) || !Number.isFinite(initStopPrice)) return 1.0;
  const stopPct = Math.abs(entryPrice - initStopPrice) / entryPrice;
  return stopPct > 0.002 ? Math.min(2.0, 0.02 / stopPct) : 1.0;
}

/**
 * Compute Uncapped Chandelier 55/ATR3 Trailing CTA + Volatility-Parity Sizing
 * strictly causally across the active OHLCV bar series.
 */
function computeUncappedChandelierCtaLive(
  inst: FxInstrumentMeta,
  bars: readonly ReplayOhlcBar[],
  snapshots: readonly Readonly<IndicatorSnapshot>[],
  presetName: MarketPresetName,
): CtaTrailingSnapshot {
  const entryLen = 55;
  const atrStopMult = 2.0;
  const chandelierMult = 3.0;
  const displayName = 'Uncapped Chandelier 55/ATR3 CTA (Vol-Parity)';

  const presetOpt = MARKET_EXECUTION_PRESETS[presetName]?.options ?? MARKET_EXECUTION_PRESETS.FOREX_MAJOR.options;
  const costProfile = {
    fee_bps: presetOpt.taker_fee_bps ?? 1.0,
    fixed_slippage_bps:
      presetOpt.fixed_slippage_bps ?? (presetOpt.spread_bps !== undefined ? presetOpt.spread_bps / 2 : 0.8),
    latency_slippage_bps: 0,
    slippage_model: 'FIXED_BPS' as const,
  };

  if (bars.length < entryLen + 2) {
    return {
      strategy_id: 'chandelier_55_atr3_cta',
      display_name: displayName,
      active_position: 'FLAT',
      latest_action: 'ABSTAIN',
      reason: `Warming up 55-bar Donchian channel (${bars.length}/${entryLen + 2} bars loaded)`,
      risk_weight: 1.0,
      atr14: snapshots[bars.length - 1]?.atr ?? null,
      init_stop_price: null,
      active_trailing_stop_price: null,
      entry_price: null,
      closed_trades: 0,
      win_rate_pct: null,
      profit_factor: null,
      mean_vol_return_pct: 0,
      cumulative_vol_return_pct: 0,
      max_drawdown_vol_pct: 0,
    };
  }

  let pos: {
    dir: 'LONG' | 'SHORT';
    entryP: number;
    initStopP: number;
    stopP: number;
    peak: number;
    riskWeight: number;
  } | null = null;

  const volReturns: number[] = [];
  let wins = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let eq = 1.0;
  let peakEq = 1.0;
  let maxDd = 0;

  const lastIdx = bars.length - 1;
  for (let i = entryLen; i < bars.length; i++) {
    const b = bars[i];
    const atrVal = snapshots[i]?.atr ?? null;

    if (pos) {
      let exitNow = false;
      let exitP = b.close;

      if (pos.dir === 'LONG') {
        if (b.open <= pos.stopP) {
          exitNow = true;
          exitP = b.open;
        } else if (b.low <= pos.stopP) {
          exitNow = true;
          exitP = pos.stopP;
        } else {
          if (b.high > pos.peak) pos.peak = b.high;
          if (atrVal !== null && atrVal > 0) {
            pos.stopP = Math.max(pos.stopP, pos.peak - chandelierMult * atrVal);
          }
        }
      } else {
        if (b.open >= pos.stopP) {
          exitNow = true;
          exitP = b.open;
        } else if (b.high >= pos.stopP) {
          exitNow = true;
          exitP = pos.stopP;
        } else {
          if (b.low < pos.peak) pos.peak = b.low;
          if (atrVal !== null && atrVal > 0) {
            pos.stopP = Math.min(pos.stopP, pos.peak + chandelierMult * atrVal);
          }
        }
      }

      if (exitNow && exitP > 0 && pos.entryP > 0) {
        const net = computeExecutableNetReturn(pos.dir, pos.entryP, exitP, costProfile).net_return_exact;
        const volRet = net * pos.riskWeight;
        volReturns.push(volRet);
        if (volRet > 0) {
          wins++;
          grossWin += volRet;
        } else if (volRet < 0) {
          grossLoss += Math.abs(volRet);
        }
        eq *= 1 + volRet;
        if (eq > peakEq) peakEq = eq;
        const dd = peakEq > 0 ? (peakEq - eq) / peakEq : 0;
        if (dd > maxDd) maxDd = dd;
        pos = null;
      }
      continue;
    }

    if (i >= lastIdx) continue;
    if (atrVal === null || !(atrVal > 0)) continue;

    let hiN = -Infinity;
    let loN = Infinity;
    for (let k = i - entryLen; k < i; k++) {
      if (bars[k].high > hiN) hiN = bars[k].high;
      if (bars[k].low < loN) loN = bars[k].low;
    }
    const nextOpen = bars[i + 1].open;
    if (!(nextOpen > 0)) continue;

    if (b.close > hiN) {
      const initStopP = nextOpen - atrStopMult * atrVal;
      pos = {
        dir: 'LONG',
        entryP: nextOpen,
        initStopP,
        stopP: initStopP,
        peak: nextOpen,
        riskWeight: computeCtaRiskWeight(nextOpen, initStopP),
      };
    } else if (b.close < loN) {
      const initStopP = nextOpen + atrStopMult * atrVal;
      pos = {
        dir: 'SHORT',
        entryP: nextOpen,
        initStopP,
        stopP: initStopP,
        peak: nextOpen,
        riskWeight: computeCtaRiskWeight(nextOpen, initStopP),
      };
    }
  }

  const lastBar = bars[lastIdx];
  const lastAtr = snapshots[lastIdx]?.atr ?? null;
  let lastHi = -Infinity;
  let lastLo = Infinity;
  for (let k = lastIdx - entryLen; k < lastIdx; k++) {
    if (bars[k].high > lastHi) lastHi = bars[k].high;
    if (bars[k].low < lastLo) lastLo = bars[k].low;
  }

  let latestAction: 'LONG' | 'SHORT' | 'ABSTAIN' = 'ABSTAIN';
  let suggestedWeight = 1.0;
  let initStopDisplay: number | null = null;
  let activeStopDisplay: number | null = null;
  let entryDisplay: number | null = null;
  let reason = 'Inside 55-bar Donchian channel — awaiting breakout close';

  if (pos) {
    latestAction = pos.dir;
    suggestedWeight = pos.riskWeight;
    initStopDisplay = roundTo(pos.initStopP, inst.price_precision);
    activeStopDisplay = roundTo(pos.stopP, inst.price_precision);
    entryDisplay = roundTo(pos.entryP, inst.price_precision);
    reason = `Active ${pos.dir} trend hold · Chandelier 3.0x ATR trail @ ${activeStopDisplay}`;
  } else if (lastAtr !== null && lastAtr > 0) {
    if (lastBar.close > lastHi) {
      latestAction = 'LONG';
      initStopDisplay = roundTo(lastBar.close - atrStopMult * lastAtr, inst.price_precision);
      suggestedWeight = computeCtaRiskWeight(lastBar.close, lastBar.close - atrStopMult * lastAtr);
      reason = `55-bar upside breakout (${lastBar.close} > ${roundTo(lastHi, inst.price_precision)}) · next-open fill candidate`;
    } else if (lastBar.close < lastLo) {
      latestAction = 'SHORT';
      initStopDisplay = roundTo(lastBar.close + atrStopMult * lastAtr, inst.price_precision);
      suggestedWeight = computeCtaRiskWeight(lastBar.close, lastBar.close + atrStopMult * lastAtr);
      reason = `55-bar downside breakout (${lastBar.close} < ${roundTo(lastLo, inst.price_precision)}) · next-open fill candidate`;
    } else {
      suggestedWeight = computeCtaRiskWeight(lastBar.close, lastBar.close - atrStopMult * lastAtr);
      reason = `Range-bound (${roundTo(lastLo, inst.price_precision)} – ${roundTo(lastHi, inst.price_precision)}) · stand-by Vol-Parity ${roundTo(suggestedWeight, 2)}x`;
    }
  }

  const closedTrades = volReturns.length;
  const meanVolPct = closedTrades > 0 ? (volReturns.reduce((a, r) => a + r, 0) / closedTrades) * 100 : 0;

  return {
    strategy_id: 'chandelier_55_atr3_cta',
    display_name: displayName,
    active_position: pos ? pos.dir : 'FLAT',
    latest_action: latestAction,
    reason,
    risk_weight: roundTo(suggestedWeight, 2),
    atr14: lastAtr !== null ? roundTo(lastAtr, inst.price_precision) : null,
    init_stop_price: initStopDisplay,
    active_trailing_stop_price: activeStopDisplay,
    entry_price: entryDisplay,
    closed_trades: closedTrades,
    win_rate_pct: closedTrades > 0 ? roundTo((wins / closedTrades) * 100, 1) : null,
    profit_factor: grossLoss > 0 ? roundTo(grossWin / grossLoss, 2) : null,
    mean_vol_return_pct: roundTo(meanVolPct, 3),
    cumulative_vol_return_pct: roundTo((eq - 1) * 100, 2),
    max_drawdown_vol_pct: roundTo(maxDd * 100, 2),
  };
}

/**
 * Run the real Phase 6.5 StrategyComparisonArena (9 built-in strategies + Confluence Matrix +
 * Deflated Sharpe Ratio & BH-FDR) on the active symbol's OHLCV bars, plus live Uncapped
 * Chandelier 55/ATR3 CTA + Vol-Parity monitoring.
 */
export function runRealStrategyLabArena(
  inst: FxInstrumentMeta,
  bars: readonly ReplayOhlcBar[],
  horizon: 5 | 15 | 60 = 15,
): {
  readonly symbol: string;
  readonly timeframe: string;
  readonly candle_count: number;
  readonly preset_name: MarketPresetName;
  readonly report_hash: string;
  readonly total_trials_evaluated: number;
  readonly strategies_surviving_multiple_testing: number;
  readonly leaderboard: Array<{
    readonly rank: number;
    readonly strategy_id: string;
    readonly display_name: string;
    readonly long_signals: number;
    readonly short_signals: number;
    readonly closed_trades: number;
    readonly win_rate_pct: number | null;
    readonly net_pnl_usdt: number;
    readonly cumulative_return_pct: number;
    readonly max_drawdown_pct: number;
    readonly sharpe_ratio: number | null;
    readonly profit_factor: number | null;
    readonly deflated_sharpe_ratio: number | null;
    readonly bh_q_value: number | null;
    readonly passes_multiple_testing: boolean;
  }>;
  readonly top_confluence: Array<{
    readonly pair: string;
    readonly agreed_bars: number;
    readonly agreement_rate_pct: number | null;
    readonly agreed_closed_trades: number;
    readonly agreed_win_rate_pct: number | null;
    readonly agreed_avg_net_return_bps: number | null;
  }>;
  readonly latest_signals: Array<{
    readonly strategy_id: string;
    readonly display_name: string;
    readonly action: 'LONG' | 'SHORT' | 'ABSTAIN';
    readonly confidence: number;
    readonly reason: string;
  }>;
  readonly cta_trailing: CtaTrailingSnapshot;
} {
  const canonical = toCanonicalCandles(inst, bars);
  const presetName = (inst.friction_preset_key as MarketPresetName) || 'FOREX_MAJOR';
  const execCfg = createMarketExecutionConfig(presetName);
  const strategies = createDefaultInstitutionalStrategySuite();

  const arena = new StrategyComparisonArena();
  const report = arena.compare({
    dataset_identity: `qf-p10-${inst.symbol}-${bars[0]?.timeframe ?? '1h'}`,
    candles: canonical,
    strategies,
    horizon,
    execution_config: execCfg,
  });

  // Also compute live latest-bar causal decisions across all 9 strategies for the Signals dock!
  const indEngine = new TechnicalIndicatorEngine();
  const snapshots = indEngine.computeBatch(canonical);
  const lastIdx = canonical.length - 1;
  const latestSignals: Array<{
    readonly strategy_id: string;
    readonly display_name: string;
    readonly action: 'LONG' | 'SHORT' | 'ABSTAIN';
    readonly confidence: number;
    readonly reason: string;
  }> =
    lastIdx >= 1
      ? strategies.map((s) => {
          const decision = s.evaluate({
            candle: canonical[lastIdx],
            candle_index: lastIdx,
            indicators: snapshots[lastIdx],
            prev_indicators: snapshots[lastIdx - 1],
            prev_candle: canonical[lastIdx - 1],
          });
          const mappedAction: 'LONG' | 'SHORT' | 'ABSTAIN' =
            decision.action === 'LONG_HYPOTHESIS'
              ? 'LONG'
              : decision.action === 'SHORT_HYPOTHESIS'
                ? 'SHORT'
                : 'ABSTAIN';
          return {
            strategy_id: s.metadata.strategy_id,
            display_name: s.metadata.display_name,
            action: mappedAction,
            confidence: roundTo(decision.confidence, 2),
            reason: decision.reason,
          };
        })
      : [];

  return {
    symbol: inst.symbol,
    timeframe: bars[0]?.timeframe ?? '1h',
    candle_count: canonical.length,
    preset_name: presetName,
    report_hash: report.comparison_report_hash,
    total_trials_evaluated: report.multiple_testing_summary.total_trials_evaluated,
    strategies_surviving_multiple_testing:
      report.multiple_testing_summary.strategies_surviving_multiple_testing,
    leaderboard: report.leaderboard.map((row) => ({
      rank: row.rank,
      strategy_id: row.strategy_id,
      display_name: row.display_name,
      long_signals: row.long_signals,
      short_signals: row.short_signals,
      closed_trades: row.simulation_result.closed_positions,
      win_rate_pct:
        row.simulation_result.trade_metrics.win_rate !== null
          ? roundTo(row.simulation_result.trade_metrics.win_rate * 100, 1)
          : null,
      net_pnl_usdt: roundTo(row.simulation_result.trade_metrics.net_pnl_usdt, 2),
      cumulative_return_pct: roundTo(
        (row.simulation_result.time_series_metrics.cumulative_return ?? 0) * 100,
        2,
      ),
      max_drawdown_pct: roundTo(
        (row.simulation_result.time_series_metrics.max_drawdown ?? 0) * 100,
        2,
      ),
      sharpe_ratio:
        row.simulation_result.time_series_metrics.annualized_sharpe !== null
          ? roundTo(row.simulation_result.time_series_metrics.annualized_sharpe, 2)
          : null,
      profit_factor:
        row.simulation_result.trade_metrics.profit_factor !== null
          ? roundTo(row.simulation_result.trade_metrics.profit_factor, 2)
          : null,
      deflated_sharpe_ratio:
        row.multiple_testing.deflated_sharpe_ratio !== null
          ? roundTo(row.multiple_testing.deflated_sharpe_ratio, 3)
          : null,
      bh_q_value:
        row.multiple_testing.bh_fdr_q_value !== null
          ? roundTo(row.multiple_testing.bh_fdr_q_value, 3)
          : null,
      passes_multiple_testing: row.multiple_testing.survives_multiple_testing,
    })),
    top_confluence: [...report.confluence_matrix]
      .sort((a, b) => b.agreed_closed_trades - a.agreed_closed_trades)
      .slice(0, 12)
      .map((c) => ({
        pair: `${c.strategy_a_id} × ${c.strategy_b_id}`,
        agreed_bars: c.both_long_bars + c.both_short_bars,
        agreement_rate_pct:
          c.agreement_rate !== null ? roundTo(c.agreement_rate * 100, 1) : null,
        agreed_closed_trades: c.agreed_closed_trades,
        agreed_win_rate_pct:
          c.agreed_win_rate !== null ? roundTo(c.agreed_win_rate * 100, 1) : null,
        agreed_avg_net_return_bps:
          c.agreed_avg_net_return_bps !== null
            ? roundTo(c.agreed_avg_net_return_bps, 2)
            : null,
      })),
    latest_signals: latestSignals,
    cta_trailing: computeUncappedChandelierCtaLive(inst, bars, snapshots, presetName),
  };
}
