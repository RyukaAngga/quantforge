#!/usr/bin/env node
/**
 * QuantForge Phase 7.5 — 3 Real-Data Empirical Verifications (ENGINEERING_VERIFICATION)
 *
 * Strictly protects PREREG-001 sealed hold-out (`holdout_lock.json` enforced, NEVER touched):
 *  1. DEV Real BTC/USDT Empirical Benchmark (last 129,600 closed 1m bars = 90 consecutive real days):
 *     Runs 8 institutional strategies + 28 confluence pairs (honest N_trials = 36 DSR + BH-FDR)
 *     under both CRYPTO_SPOT and CRYPTO_SPOT_STRESS.
 *  2. Live Public Binance Read-Only Operational Stress Check (BTCUSDT & PAXGUSDT Gold-proxy):
 *     Calibrates GET /api/v3/time clock offset, fetches 1,000 latest public 1m klines, samples
 *     real-time WS bookTicker spread (bps), and executes StrategyComparisonArena using actual
 *     measured live spread + HALF_SPREAD_PLUS_VOLATILITY.
 *  3. Real Public RSS News Audit for Phase 7 Lexicon (Federal Reserve, ECB, CoinDesk):
 *     Fetches live public zero-API-key RSS feeds, classifies every real headline, and reports
 *     transparent rule-hit rates, neutral rate, category distribution, and 5-asset snapshot scores.
 *
 * All outputs are strictly PRICE-REDACTED and written outside repo to:
 *   C:\ryuka\qf-data\reports\phase7-5-realdata\phase7_5_realdata_audit_report.json
 */

import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ExchangeKlineCsvAdapter } from '../../services/market-data/dist/index.js';
import {
  StrategyComparisonArena,
  createDefaultInstitutionalStrategySuite,
  createMarketExecutionConfig,
} from '../../services/strategy-lab/dist/index.js';
import {
  ALL_CONTEXT_ASSET_CLASSES,
  ContextIntelligenceEngine,
  parseRssAtomXml,
} from '../../services/context-intelligence/dist/index.js';
import { BinancePublicAdapter } from '../../services/live-market-adapter/dist/index.js';

const DEV_CSV_DIR = 'C:\\ryuka\\binance\\dev-csv';
const HOLDOUT_LOCK_PATH = resolve(process.cwd(), 'research/preregistration/holdout_lock.json');
const REPORT_OUT = 'C:\\ryuka\\qf-data\\reports\\phase7-5-realdata\\phase7_5_realdata_audit_report.json';
const RUN_LOG_PATH = 'C:\\ryuka\\qf-data\\reports\\run_log.jsonl';

const PUBLIC_RSS_FEEDS = [
  { source: 'federal_reserve', url: 'https://www.federalreserve.gov/feeds/press_all.xml' },
  { source: 'ecb', url: 'https://www.ecb.europa.eu/rss/press.html' },
  { source: 'coindesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/' },
];

function getGitHead() {
  const res = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' });
  return res.status === 0 ? res.stdout.trim() : 'unknown';
}

function summarizeLeaderboard(report) {
  return report.leaderboard.map((row) => ({
    rank: row.rank,
    strategy_id: row.strategy_id,
    display_name: row.display_name,
    closed_positions: row.simulation_result.closed_positions,
    win_rate: row.simulation_result.trade_metrics.win_rate,
    avg_net_return_bps: row.simulation_result.trade_metrics.avg_net_return_bps,
    net_pnl_usdt: row.simulation_result.trade_metrics.net_pnl_usdt,
    total_fees_usdt: row.simulation_result.trade_metrics.total_fees_usdt,
    max_drawdown: row.simulation_result.time_series_metrics.max_drawdown,
    annualized_sharpe: row.simulation_result.time_series_metrics.annualized_sharpe,
    dsr: row.multiple_testing.deflated_sharpe_ratio,
    raw_p: row.multiple_testing.raw_p_value,
    bonferroni_p: row.multiple_testing.bonferroni_p_value,
    bh_fdr_q: row.multiple_testing.bh_fdr_q_value,
    survives_multiple_testing: row.multiple_testing.survives_multiple_testing,
  }));
}

async function runTest1DevRealData() {
  console.log('\n[Test 1/3] Loading real DEV BTC/USDT CSV directory (holdout_lock enforced)...');
  const adapter = new ExchangeKlineCsvAdapter({
    instrument: 'BTC-USDT',
    interval: '1m',
    holdoutLockPath: HOLDOUT_LOCK_PATH,
  });
  const intake = await adapter.loadDirectory(DEV_CSV_DIR);
  // Take final 129,600 closed bars (= exact 90 consecutive real days of 1m BTC/USDT)
  const sliceLen = Math.min(129_600, intake.candles.length);
  const candles = intake.candles.slice(intake.candles.length - sliceLen);
  console.log(
    `[Test 1/3] Loaded ${intake.candles.length} total DEV bars (holdoutStatus=${intake.holdoutStatus}); evaluating recent ${candles.length} bars (90 real days)...`,
  );

  const arena = new StrategyComparisonArena();
  const strategies = createDefaultInstitutionalStrategySuite({ random_seed: 42 });

  const spotReport = arena.compare({
    dataset_identity: `${intake.manifest.dataset_identity_raw}:tail_${candles.length}`,
    candles,
    strategies,
    horizon: 15,
    execution_config: createMarketExecutionConfig('CRYPTO_SPOT'),
    min_cooldown_bars: 15,
  });

  const stressReport = arena.compare({
    dataset_identity: `${intake.manifest.dataset_identity_raw}:tail_${candles.length}`,
    candles,
    strategies,
    horizon: 15,
    execution_config: createMarketExecutionConfig('CRYPTO_SPOT_STRESS'),
    min_cooldown_bars: 15,
  });

  const topConfluence = [...spotReport.confluence_matrix]
    .filter((p) => p.agreed_closed_trades >= 10)
    .sort((a, b) => (b.agreed_avg_net_return_bps ?? -1e9) - (a.agreed_avg_net_return_bps ?? -1e9))
    .slice(0, 5)
    .map((p) => ({
      pair: `${p.strategy_a_id} <-> ${p.strategy_b_id}`,
      agreed_trades: p.agreed_closed_trades,
      agreed_win_rate: p.agreed_win_rate,
      agreed_avg_net_return_bps: p.agreed_avg_net_return_bps,
      dsr: p.agreed_multiple_testing.deflated_sharpe_ratio,
      bh_fdr_q: p.agreed_multiple_testing.bh_fdr_q_value,
      survives_multiple_testing: p.agreed_multiple_testing.survives_multiple_testing,
    }));

  console.log(
    `[Test 1/3 DONE] N_trials=${spotReport.multiple_testing_summary.total_trials_evaluated} | ` +
      `Spot survivors=${spotReport.multiple_testing_summary.strategies_surviving_multiple_testing} strat, ` +
      `${spotReport.multiple_testing_summary.confluence_pairs_surviving_multiple_testing} pairs | ` +
      `Stress survivors=${stressReport.multiple_testing_summary.strategies_surviving_multiple_testing} strat`,
  );

  return {
    status: 'COMPLETED',
    holdout_status: intake.holdoutStatus,
    dataset_identity_raw: intake.manifest.dataset_identity_raw,
    total_dev_bars_available: intake.candles.length,
    evaluated_bars: candles.length,
    horizon_bars: 15,
    cooldown_bars: 15,
    crypto_spot: {
      comparison_report_hash: spotReport.comparison_report_hash,
      multiple_testing_summary: spotReport.multiple_testing_summary,
      leaderboard: summarizeLeaderboard(spotReport),
      top_confluence_pairs_min10: topConfluence,
    },
    crypto_spot_stress: {
      comparison_report_hash: stressReport.comparison_report_hash,
      multiple_testing_summary: stressReport.multiple_testing_summary,
      leaderboard: summarizeLeaderboard(stressReport),
    },
  };
}

async function runTest2LiveBinancePublic() {
  console.log('\n[Test 2/3] Running Live Public Binance Read-Only Operational Stress Check (BTCUSDT & PAXGUSDT)...');
  const adapter = new BinancePublicAdapter();
  const arena = new StrategyComparisonArena();
  const symbols = ['BTCUSDT', 'PAXGUSDT'];
  const results = {};

  for (const symbol of symbols) {
    try {
      const rules = await adapter.fetchExchangeSymbolRules(symbol);
      const fetched = await adapter.fetchHistoricalKlines({
        symbol,
        interval: '1m',
        limit: 1000,
      });
      const spreadSummary = await adapter.sampleRealtimeBookTicker({
        symbol,
        duration_ms: 5000,
        max_samples: 60,
      });

      const measuredSpreadBps = Math.max(
        0.5,
        spreadSummary.median_spread_bps ?? (symbol === 'PAXGUSDT' ? 3.0 : 1.0),
      );
      const isGoldProxy = symbol === 'PAXGUSDT';
      const basePreset = isGoldProxy ? 'XAUUSD_GOLD_STRESS' : 'CRYPTO_SPOT_STRESS';
      const execCfg = createMarketExecutionConfig(basePreset, {
        spread_bps: Number(measuredSpreadBps.toFixed(4)),
      });

      const report = arena.compare({
        dataset_identity: fetched.metadata.dataset_identity_sha256,
        candles: fetched.candles,
        strategies: createDefaultInstitutionalStrategySuite({
          random_seed: 42,
          xauusd_session_filter: false,
        }),
        horizon: 15,
        execution_config: execCfg,
        min_cooldown_bars: 10,
      });

      results[symbol] = {
        status: 'COMPLETED',
        validation_purpose: fetched.metadata.validation_purpose,
        clock_calibration: fetched.metadata.clock_calibration,
        symbol_rules: rules,
        closed_candle_count: fetched.metadata.closed_candle_count,
        dropped_unclosed_candles: fetched.metadata.dropped_unclosed_candles,
        dataset_identity_sha256: fetched.metadata.dataset_identity_sha256,
        live_book_ticker_spread: spreadSummary,
        applied_spread_bps: Number(measuredSpreadBps.toFixed(4)),
        multiple_testing_summary: report.multiple_testing_summary,
        leaderboard: summarizeLeaderboard(report),
      };
      console.log(
        `[Test 2/3 OK] ${symbol}: ${fetched.candles.length} closed bars (dropped ${fetched.metadata.dropped_unclosed_candles}), ` +
          `clockOffset=${fetched.metadata.clock_calibration.clock_offset_ms}ms, ` +
          `liveSpreadSamples=${spreadSummary.sample_count} (median=${spreadSummary.median_spread_bps?.toFixed(3) ?? 'n/a'} bps)`,
      );
    } catch (err) {
      results[symbol] = {
        status: 'NETWORK_ERROR',
        error: err instanceof Error ? err.message : String(err),
      };
      console.warn(`[Test 2/3 WARN] ${symbol}: ${results[symbol].error}`);
    }
  }

  return results;
}

async function runTest3RealPublicRssAudit() {
  console.log('\n[Test 3/3] Fetching live public zero-API-key RSS feeds for Phase 7 Lexicon Audit...');
  const fetchedAtUs = Date.now() * 1_000;
  const feedStatuses = [];
  const allRawItems = [];

  for (const feed of PUBLIC_RSS_FEEDS) {
    try {
      const res = await fetch(feed.url, {
        headers: { 'User-Agent': 'QuantForge-Phase75-Audit/0.1' },
      });
      if (!res.ok) {
        feedStatuses.push({ source: feed.source, status: `HTTP_${res.status}`, items: 0 });
        continue;
      }
      const xml = await res.text();
      const parsed = parseRssAtomXml(xml, {
        default_source: feed.source,
        default_availability_lag_us: 60_000_000,
      });
      const normalized = parsed.map((item) => ({
        ...item,
        available_timestamp_us: Math.max(item.available_timestamp_us, fetchedAtUs),
      }));
      allRawItems.push(...normalized);
      feedStatuses.push({ source: feed.source, status: 'OK', items: normalized.length });
      console.log(`[Test 3/3 OK] ${feed.source}: ${normalized.length} real headlines parsed`);
    } catch (err) {
      feedStatuses.push({
        source: feed.source,
        status: 'ERROR',
        error: err instanceof Error ? err.message : String(err),
        items: 0,
      });
      console.warn(`[Test 3/3 WARN] ${feed.source}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const engine = new ContextIntelligenceEngine({
    active_window_us: 7 * 24 * 3_600_000_000, // 7-day window to cover recent official press releases
  });
  const classified = engine.ingestRawItems(allRawItems);

  const categoryCounts = {};
  const ruleHitCounts = {};
  let nonNeutralCount = 0;
  let leaderSpeechCount = 0;
  const sampleMatchedHeadlines = [];

  for (const ev of classified) {
    categoryCounts[ev.category] = (categoryCounts[ev.category] ?? 0) + 1;
    if (ev.is_policy_leader_speech) leaderSpeechCount++;
    if (ev.matched_rules.length > 0) {
      nonNeutralCount++;
      for (const r of ev.matched_rules) {
        ruleHitCounts[r] = (ruleHitCounts[r] ?? 0) + 1;
      }
      if (sampleMatchedHeadlines.length < 12) {
        sampleMatchedHeadlines.push({
          source: ev.source,
          title: ev.title.slice(0, 120),
          category: ev.category,
          raw_sentiment: ev.raw_sentiment,
          matched_rules: ev.matched_rules,
          detected_leaders: ev.detected_leaders,
        });
      }
    }
  }

  const asOfUs = Math.max(
    fetchedAtUs,
    ...classified.map((e) => e.available_timestamp_us),
  );
  const snapshotsByAsset = {};
  for (const asset of ALL_CONTEXT_ASSET_CLASSES) {
    const s = engine.computeSnapshot(asOfUs, asset);
    snapshotsByAsset[asset] = {
      total_events: s.total_events_in_window,
      unique_narratives: s.unique_narratives_in_window,
      echo_count: s.total_echo_count,
      asset_sentiment_score: s.asset_sentiment_score,
      fear_greed_index: s.fear_greed_index,
      geopolitical_risk_index: s.geopolitical_risk_index,
      leader_shock_intensity: s.leader_shock_intensity,
      context_confidence: s.context_confidence,
      dominant_category: s.dominant_category,
    };
  }

  console.log(
    `[Test 3/3 DONE] Total headlines=${classified.length}, ruleMatched=${nonNeutralCount} ` +
      `(${classified.length > 0 ? ((nonNeutralCount / classified.length) * 100).toFixed(1) : '0.0'}%), ` +
      `leaderSpeeches=${leaderSpeechCount}`,
  );

  return {
    status: 'COMPLETED',
    feeds: feedStatuses,
    total_headlines: classified.length,
    rule_matched_count: nonNeutralCount,
    neutral_unmatched_count: classified.length - nonNeutralCount,
    leader_speech_count: leaderSpeechCount,
    detected_revisions: engine.detectedRevisions.length,
    category_counts: categoryCounts,
    rule_hit_counts: ruleHitCounts,
    sample_matched_headlines: sampleMatchedHeadlines,
    five_asset_snapshots: snapshotsByAsset,
  };
}

async function main() {
  const gitCommit = getGitHead();
  const startedAtUtc = new Date().toISOString();

  const test1 = await runTest1DevRealData();
  const test2 = await runTest2LiveBinancePublic();
  const test3 = await runTest3RealPublicRssAudit();

  const report = {
    run_type: 'ENGINEERING_VERIFICATION',
    verification_scope: 'PHASE_7_5_REAL_DATA_AUDIT',
    started_at_utc: startedAtUtc,
    completed_at_utc: new Date().toISOString(),
    git_commit: gitCommit,
    price_redacted: true,
    holdout_status: test1.holdout_status,
    test1_dev_btc_90d_arena_dsr: test1,
    test2_live_binance_public_stress_check: test2,
    test3_real_public_rss_lexicon_audit: test3,
  };

  mkdirSync(dirname(REPORT_OUT), { recursive: true });
  writeFileSync(REPORT_OUT, JSON.stringify(report, null, 2), 'utf8');

  mkdirSync(dirname(RUN_LOG_PATH), { recursive: true });
  appendFileSync(
    RUN_LOG_PATH,
    `${JSON.stringify({
      timestamp_utc: report.completed_at_utc,
      run_type: 'ENGINEERING_VERIFICATION',
      verification_scope: 'PHASE_7_5_REAL_DATA_AUDIT',
      git_commit: gitCommit,
      holdout_status: test1.holdout_status,
      dev_bars_evaluated: test1.evaluated_bars,
      dev_spot_n_trials: test1.crypto_spot.multiple_testing_summary.total_trials_evaluated,
      dev_spot_survivors: test1.crypto_spot.multiple_testing_summary.strategies_surviving_multiple_testing,
      live_btc_status: test2.BTCUSDT?.status ?? 'SKIPPED',
      live_paxg_status: test2.PAXGUSDT?.status ?? 'SKIPPED',
      rss_headlines_audited: test3.total_headlines,
      report_path: REPORT_OUT,
    })}\n`,
    'utf8',
  );

  console.log(`\nSaved price-redacted empirical audit report to: ${REPORT_OUT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
