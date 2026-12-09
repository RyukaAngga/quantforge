#!/usr/bin/env node
/**
 * QuantForge Phase 8 — 100% Offline Context-Fusion Ablation CLI (1h Timeframe Default)
 *
 * Runs controlled Without-Context vs With-Context strategy ablation + Hybrid Strategies
 * on local archives OR built-in deterministic 1h multi-asset demo (--demo --asset XAUUSD_GOLD).
 * Strictly blocks any holdout path.
 *
 * Usage:
 *   node tools/research/run-context-fusion.mjs --demo --asset XAUUSD_GOLD --horizon 5
 *   node tools/research/run-context-fusion.mjs --demo --asset ID_EQUITIES --horizon 5
 */

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { ExchangeKlineCsvAdapter } from '../../services/market-data/dist/index.js';
import {
  ConnorsRsiBollingerMeanReversionStrategy,
  SessionLiquiditySweepStrategy,
  SupertrendAdxMacdConfluenceStrategy,
  TurtleDonchianBreakoutStrategy,
  VwapInstitutionalPullbackStrategy,
  createMarketExecutionConfig,
} from '../../services/strategy-lab/dist/index.js';
import {
  ALL_CONTEXT_ASSET_CLASSES,
  parseJsonlContextArchive,
} from '../../services/context-intelligence/dist/index.js';
import { ContextAblationComparator } from '../../services/context-fusion/dist/index.js';

const HOUR_US = 3_600_000_000;
const BASE_TS = 1_714_521_600_000_000;
const ALLOWED_HORIZONS = new Set([1, 5, 15, 60]);
const DEFAULT_HOLDOUT_LOCK = resolve('research/preregistration/holdout_lock.json');

function assertNotHoldoutPath(rawPath, flagName) {
  const resolvedPath = resolve(rawPath);
  const canonicalPath = existsSync(resolvedPath) ? realpathSync(resolvedPath) : resolvedPath;
  if (/holdout/i.test(rawPath) || /holdout/i.test(resolvedPath) || /holdout/i.test(canonicalPath)) {
    console.error(`BLOCKED: holdout path in ${flagName} ("${resolvedPath}") is sealed.`);
    process.exit(3);
  }
  return resolvedPath;
}

function parseArgs(argv) {
  const opts = {
    demo: false,
    asset: 'XAUUSD_GOLD',
    interval: '1m',
    horizon: 5,
    csvDir: null,
    contextJsonl: null,
  };
  const nextVal = (flag, i) => {
    if (i + 1 >= argv.length) {
      console.error(`Missing value for ${flag}`);
      process.exit(2);
    }
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--demo') opts.demo = true;
    else if (a === '--asset') opts.asset = nextVal(a, i++);
    else if (a === '--interval') opts.interval = nextVal(a, i++);
    else if (a === '--horizon') opts.horizon = Number(nextVal(a, i++));
    else if (a === '--csv-dir') opts.csvDir = nextVal(a, i++);
    else if (a === '--context-jsonl') opts.contextJsonl = nextVal(a, i++);
    else {
      console.error(`Unknown argument: ${a}`);
      process.exit(2);
    }
  }
  if (!ALL_CONTEXT_ASSET_CLASSES.includes(opts.asset)) {
    console.error(
      `Invalid --asset "${opts.asset}". Allowed: ${ALL_CONTEXT_ASSET_CLASSES.join(', ')}`,
    );
    process.exit(2);
  }
  if (!Number.isSafeInteger(opts.horizon) || !ALLOWED_HORIZONS.has(opts.horizon)) {
    console.error(`Invalid --horizon "${opts.horizon}". Allowed: 1, 5, 15, 60.`);
    process.exit(2);
  }
  return opts;
}

function assetToPreset(asset) {
  switch (asset) {
    case 'XAUUSD_GOLD':
      return 'XAUUSD_GOLD_STRESS';
    case 'ID_EQUITIES':
      return 'ID_EQUITIES_IDX';
    case 'US_EQUITIES':
      return 'US_EQUITIES';
    case 'FOREX_USD':
      return 'FOREX_MAJOR';
    default:
      return 'CRYPTO_SPOT';
  }
}

function buildHourlyDemo(asset) {
  const startPrice =
    asset === 'XAUUSD_GOLD' ? 2320 : asset === 'ID_EQUITIES' ? 7200 : asset === 'US_EQUITIES' ? 510 : 62000;
  const vol = startPrice * 0.003;
  const candles = [];
  let p = startPrice;
  for (let i = 0; i < 360; i++) {
    const open = p;
    let drift = Math.sin(i * 0.08) * vol * 0.9;
    // Macro shock drops around bars 140 and 260
    if (i >= 140 && i < 155) drift = -vol * 1.4;
    if (i >= 255 && i < 275) drift = vol * 1.5;
    const close = Math.max(startPrice * 0.4, open + drift);
    const wick = vol * (0.7 + (i % 3) * 0.25);
    const high = Math.max(open, close) + wick;
    const low = Math.max(startPrice * 0.2, Math.min(open, close) - wick);
    const endTime = BASE_TS + (i + 1) * HOUR_US;
    candles.push({
      event_id: `demo-1h-${i}`,
      event_type: 'CANDLE',
      provider: 'demo-local',
      instrument: asset,
      interval: '1h',
      start_time: endTime - HOUR_US,
      end_time: endTime,
      open: open.toFixed(6),
      high: high.toFixed(6),
      low: low.toFixed(6),
      close: close.toFixed(6),
      volume: (500 + (i % 9) * 80).toFixed(2),
      quote_volume: (close * 500).toFixed(2),
      trade_count: 120,
      is_closed: true,
      timestamps: { event_time: endTime, ingest_time: endTime, receive_time: endTime },
    });
    p = close;
  }

  const rawItems = [
    {
      external_id: 'd-powell-hawk',
      source: 'Federal Reserve',
      title: 'Fed Chair Jerome Powell remarks warn rates will stay higher for longer',
      published_timestamp_us: candles[138].end_time,
      available_timestamp_us: candles[138].end_time,
    },
    {
      external_id: 'd-liveblog-noise',
      source: 'CoinDesk',
      title: 'Live updates: Daily market chatter continues quietly',
      body: 'Unrelated snippet mentioning rate hike and crash in passing.',
      published_timestamp_us: candles[180].end_time,
      available_timestamp_us: candles[180].end_time,
    },
    {
      external_id: 'd-powell-dove',
      source: 'Reuters',
      title: 'Jerome Powell signals unexpected rate cut as inflation cools',
      published_timestamp_us: candles[253].end_time,
      available_timestamp_us: candles[253].end_time,
    },
    {
      external_id: 'd-bi-id',
      source: 'Bank Indonesia',
      title: 'Gubernur Bank Indonesia pangkas suku bunga, rupiah menguat dan asing net buy IHSG',
      published_timestamp_us: candles[254].end_time,
      available_timestamp_us: candles[254].end_time,
    },
  ];
  return { candles, rawItems };
}

function fmt(v, d = 2) {
  return v === null ? 'n/a' : v.toFixed(d);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.demo && (!opts.csvDir || !opts.contextJsonl)) {
    console.error('Usage: --demo --asset <ASSET> OR --csv-dir <dir> --context-jsonl <file>');
    process.exit(2);
  }

  let candles;
  let rawItems;
  let datasetId;

  if (opts.demo) {
    const demo = buildHourlyDemo(opts.asset);
    candles = demo.candles;
    rawItems = demo.rawItems;
    datasetId = `demo-1h-${opts.asset}`;
  } else {
    const safeCsvDir = assertNotHoldoutPath(opts.csvDir, '--csv-dir');
    const safeContextJsonl = assertNotHoldoutPath(opts.contextJsonl, '--context-jsonl');
    const adapter = new ExchangeKlineCsvAdapter({
      instrument: opts.asset,
      interval: opts.interval,
      ...(existsSync(DEFAULT_HOLDOUT_LOCK) ? { holdoutLockPath: DEFAULT_HOLDOUT_LOCK } : {}),
    });
    const intake = await adapter.loadDirectory(safeCsvDir);
    candles = intake.candles;
    rawItems = parseJsonlContextArchive(readFileSync(safeContextJsonl, 'utf8'));
    datasetId = intake.manifest.dataset_identity_raw;
  }

  const inferredIntervalUs =
    candles.length > 0 && candles[0].end_time - candles[0].start_time > 0
      ? candles[0].end_time - candles[0].start_time
      : HOUR_US;
  const preset = assetToPreset(opts.asset);
  const execCfg = createMarketExecutionConfig(preset, { interval_us: inferredIntervalUs });
  const comparator = new ContextAblationComparator();
  const report = comparator.run({
    dataset_identity: datasetId,
    candles,
    raw_context_items: rawItems,
    target_asset: opts.asset,
    base_strategies: [
      new TurtleDonchianBreakoutStrategy({ min_adx: 14 }),
      new SupertrendAdxMacdConfluenceStrategy({ min_adx: 15, require_ema200_filter: false }),
      new VwapInstitutionalPullbackStrategy(),
      new SessionLiquiditySweepStrategy(),
      new ConnorsRsiBollingerMeanReversionStrategy({ require_ema200_trend: false }),
    ],
    horizon: opts.horizon,
    execution_config: execCfg,
    min_cooldown_bars: 5,
  });

  console.log(`\n# QuantForge Phase 8 — Context-Fusion Ablation (${opts.asset}, preset=${preset}, H=${opts.horizon})`);
  console.log(
    `Bars=${report.candle_count} | Trials=${report.total_trials_evaluated} | Liveblogs stripped=${report.sanitization_stats.liveblog_bodies_stripped} | Hash=${report.ablation_report_hash.slice(0, 16)}...\n`,
  );
  console.log('| Strategy | Base Trades | Base Avg (bps) | Gated Trades | Gated Avg (bps) | Blocked | Blocked Avg (bps) | Filter Delta (bps) |');
  console.log('| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |');
  for (const p of report.paired_ablations) {
    console.log(
      `| ${p.display_name} | ${p.baseline_closed_trades} | ${fmt(p.baseline_avg_net_return_bps)} | ${p.gated_closed_trades} | ${fmt(p.gated_avg_net_return_bps)} | ${p.blocked_trades_count} | ${fmt(p.blocked_trades_avg_net_return_bps)} | ${fmt(p.filter_value_added_bps)} |`,
    );
  }
  console.log('\n## Native Hybrid Strategies');
  for (const h of report.hybrid_strategies) {
    console.log(
      `- ${h.display_name}: trades=${h.closed_trades}, avg=${fmt(h.avg_net_return_bps)} bps, netPnL=${fmt(h.net_pnl_usdt)} USDT`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
