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
  TechnicalIndicatorEngine,
  StrategyComparisonArena,
  createDefaultInstitutionalStrategySuite,
  createMarketExecutionConfig,
  type IndicatorConfigOptions,
  type IndicatorSnapshot,
  type MarketPresetName,
} from '../../../../services/strategy-lab/dist/index.js';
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

/**
 * Run the real Phase 6.5 StrategyComparisonArena (9 built-in strategies + Confluence Matrix +
 * Deflated Sharpe Ratio & BH-FDR) on the active symbol's OHLCV bars.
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
  };
}
