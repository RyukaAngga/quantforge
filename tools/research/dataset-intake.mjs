#!/usr/bin/env node
/**
 * QuantForge — DEV-Only Real-Data Intake & Price-Redacted Quality Report CLI
 *
 * Zero external dependencies. Reuses compiled `ExchangeKlineCsvAdapter` from
 * `services/market-data/dist/index.js`.
 *
 * Hard safety guards (executed BEFORE opening any CSV bytes):
 *   1. Rejects `--dir` or `--out` whose raw or resolved path contains "holdout" (case-insensitive).
 *   2. Rejects `--out` located inside the QuantForge repository root (blocks accidental commit of reports/data).
 *   3. Fails clearly if `--dir` does not exist (owner must restore dev-csv).
 *   4. Rejects directories containing any entry named "*holdout*" or any CSV with month >= 2026-08.
 *   5. Rejects any candle with `start_time >= 2026-08-01T00:00:00.000000Z` before writing any output.
 *   6. Strictly redacts ALL price fields from quality reports (`extreme_returns` keeps ONLY
 *      `index`, `start_time_us`, `start_utc`, `log_return`; no `prev_close`, no `close`, no price stats).
 *
 * Usage:
 *   node --max-old-space-size=6144 tools/research/dataset-intake.mjs \
 *     --dir <external-dev-csv-dir> --out <external-reports-dir> [--interval 1m] [--instrument BTC/USDT]
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import {
  ExchangeKlineCsvAdapter,
  formatEpochUsUtc,
} from '../../services/market-data/dist/index.js';

export const DEFAULT_INTERVAL = '1m';
export const FORBIDDEN_HOLDOUT_MONTH_MIN = '2026-08';
/** 2026-08-01T00:00:00.000000Z in UTC microseconds (inclusive hold-out boundary). */
export const FORBIDDEN_HOLDOUT_START_US = 1785542400000000;

const SCRIPT_PATH = fileURLToPath(import.meta.url);
export const DEFAULT_REPO_ROOT = path.resolve(path.dirname(SCRIPT_PATH), '..', '..');

const HOLDOUT_TOKEN_RE = /holdout/i;
const YEAR_MONTH_RE = /(?<![0-9])(\d{4})-(0[1-9]|1[0-2])(?![0-9])/g;

const FORBIDDEN_PRICE_KEYS = new Set([
  'open',
  'high',
  'low',
  'close',
  'prev_close',
  'price',
  'quote_volume',
  'quote_asset_volume',
  'taker_buy_quote',
  'mean_return',
  'std_return',
  'volatility',
]);

export function parseArgs(argv) {
  let dir;
  let out;
  let interval = DEFAULT_INTERVAL;
  let instrument;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dir' || arg === '--out' || arg === '--interval' || arg === '--instrument') {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) {
        throw new Error(`INVALID_CLI_ARGS: flag "${arg}" requires a value.`);
      }
      const val = argv[++i];
      if (arg === '--dir') dir = val;
      else if (arg === '--out') out = val;
      else if (arg === '--interval') interval = val;
      else if (arg === '--instrument') instrument = val;
    } else if (arg.startsWith('--dir=')) {
      dir = arg.slice('--dir='.length);
    } else if (arg.startsWith('--out=')) {
      out = arg.slice('--out='.length);
    } else if (arg.startsWith('--interval=')) {
      interval = arg.slice('--interval='.length);
    } else if (arg.startsWith('--instrument=')) {
      instrument = arg.slice('--instrument='.length);
    } else {
      throw new Error(
        `INVALID_CLI_ARGS: unknown argument "${arg}". Usage: --dir <path> --out <path> [--interval 1m] [--instrument BTC/USDT]`,
      );
    }
  }

  if (!dir || !dir.trim()) {
    throw new Error('INVALID_CLI_ARGS: missing required --dir <path> argument.');
  }
  if (!out || !out.trim()) {
    throw new Error('INVALID_CLI_ARGS: missing required --out <path> argument.');
  }
  if (!interval || !interval.trim()) {
    throw new Error('INVALID_CLI_ARGS: --interval must be non-empty.');
  }

  return { dir, out, interval, instrument };
}

function resolveWithExistingAncestorRealpath(targetPath) {
  const abs = path.resolve(targetPath);
  const tailSegments = [];
  let cursor = abs;
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) return abs;
    tailSegments.unshift(path.basename(cursor));
    cursor = parent;
  }
  const realBase = fs.realpathSync(cursor);
  return tailSegments.length > 0 ? path.join(realBase, ...tailSegments) : realBase;
}

function normalizeForComparison(p) {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function isPathInsideRepo(candidatePath, repoRoot = DEFAULT_REPO_ROOT) {
  const realRepo = normalizeForComparison(resolveWithExistingAncestorRealpath(repoRoot));
  const realCand = normalizeForComparison(resolveWithExistingAncestorRealpath(candidatePath));
  const rel = path.relative(realRepo, realCand);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Validates CLI `--dir` and `--out` paths BEFORE opening any file inside `--dir`.
 */
export function validateIntakePaths({ dir, out, repoRoot = DEFAULT_REPO_ROOT }) {
  const resolvedDir = path.resolve(dir);
  const resolvedOut = path.resolve(out);

  if (HOLDOUT_TOKEN_RE.test(dir) || HOLDOUT_TOKEN_RE.test(resolvedDir)) {
    throw new Error(
      `HOLDOUT_PATH_REJECTED: --dir path "${dir}" contains forbidden token "holdout". Hold-out data is strictly off-limits.`,
    );
  }
  if (HOLDOUT_TOKEN_RE.test(out) || HOLDOUT_TOKEN_RE.test(resolvedOut)) {
    throw new Error(
      `HOLDOUT_PATH_REJECTED: --out path "${out}" contains forbidden token "holdout".`,
    );
  }

  if (isPathInsideRepo(resolvedOut, repoRoot)) {
    throw new Error(
      `OUT_INSIDE_REPO_REJECTED: --out "${resolvedOut}" lies inside repository root "${path.resolve(repoRoot)}". Reports must be written outside the repository.`,
    );
  }

  if (!fs.existsSync(resolvedDir)) {
    throw new Error(
      `DATA_DIR_NOT_FOUND: --dir "${resolvedDir}" does not exist. The repository owner must restore dev-csv before running dataset intake.`,
    );
  }

  const realDir = fs.realpathSync(resolvedDir);
  if (HOLDOUT_TOKEN_RE.test(realDir)) {
    throw new Error(
      `HOLDOUT_PATH_REJECTED: resolved real path "${realDir}" contains forbidden token "holdout".`,
    );
  }

  const stat = fs.statSync(realDir);
  if (!stat.isDirectory()) {
    throw new Error(`DATA_DIR_NOT_DIRECTORY: --dir "${resolvedDir}" is not a directory.`);
  }

  return { resolvedDir: realDir, resolvedOut };
}

/**
 * Inspects directory entry names ONLY (zero file bytes opened) and blocks any
 * hold-out named entry or any CSV whose YYYY-MM stamp is >= 2026-08.
 */
export function validateDirectoryEntries(dirPath) {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const name = entry.name;
    if (HOLDOUT_TOKEN_RE.test(name)) {
      throw new Error(
        `HOLDOUT_FILE_REJECTED: entry "${name}" in "${dirPath}" contains forbidden token "holdout". Refusing to open any file.`,
      );
    }
    if (name.toLowerCase().endsWith('.csv')) {
      YEAR_MONTH_RE.lastIndex = 0;
      let match;
      while ((match = YEAR_MONTH_RE.exec(name)) !== null) {
        const ym = `${match[1]}-${match[2]}`;
        if (ym >= FORBIDDEN_HOLDOUT_MONTH_MIN) {
          throw new Error(
            `HOLDOUT_MONTH_REJECTED: CSV "${name}" carries forbidden hold-out month ${ym} (>= ${FORBIDDEN_HOLDOUT_MONTH_MIN}). Refusing to open any file.`,
          );
        }
      }
    }
  }
}

/**
 * Recursively asserts that no forbidden price/return-statistic object key exists.
 */
export function assertNoForbiddenPriceKeys(value, currentPath = '$') {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      assertNoForbiddenPriceKeys(value[i], `${currentPath}[${i}]`);
    }
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_PRICE_KEYS.has(key)) {
      throw new Error(
        `PRICE_REDACTION_VIOLATION: forbidden price key "${key}" found at ${currentPath}.${key}`,
      );
    }
    assertNoForbiddenPriceKeys(child, `${currentPath}.${key}`);
  }
}

/**
 * Produces a strictly price-redacted DataQualityReport JSON object:
 *   - `extreme_returns` keeps ONLY `{ index, start_time_us, start_utc, log_return }`
 *   - `gaps` and `top_10_longest_gaps` include UTC strings without any price fields
 *   - zero price statistics (no mean/std return, volatility, trend, or price levels)
 */
export function redactQualityReport(report) {
  const gapsWithUtc = report.gaps.map((g) => ({
    prev_end_us: g.prev_end_us,
    next_start_us: g.next_start_us,
    prev_end_utc: formatEpochUsUtc(g.prev_end_us),
    next_start_utc: formatEpochUsUtc(g.next_start_us),
    missing_bars: g.missing_bars,
    before_index: g.before_index,
    after_index: g.after_index,
  }));

  const top10LongestGaps = [...gapsWithUtc]
    .sort((a, b) => b.missing_bars - a.missing_bars || a.prev_end_us - b.prev_end_us)
    .slice(0, 10);

  const redactedExtremeReturns = report.extreme_returns.map((e) => ({
    index: e.index,
    start_time_us: e.start_time_us,
    start_utc: e.start_utc,
    log_return: e.log_return,
  }));

  const redacted = {
    price_redacted: true,
    redaction_note:
      'Price fields stripped; extreme_returns retains only index, start_time_us, start_utc, and log_return.',
    instrument: report.instrument,
    interval: report.interval,
    interval_us: report.interval_us,
    total_bars: report.total_bars,
    first_start_time_us: report.first_start_time_us,
    last_end_time_us: report.last_end_time_us,
    first_start_utc: report.first_start_utc,
    last_end_utc: report.last_end_utc,
    expected_bars_in_span: report.expected_bars_in_span,
    missing_bars_total: report.missing_bars_total,
    missing_bars_percent: report.missing_bars_percent,
    gap_count: gapsWithUtc.length,
    gaps: gapsWithUtc,
    top_10_longest_gaps: top10LongestGaps,
    zero_volume_count: report.zero_volume_count,
    zero_volume_indices: report.zero_volume_indices,
    zero_trade_count: report.zero_trade_count,
    zero_trade_indices: report.zero_trade_indices,
    extreme_return_threshold: report.extreme_return_threshold,
    extreme_return_count: redactedExtremeReturns.length,
    extreme_returns: redactedExtremeReturns,
    timestamp_unit_distribution: report.timestamp_unit_distribution,
    files: report.files,
    total_close_time_mismatches: report.total_close_time_mismatches,
    anomaly_bar_count: report.anomaly_bar_indices.length,
    anomaly_bar_indices: report.anomaly_bar_indices,
    default_exclusion_zone_1500: report.default_exclusion_zone_1500,
  };

  assertNoForbiddenPriceKeys(redacted);
  return redacted;
}

export function formatRedactedReportText({ redactedReport, manifest, runtime }) {
  const r = redactedReport;
  const ez = r.default_exclusion_zone_1500;
  const lines = [
    `Data Quality Report (PRICE-REDACTED, DEV ONLY) — ${r.instrument} (${r.interval})`,
    `Schema: ${manifest.manifest_schema_version} | Files: ${manifest.files.length} | Price redacted: ${r.price_redacted}`,
    `Range (UTC): ${r.first_start_utc ?? 'N/A'} -> ${r.last_end_utc ?? 'N/A'}`,
    `Total bars: ${r.total_bars} (expected in span: ${r.expected_bars_in_span})`,
    `Gaps: ${r.gap_count} (missing bars: ${r.missing_bars_total}, ${r.missing_bars_percent.toFixed(6)}%)`,
    `Zero volume bars: ${r.zero_volume_count} | Zero trade_count bars: ${r.zero_trade_count}`,
    `Extreme |log_return| > ${(r.extreme_return_threshold * 100).toFixed(1)}%: ${r.extreme_return_count} (prices redacted)`,
    `Timestamp units (files): MS=${r.timestamp_unit_distribution.MS}, US=${r.timestamp_unit_distribution.US}`,
    `close_time mismatches (total): ${r.total_close_time_mismatches}`,
    `Anomaly bars: ${r.anomaly_bar_count} | Exclusion zone (${ez.lookback} bars): ${ez.excluded_bar_count} (${ez.excluded_percent.toFixed(4)}%)`,
    `dataset_identity_raw: ${manifest.dataset_identity_raw}`,
    `Runtime: wall_time_ms=${runtime.wall_time_ms.toFixed(1)} | peak_sampled_rss_mb=${runtime.peak_sampled_rss_mb.toFixed(1)} | os_max_rss_mb=${runtime.os_max_rss_mb.toFixed(1)}`,
    '',
    '--- Per-File Summary (UTF-16 sorted) ---',
  ];

  for (const f of manifest.files) {
    const firstUtc = f.first_start_time_us !== null ? formatEpochUsUtc(f.first_start_time_us) : 'N/A';
    const lastUtc = f.last_start_time_us !== null ? formatEpochUsUtc(f.last_start_time_us) : 'N/A';
    lines.push(
      `  ${f.filename} | unit=${f.source_timestamp_unit} | header=${f.header_present} | rows=${f.row_count} | bytes=${f.byte_length} | close_mismatch=${f.close_time_mismatch_count} | range=${firstUtc}..${lastUtc} | sha256=${f.sha256_raw}`,
    );
  }

  lines.push('', '--- Top 10 Longest Gaps ---');
  if (r.top_10_longest_gaps.length === 0) {
    lines.push('  (none)');
  } else {
    r.top_10_longest_gaps.forEach((g, idx) => {
      lines.push(
        `  #${idx + 1}: missing_bars=${g.missing_bars} | ${g.prev_end_utc} -> ${g.next_start_utc} | indices=${g.before_index}->${g.after_index}`,
      );
    });
  }

  lines.push('', `--- Extreme |log_return| > ${(r.extreme_return_threshold * 100).toFixed(1)}% (price-redacted: index, start_utc, log_return only) ---`);
  if (r.extreme_returns.length === 0) {
    lines.push('  (none)');
  } else {
    for (const e of r.extreme_returns) {
      lines.push(`  index=${e.index} | start_utc=${e.start_utc} | log_return=${e.log_return}`);
    }
  }

  return lines.join('\n') + '\n';
}

export async function runDatasetIntake({
  dir,
  out,
  interval = DEFAULT_INTERVAL,
  instrument,
  repoRoot = DEFAULT_REPO_ROOT,
}) {
  const { resolvedDir, resolvedOut } = validateIntakePaths({ dir, out, repoRoot });
  validateDirectoryEntries(resolvedDir);

  const wallStartMs = performance.now();
  let peakSampledRssBytes = process.memoryUsage().rss;
  const sampler = setInterval(() => {
    const cur = process.memoryUsage().rss;
    if (cur > peakSampledRssBytes) peakSampledRssBytes = cur;
  }, 100);
  if (typeof sampler.unref === 'function') sampler.unref();

  let loadResult;
  try {
    const adapterOpts = { interval };
    if (instrument !== undefined) adapterOpts.instrument = instrument;
    const adapter = new ExchangeKlineCsvAdapter(adapterOpts);
    loadResult = await adapter.loadDirectory(resolvedDir);
  } finally {
    clearInterval(sampler);
    const afterRss = process.memoryUsage().rss;
    if (afterRss > peakSampledRssBytes) peakSampledRssBytes = afterRss;
  }

  // Secondary defense: verify no candle timestamp reaches hold-out boundary (>= 2026-08-01T00:00:00Z)
  for (let i = 0; i < loadResult.candles.length; i++) {
    const st = loadResult.candles[i].start_time;
    if (st >= FORBIDDEN_HOLDOUT_START_US) {
      throw new Error(
        `HOLDOUT_TIMESTAMP_REJECTED: candle index ${i} has start_time ${st} (${formatEpochUsUtc(st)}) >= 2026-08-01T00:00:00.000000Z (${FORBIDDEN_HOLDOUT_START_US}). Refusing to write report.`,
      );
    }
  }

  const wallTimeMs = performance.now() - wallStartMs;
  const endRss = process.memoryUsage().rss;
  if (endRss > peakSampledRssBytes) peakSampledRssBytes = endRss;
  const osMaxRssMb = process.resourceUsage().maxRSS / 1024;

  const runtime = {
    wall_time_ms: wallTimeMs,
    peak_sampled_rss_mb: peakSampledRssBytes / 1048576,
    os_max_rss_mb: osMaxRssMb,
  };

  assertNoForbiddenPriceKeys(loadResult.manifest);
  const redactedReport = redactQualityReport(loadResult.qualityReport);
  const reportText = formatRedactedReportText({
    redactedReport,
    manifest: loadResult.manifest,
    runtime,
  });

  // Drop candle references before writing disk artifacts
  loadResult.candles.length = 0;

  fs.mkdirSync(resolvedOut, { recursive: true });
  const manifestPath = path.join(resolvedOut, 'dataset_manifest.json');
  const reportJsonPath = path.join(resolvedOut, 'data_quality_report.json');
  const reportTxtPath = path.join(resolvedOut, 'data_quality_report.txt');

  fs.writeFileSync(manifestPath, JSON.stringify(loadResult.manifest, null, 2) + '\n', 'utf8');
  fs.writeFileSync(reportJsonPath, JSON.stringify(redactedReport, null, 2) + '\n', 'utf8');
  fs.writeFileSync(reportTxtPath, reportText, 'utf8');

  return {
    manifest: loadResult.manifest,
    redactedReport,
    reportText,
    runtime,
    writtenFiles: {
      manifestPath,
      reportJsonPath,
      reportTxtPath,
    },
  };
}

function isExecutedDirectly() {
  if (!process.argv[1]) return false;
  return normalizeForComparison(SCRIPT_PATH) === normalizeForComparison(process.argv[1]);
}

if (isExecutedDirectly()) {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`INTAKE_ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }

  try {
    const out = await runDatasetIntake(parsed);
    process.stdout.write(out.reportText);
    process.stdout.write(
      [
        '',
        '--- Written Files ---',
        `  manifest: ${out.writtenFiles.manifestPath}`,
        `  report_json: ${out.writtenFiles.reportJsonPath}`,
        `  report_txt: ${out.writtenFiles.reportTxtPath}`,
      ].join('\n') + '\n',
    );
  } catch (err) {
    console.error(`INTAKE_ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
