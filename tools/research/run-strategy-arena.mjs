#!/usr/bin/env node
/**
 * QuantForge Phase 6.5 — Offline Multi-Asset Strategy Comparison Arena CLI
 *
 * Evaluates the 8-strategy institutional benchmark suite (7 legendary/institutional strategies
 * + deterministic SHA-256 random control) through the verified Phase 6.1 PaperExecutionEngine.
 *
 * Supports:
 *  - Multi-asset paper presets: CRYPTO_SPOT, XAUUSD_GOLD, FOREX_MAJOR, US_EQUITIES, ZERO_FRICTION
 *  - Local CSV directory intake (via ExchangeKlineCsvAdapter) OR built-in deterministic demo (--demo)
 *  - Hard guard refusing any path containing "holdout" (protects sealed PREREG-001 hold-out)
 *  - 100% offline, zero external API calls, price-redacted output by default
 *
 * Usage:
 *   node tools/research/run-strategy-arena.mjs --demo --preset XAUUSD_GOLD --horizon 15
 *   node tools/research/run-strategy-arena.mjs --dir <local-csv-dir> --preset CRYPTO_SPOT --horizon 15 --max-bars 10000
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { ExchangeKlineCsvAdapter } from '../../services/market-data/dist/index.js';
import {
  StrategyComparisonArena,
  createDefaultInstitutionalStrategySuite,
  createMarketExecutionConfig,
} from '../../services/strategy-lab/dist/index.js';

const MINUTE_US = 60_000_000;
const BASE_TS_US = 1_704_067_200_000_000;

function parseArgs(argv) {
  const opts = {
    demo: false,
    dir: null,
    preset: 'XAUUSD_GOLD',
    horizon: 15,
    maxBars: 2000,
    cooldown: 0,
    out: null,
    sweep: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--demo') opts.demo = true;
    else if (a === '--sweep') opts.sweep = true;
    else if (a === '--dir') opts.dir = argv[++i];
    else if (a === '--preset') opts.preset = argv[++i];
    else if (a === '--horizon') opts.horizon = Number(argv[++i]);
    else if (a === '--max-bars') opts.maxBars = Number(argv[++i]);
    else if (a === '--cooldown') opts.cooldown = Number(argv[++i]);
    else if (a === '--out') opts.out = argv[++i];
    else {
      console.error(`Unknown argument: ${a}`);
      process.exit(2);
    }
  }
  return opts;
}

function generateDemoCandles(count, preset) {
  const instrumentMap = {
    CRYPTO_SPOT: 'BTC-USDT',
    XAUUSD_GOLD: 'XAUUSD',
    FOREX_MAJOR: 'EURUSD',
    US_EQUITIES: 'SPY',
    ZERO_FRICTION: 'BTC-USDT',
  };
  const startPriceMap = {
    CRYPTO_SPOT: 42000,
    XAUUSD_GOLD: 2050,
    FOREX_MAJOR: 1.09,
    US_EQUITIES: 475,
    ZERO_FRICTION: 42000,
  };
  const instrument = instrumentMap[preset] ?? 'XAUUSD';
  let price = startPriceMap[preset] ?? 2050;
  const volScale = price * 0.0012;
  const candles = [];

  for (let i = 0; i < count; i++) {
    const cycle = Math.floor(i / 180) % 4;
    const drift =
      cycle === 0 ? 0.14 : cycle === 1 ? 0.0 : cycle === 2 ? -0.15 : 0.06;
    const squeezePhase = i % 180 >= 60 && i % 180 <= 90;
    const amp = squeezePhase ? 0.25 : 1.0;
    const wave =
      (Math.sin(i * 0.11) * 0.8 + Math.cos(i * 0.037) * 0.6) * volScale * amp;
    const open = price;
    const close = Math.max(price * 0.5, open + drift * volScale + wave * 0.5);
    const wick = volScale * (squeezePhase ? 0.45 : 0.9 + (i % 4) * 0.25);
    const high = Math.max(open, close) + wick;
    const low = Math.max(price * 0.25, Math.min(open, close) - wick);
    const volume = 100 + ((i * 53) % 300) + Math.abs(close - open) / volScale * 80;
    const endTime = BASE_TS_US + (i + 1) * MINUTE_US;
    candles.push({
      event_id: `demo-${i}`,
      event_type: 'CANDLE',
      provider: 'demo-local',
      instrument,
      interval: '1m',
      start_time: endTime - MINUTE_US,
      end_time: endTime,
      open: open.toFixed(6),
      high: high.toFixed(6),
      low: low.toFixed(6),
      close: close.toFixed(6),
      volume: volume.toFixed(4),
      quote_volume: (close * volume).toFixed(4),
      trade_count: 25,
      is_closed: true,
      timestamps: { event_time: endTime, ingest_time: endTime, receive_time: endTime },
    });
    price = close;
  }
  return candles;
}

function fmtPct(v) {
  return v === null ? 'n/a' : `${(v * 100).toFixed(2)}%`;
}

function fmtNum(v, d = 2) {
  return v === null ? 'n/a' : v.toFixed(d);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.demo && !opts.dir) {
    console.error('ERROR: specify either --demo or --dir <local-csv-directory>');
    process.exit(2);
  }

  let candles;
  let datasetIdentity;

  if (opts.dir) {
    const resolvedDir = resolve(opts.dir);
    if (/holdout/i.test(resolvedDir)) {
      console.error('BLOCKED: holdout directories are sealed and strictly forbidden.');
      process.exit(3);
    }
    const adapter = new ExchangeKlineCsvAdapter();
    const intake = await adapter.loadDirectory(resolvedDir);
    candles =
      Number.isFinite(opts.maxBars) && opts.maxBars > 0 && intake.candles.length > opts.maxBars
        ? intake.candles.slice(0, opts.maxBars)
        : intake.candles;
    datasetIdentity = `${intake.manifest.dataset_identity_raw}:n=${candles.length}`;
  } else {
    candles = generateDemoCandles(opts.maxBars, opts.preset);
    datasetIdentity = `demo-${opts.preset}-n${candles.length}`;
  }

  const execConfig = createMarketExecutionConfig(opts.preset);
  const strategies = createDefaultInstitutionalStrategySuite({
    random_seed: 42,
    xauusd_session_filter: opts.preset === 'XAUUSD_GOLD' || opts.preset === 'FOREX_MAJOR',
  });

  const arena = new StrategyComparisonArena();
  const report = arena.compare({
    dataset_identity: datasetIdentity,
    candles,
    strategies,
    horizon: opts.horizon,
    execution_config: execConfig,
    min_cooldown_bars: opts.cooldown,
  });

  console.log(`\n# QuantForge Strategy Arena — ${opts.preset} (H=${opts.horizon}, bars=${report.candle_count})`);
  console.log(`Instrument: ${report.instrument} (${report.interval}) | Report Hash: ${report.comparison_report_hash.slice(0, 16)}...\n`);
  console.log('| Rank | Strategy | Closed | Win Rate | Avg Ret (bps) | Net PnL (USDT) | Fees (USDT) | MDD | Sharpe |');
  console.log('| :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |');
  for (const row of report.leaderboard) {
    const tm = row.simulation_result.trade_metrics;
    const ts = row.simulation_result.time_series_metrics;
    console.log(
      `| #${row.rank} | ${row.display_name} | ${row.simulation_result.closed_positions} | ${fmtPct(tm.win_rate)} | ${fmtNum(tm.avg_net_return_bps)} | ${fmtNum(tm.net_pnl_usdt)} | ${fmtNum(tm.total_fees_usdt)} | ${fmtPct(ts.max_drawdown)} | ${fmtNum(ts.annualized_sharpe)} |`,
    );
  }

  const activePairs = report.confluence_matrix.filter(
    (p) => p.both_long_bars + p.both_short_bars > 0,
  );
  console.log(`\n## Top Confluence Pairs (Agreed Bars > 0: ${activePairs.length}/${report.confluence_matrix.length})`);
  for (const p of activePairs.slice(0, 10)) {
    console.log(
      `- ${p.strategy_a_id} <-> ${p.strategy_b_id}: agreed=${p.both_long_bars + p.both_short_bars} (L=${p.both_long_bars}, S=${p.both_short_bars}, conflict=${p.conflict_bars}) | agreedWin=${fmtPct(p.agreed_win_rate)} | agreedAvg=${fmtNum(p.agreed_avg_net_return_bps)} bps`,
    );
  }

  let sweepReport = null;
  if (opts.sweep) {
    sweepReport = arena.runCostAndHorizonSweep({
      dataset_identity: datasetIdentity,
      candles,
      strategies,
      horizons: [1, 5, 15, 60],
      preset: opts.preset,
      min_cooldown_bars: opts.cooldown,
    });
    console.log(`\n## Cost & Horizon Sensitivity Sweep (${sweepReport.preset_name}, hash=${sweepReport.sweep_report_hash.slice(0, 16)}...)`);
    console.log(`Total evaluated cells: ${sweepReport.entries.length}`);
  }

  if (opts.out) {
    const outPath = resolve(opts.out);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(
      outPath,
      JSON.stringify(
        {
          price_redacted: true,
          preset: opts.preset,
          dataset_identity: report.dataset_identity,
          instrument: report.instrument,
          interval: report.interval,
          candle_count: report.candle_count,
          horizon: report.horizon,
          comparison_report_hash: report.comparison_report_hash,
          leaderboard: report.leaderboard.map((r) => ({
            rank: r.rank,
            strategy_id: r.strategy_id,
            display_name: r.display_name,
            closed_positions: r.simulation_result.closed_positions,
            trade_metrics: r.simulation_result.trade_metrics,
            time_series_metrics: r.simulation_result.time_series_metrics,
            simulation_result_hash: r.simulation_result_hash,
          })),
          confluence_matrix: report.confluence_matrix,
          sweep_report: sweepReport,
        },
        null,
        2,
      ),
      'utf8',
    );
    console.log(`\nSaved price-redacted arena report to: ${outPath}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
