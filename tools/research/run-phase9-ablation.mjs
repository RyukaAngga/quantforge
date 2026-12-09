#!/usr/bin/env node
/**
 * QuantForge Phase 9 — 100% Offline Historical Context Replay & Controlled Walk-Forward Ablation CLI
 *
 * Evaluates Without-Context vs With-Context on 15m / 1h / 4h timeframes under realistic
 * AvailabilityLagPolicy (+5m default for historical news archives), Latency Stress Sweep,
 * Dual Placebo Negative Controls (POLARITY_SHUFFLE & BLOCK_TIME_SHIFT preserving t_eff_avail/density),
 * Paired Block Bootstrap + Honest-N_trials DSR/BH-FDR, and optional System 2 ML (FOLD_MANIFEST_SET).
 * Strictly blocks any holdout path.
 *
 * Usage:
 *   node tools/research/run-phase9-ablation.mjs --demo --asset XAUUSD_GOLD --timeframe 1h --horizon 5
 *   node tools/research/run-phase9-ablation.mjs --demo --asset ID_EQUITIES --timeframe 1h --horizon 5 --with-ml
 */

import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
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
import {
  ContextWalkForwardAblationRunner,
  REPLAY_TIMEFRAME_US,
  formatPhase9StudyMarkdown,
} from '../../services/context-replay/dist/index.js';

const BASE_TS = 1_717_200_000_000_000; // 2024-06-01T00:00:00Z
const ALLOWED_HORIZONS = new Set([1, 5, 15, 60]);
const DEFAULT_HOLDOUT_LOCK = resolve('research/preregistration/holdout_lock.json');

function assertNotHoldoutPath(rawPath, flagName) {
  const resolvedPath = resolve(rawPath);
  const canonicalPath = existsSync(resolvedPath) ? realpathSync(resolvedPath) : resolvedPath;
  if (/holdout/i.test(rawPath) || /holdout/i.test(resolvedPath) || /holdout/i.test(canonicalPath)) {
    console.error(`HOLDOUT_GUARD: Refusing holdout path in ${flagName} ("${resolvedPath}").`);
    process.exit(3);
  }
  return resolvedPath;
}

function parseArgs(argv) {
  const opts = {
    demo: false,
    asset: 'XAUUSD_GOLD',
    timeframe: '1h',
    sourceInterval: '1m',
    horizon: 5,
    lagSec: 300,
    withMl: false,
    csvDir: null,
    contextJsonl: null,
    outDir: null,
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
    else if (a === '--with-ml') opts.withMl = true;
    else if (a === '--asset') opts.asset = nextVal(a, i++);
    else if (a === '--timeframe') opts.timeframe = nextVal(a, i++);
    else if (a === '--source-interval') opts.sourceInterval = nextVal(a, i++);
    else if (a === '--horizon') opts.horizon = Number(nextVal(a, i++));
    else if (a === '--lag-sec') opts.lagSec = Number(nextVal(a, i++));
    else if (a === '--csv-dir') opts.csvDir = nextVal(a, i++);
    else if (a === '--context-jsonl') opts.contextJsonl = nextVal(a, i++);
    else if (a === '--out') opts.outDir = nextVal(a, i++);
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
  if (!Number.isSafeInteger(opts.lagSec) || opts.lagSec < 0) {
    console.error(`Invalid --lag-sec "${opts.lagSec}". Expected integer >= 0.`);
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
      return 'CRYPTO_SPOT_STRESS';
  }
}

function buildDemoStudy(asset, timeframe) {
  const intervalUs = REPLAY_TIMEFRAME_US[timeframe] ?? REPLAY_TIMEFRAME_US['1h'];
  const startPrice =
    asset === 'XAUUSD_GOLD'
      ? 2340
      : asset === 'ID_EQUITIES'
        ? 7250
        : asset === 'US_EQUITIES'
          ? 520
          : 64000;
  const vol = startPrice * 0.0032;
  const candles = [];
  let p = startPrice;
  for (let i = 0; i < 360; i++) {
    const open = p;
    let drift = Math.sin(i * 0.11) * vol * 0.85;
    if ((i >= 100 && i < 112) || (i >= 220 && i < 232)) drift = -vol * 1.45;
    if ((i >= 160 && i < 174) || (i >= 285 && i < 298)) drift = vol * 1.5;
    const close = Math.max(startPrice * 0.4, open + drift);
    const wick = vol * (0.65 + (i % 3) * 0.2);
    const startTime = BASE_TS + i * intervalUs;
    const endTime = startTime + intervalUs;
    candles.push({
      event_id: `p9-demo-${timeframe}-${i}`,
      event_type: 'CANDLE',
      provider: 'demo-local',
      instrument: asset,
      interval: timeframe,
      start_time: startTime,
      end_time: endTime,
      open: open.toFixed(6),
      high: (Math.max(open, close) + wick).toFixed(6),
      low: Math.max(startPrice * 0.2, Math.min(open, close) - wick).toFixed(6),
      close: close.toFixed(6),
      volume: (1200 + (i % 9) * 180).toFixed(4),
      quote_volume: ((1200 + (i % 9) * 180) * close).toFixed(4),
      trade_count: 150,
      is_closed: true,
      is_synthetic: true,
      timestamps: {
        event_time: endTime,
        ingest_time: endTime,
        receive_time: endTime,
        process_time: endTime,
      },
    });
    p = close;
  }

  const news = [
    {
      external_id: 'p9-demo-1',
      source: 'Federal Reserve',
      title: 'Fed Chair Jerome Powell warns interest rates will stay higher for longer',
      published_timestamp_us: candles[98].end_time,
      available_timestamp_us: candles[98].end_time, // zero-lag archive -> padded +5m by AvailabilityLagPolicy!
    },
    {
      external_id: 'p9-demo-2',
      source: 'Reuters',
      title: 'Middle East war escalates after missile strike driving safe-haven gold rally',
      published_timestamp_us: candles[158].end_time,
      available_timestamp_us: candles[158].end_time,
    },
    {
      external_id: 'p9-demo-3',
      source: 'Bloomberg',
      title: 'US CPI inflation surges hotter than expected pressuring equities and bullion',
      published_timestamp_us: candles[218].end_time,
      available_timestamp_us: candles[218].end_time,
    },
    {
      external_id: 'p9-demo-4',
      source: 'Federal Reserve',
      title: 'Jerome Powell signals unexpected rate cut at Jackson Hole symposium',
      published_timestamp_us: candles[283].end_time,
      available_timestamp_us: candles[283].end_time,
    },
    {
      external_id: 'p9-demo-liveblog',
      source: 'CoinDesk',
      title: 'Live updates: Asian markets open steady ahead of weekend',
      body: 'Elsewhere: talk of an emergency rate hike shook overnight bond desks.',
      published_timestamp_us: candles[130].end_time,
      available_timestamp_us: candles[130].end_time,
    },
  ];

  return { candles, news };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!REPLAY_TIMEFRAME_US[opts.timeframe]) {
    console.error(`Unsupported timeframe "${opts.timeframe}". Use 15m, 1h, or 4h.`);
    process.exit(2);
  }

  if (opts.outDir) {
    assertNotHoldoutPath(opts.outDir, '--out');
  }

  let candles;
  let rawNews;
  let datasetId;

  if (opts.demo) {
    const demo = buildDemoStudy(opts.asset, opts.timeframe);
    candles = demo.candles;
    rawNews = demo.news;
    datasetId = `p9-demo-${opts.asset.toLowerCase()}-${opts.timeframe}`;
  } else {
    if (!opts.csvDir || !opts.contextJsonl) {
      console.error('Provide --demo OR both --csv-dir <path> and --context-jsonl <file>.');
      process.exit(2);
    }
    const safeCsvDir = assertNotHoldoutPath(opts.csvDir, '--csv-dir');
    const safeContextJsonl = assertNotHoldoutPath(opts.contextJsonl, '--context-jsonl');
    const adapter = new ExchangeKlineCsvAdapter({
      instrument: opts.asset,
      interval: opts.sourceInterval,
      ...(existsSync(DEFAULT_HOLDOUT_LOCK) ? { holdoutLockPath: DEFAULT_HOLDOUT_LOCK } : {}),
    });
    const loaded = await adapter.loadDirectory(safeCsvDir);
    candles = loaded.candles;
    rawNews = parseJsonlContextArchive(readFileSync(safeContextJsonl, 'utf8'));
    datasetId = `p9-local-${opts.asset.toLowerCase()}-${opts.timeframe}`;
  }

  const preset = assetToPreset(opts.asset);
  const intervalUs = REPLAY_TIMEFRAME_US[opts.timeframe];
  const execCfg = createMarketExecutionConfig(preset, { interval_us: intervalUs });

  const runner = new ContextWalkForwardAblationRunner();
  const report = runner.run({
    dataset_identity: datasetId,
    candles,
    raw_context_items: rawNews,
    target_asset: opts.asset,
    target_timeframe: opts.demo ? undefined : opts.timeframe,
    base_strategies: [
      new TurtleDonchianBreakoutStrategy(),
      new SupertrendAdxMacdConfluenceStrategy(),
      new VwapInstitutionalPullbackStrategy(),
      new SessionLiquiditySweepStrategy(),
      new ConnorsRsiBollingerMeanReversionStrategy(),
    ],
    horizon: opts.horizon,
    execution_config: execCfg,
    replay_config: {
      lag_policy: {
        min_news_lag_us: opts.lagSec * 1_000_000,
        min_calendar_lag_us: 15_000_000,
        enforce_minimum_lag: true,
        extra_stress_lag_us: 0,
      },
      lag_sweep_seconds: [0, 120, 300, 900],
    },
    fusion_config: {
      divergence_return_window: 10,
      zscore_window: 20,
      liveblog_policy: 'HEADLINE_ONLY',
      headline_weight: 0.8,
      body_weight: 0.2,
    },
    bootstrap_iterations: 400,
    system2_ml: opts.withMl ? { enabled: true, direction: 'LONG' } : undefined,
  });

  const md = formatPhase9StudyMarkdown(report);
  console.log(md);

  if (opts.outDir) {
    const outPath = resolve(opts.outDir);
    mkdirSync(outPath, { recursive: true });
    writeFileSync(join(outPath, 'phase9_ablation_report.json'), JSON.stringify(report, null, 2));
    writeFileSync(join(outPath, 'phase9_ablation_report.md'), md);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
