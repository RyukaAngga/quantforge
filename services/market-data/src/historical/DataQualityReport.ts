import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import { formatEpochUsUtc } from './CanonicalHashUtils.js';

export type TimestampSourceUnit = 'MS' | 'US';

export interface DataGapEntry {
  readonly prev_end_us: number;
  readonly next_start_us: number;
  readonly missing_bars: number;
  readonly before_index: number;
  readonly after_index: number;
}

export interface ExtremeReturnEntry {
  readonly index: number;
  readonly start_time_us: number;
  readonly start_utc: string;
  readonly prev_close: number;
  readonly close: number;
  readonly log_return: number;
}

export interface FileQualitySummary {
  readonly filename: string;
  readonly row_count: number;
  readonly source_timestamp_unit: TimestampSourceUnit;
  readonly header_present: boolean;
  readonly close_time_mismatch_count: number;
}

export interface ExclusionZoneResult {
  readonly lookback: number;
  readonly total_bars: number;
  readonly anomaly_count: number;
  readonly excluded_indices: readonly number[];
  readonly excluded_bar_count: number;
  readonly excluded_fraction: number;
  readonly excluded_percent: number;
}

export interface DataQualityReport {
  readonly instrument: string;
  readonly interval: string;
  readonly interval_us: number;
  readonly total_bars: number;
  readonly first_start_time_us: number | null;
  readonly last_end_time_us: number | null;
  readonly first_start_utc: string | null;
  readonly last_end_utc: string | null;
  readonly expected_bars_in_span: number;
  readonly missing_bars_total: number;
  readonly missing_bars_percent: number;
  readonly gaps: readonly DataGapEntry[];
  readonly zero_volume_count: number;
  readonly zero_volume_indices: readonly number[];
  readonly zero_trade_count: number;
  readonly zero_trade_indices: readonly number[];
  readonly extreme_return_threshold: number;
  readonly extreme_return_count: number;
  readonly extreme_returns: readonly ExtremeReturnEntry[];
  readonly timestamp_unit_distribution: Readonly<{ MS: number; US: number }>;
  readonly files: readonly FileQualitySummary[];
  readonly total_close_time_mismatches: number;
  readonly anomaly_bar_indices: readonly number[];
  readonly default_exclusion_zone_1500: Omit<ExclusionZoneResult, 'excluded_indices'>;
}

export interface BuildDataQualityReportOptions {
  readonly instrument: string;
  readonly interval: string;
  readonly interval_us?: number;
  readonly extreme_return_threshold?: number;
  readonly default_lookback?: number;
}

const DEFAULT_INTERVAL_US = 60_000_000;
const DEFAULT_EXTREME_RETURN_THRESHOLD = 0.05; // 5% per bar
const DEFAULT_EXCLUSION_LOOKBACK = 1500;

/**
 * Pure utility returning sorted unique bar indices containing anomalies:
 *   - gap immediately preceding bar (`candles[k].start_time !== candles[k - 1].end_time`)
 *   - `volume == 0`
 *   - `trade_count == 0`
 */
export function anomalyBars(candles: readonly CanonicalCandleEvent[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const hasGap = i > 0 && c.start_time !== candles[i - 1].end_time;
    const zeroVol = Number.parseFloat(c.volume) === 0;
    const zeroTrades = c.trade_count === 0;
    if (hasGap || zeroVol || zeroTrades) {
      out.push(i);
    }
  }
  return out;
}

/**
 * Pure utility computing the forward rolling exclusion zone `[a, min(totalBars - 1, a + lookback - 1)]`
 * for each anomaly index `a`, merging overlapping intervals so no bar is double-counted.
 *
 * For an isolated anomaly with `a + lookback <= totalBars`, exactly `lookback` bars are excluded.
 */
export function exclusionZone(
  anomalyIndices: readonly number[],
  totalBars: number,
  lookback: number = DEFAULT_EXCLUSION_LOOKBACK,
): ExclusionZoneResult {
  if (!Number.isSafeInteger(totalBars) || totalBars < 0) {
    throw new Error(`INVALID_TOTAL_BARS: expected non-negative safe integer (received: ${String(totalBars)})`);
  }
  if (!Number.isSafeInteger(lookback) || lookback < 1) {
    throw new Error(`INVALID_LOOKBACK: expected positive safe integer (received: ${String(lookback)})`);
  }

  const validSorted = [...new Set(anomalyIndices)]
    .filter((idx) => Number.isSafeInteger(idx) && idx >= 0 && idx < totalBars)
    .sort((a, b) => a - b);

  if (validSorted.length === 0 || totalBars === 0) {
    return {
      lookback,
      total_bars: totalBars,
      anomaly_count: validSorted.length,
      excluded_indices: [],
      excluded_bar_count: 0,
      excluded_fraction: 0,
      excluded_percent: 0,
    };
  }

  // Merge overlapping [start, end] inclusive intervals in O(A)
  const merged: Array<[number, number]> = [];
  let curStart = validSorted[0];
  let curEnd = Math.min(totalBars - 1, curStart + lookback - 1);

  for (let i = 1; i < validSorted.length; i++) {
    const s = validSorted[i];
    const e = Math.min(totalBars - 1, s + lookback - 1);
    if (s <= curEnd + 1) {
      if (e > curEnd) curEnd = e;
    } else {
      merged.push([curStart, curEnd]);
      curStart = s;
      curEnd = e;
    }
  }
  merged.push([curStart, curEnd]);

  let count = 0;
  for (const [s, e] of merged) count += e - s + 1;

  const excluded_indices = new Array<number>(count);
  let cursor = 0;
  for (const [s, e] of merged) {
    for (let k = s; k <= e; k++) {
      excluded_indices[cursor++] = k;
    }
  }

  const excluded_fraction = count / totalBars;
  return {
    lookback,
    total_bars: totalBars,
    anomaly_count: validSorted.length,
    excluded_indices,
    excluded_bar_count: count,
    excluded_fraction,
    excluded_percent: excluded_fraction * 100,
  };
}

/**
 * Counts excluded bars without materializing the full excluded index array (memory-safe for reports).
 */
function countExclusionZoneBars(
  anomalyIndices: readonly number[],
  totalBars: number,
  lookback: number,
): Omit<ExclusionZoneResult, 'excluded_indices'> {
  const validSorted = [...new Set(anomalyIndices)]
    .filter((idx) => Number.isSafeInteger(idx) && idx >= 0 && idx < totalBars)
    .sort((a, b) => a - b);

  if (validSorted.length === 0 || totalBars === 0) {
    return {
      lookback,
      total_bars: totalBars,
      anomaly_count: validSorted.length,
      excluded_bar_count: 0,
      excluded_fraction: 0,
      excluded_percent: 0,
    };
  }

  let curStart = validSorted[0];
  let curEnd = Math.min(totalBars - 1, curStart + lookback - 1);
  let count = 0;
  for (let i = 1; i < validSorted.length; i++) {
    const s = validSorted[i];
    const e = Math.min(totalBars - 1, s + lookback - 1);
    if (s <= curEnd + 1) {
      if (e > curEnd) curEnd = e;
    } else {
      count += curEnd - curStart + 1;
      curStart = s;
      curEnd = e;
    }
  }
  count += curEnd - curStart + 1;

  const excluded_fraction = count / totalBars;
  return {
    lookback,
    total_bars: totalBars,
    anomaly_count: validSorted.length,
    excluded_bar_count: count,
    excluded_fraction,
    excluded_percent: excluded_fraction * 100,
  };
}

export function buildDataQualityReport(
  candles: readonly CanonicalCandleEvent[],
  fileSummaries: readonly FileQualitySummary[],
  options: BuildDataQualityReportOptions,
): DataQualityReport {
  const intervalUs = options.interval_us ?? DEFAULT_INTERVAL_US;
  const extremeThreshold = options.extreme_return_threshold ?? DEFAULT_EXTREME_RETURN_THRESHOLD;
  const defaultLookback = options.default_lookback ?? DEFAULT_EXCLUSION_LOOKBACK;

  const gaps: DataGapEntry[] = [];
  const zeroVolumeIndices: number[] = [];
  const zeroTradeIndices: number[] = [];
  const extremeReturns: ExtremeReturnEntry[] = [];
  const anomalies: number[] = [];

  let missingBarsTotal = 0;
  let prevClose = 0;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const close = Number.parseFloat(c.close);
    const vol = Number.parseFloat(c.volume);

    let isAnomaly = false;
    if (i > 0) {
      const prev = candles[i - 1];
      if (c.start_time !== prev.end_time) {
        const delta = c.start_time - prev.end_time;
        const missing = Math.round(delta / intervalUs);
        missingBarsTotal += missing;
        gaps.push({
          prev_end_us: prev.end_time,
          next_start_us: c.start_time,
          missing_bars: missing,
          before_index: i - 1,
          after_index: i,
        });
        isAnomaly = true;
      }

      if (prevClose > 0 && close > 0) {
        const lr = Math.log(close / prevClose);
        if (Math.abs(lr) > extremeThreshold) {
          extremeReturns.push({
            index: i,
            start_time_us: c.start_time,
            start_utc: formatEpochUsUtc(c.start_time),
            prev_close: prevClose,
            close,
            log_return: lr,
          });
        }
      }
    }

    if (vol === 0) {
      zeroVolumeIndices.push(i);
      isAnomaly = true;
    }
    if (c.trade_count === 0) {
      zeroTradeIndices.push(i);
      isAnomaly = true;
    }
    if (isAnomaly) anomalies.push(i);

    prevClose = close;
  }

  const totalBars = candles.length;
  const firstStartUs = totalBars > 0 ? candles[0].start_time : null;
  const lastEndUs = totalBars > 0 ? candles[totalBars - 1].end_time : null;
  const expectedBars =
    firstStartUs !== null && lastEndUs !== null
      ? Math.round((lastEndUs - firstStartUs) / intervalUs)
      : 0;
  const missingPercent = expectedBars > 0 ? (missingBarsTotal / expectedBars) * 100 : 0;

  let msCount = 0;
  let usCount = 0;
  let totalCloseMismatches = 0;
  for (const f of fileSummaries) {
    if (f.source_timestamp_unit === 'MS') msCount++;
    else usCount++;
    totalCloseMismatches += f.close_time_mismatch_count;
  }

  return {
    instrument: options.instrument,
    interval: options.interval,
    interval_us: intervalUs,
    total_bars: totalBars,
    first_start_time_us: firstStartUs,
    last_end_time_us: lastEndUs,
    first_start_utc: firstStartUs !== null ? formatEpochUsUtc(firstStartUs) : null,
    last_end_utc: lastEndUs !== null ? formatEpochUsUtc(lastEndUs) : null,
    expected_bars_in_span: expectedBars,
    missing_bars_total: missingBarsTotal,
    missing_bars_percent: missingPercent,
    gaps,
    zero_volume_count: zeroVolumeIndices.length,
    zero_volume_indices: zeroVolumeIndices,
    zero_trade_count: zeroTradeIndices.length,
    zero_trade_indices: zeroTradeIndices,
    extreme_return_threshold: extremeThreshold,
    extreme_return_count: extremeReturns.length,
    extreme_returns: extremeReturns,
    timestamp_unit_distribution: { MS: msCount, US: usCount },
    files: fileSummaries,
    total_close_time_mismatches: totalCloseMismatches,
    anomaly_bar_indices: anomalies,
    default_exclusion_zone_1500: countExclusionZoneBars(anomalies, totalBars, defaultLookback),
  };
}

/**
 * Formats a concise human-readable text summary of a DataQualityReport.
 */
export function formatDataQualityReportText(report: DataQualityReport): string {
  const lines = [
    `Data Quality Report — ${report.instrument} (${report.interval})`,
    `Range (UTC): ${report.first_start_utc ?? 'N/A'} -> ${report.last_end_utc ?? 'N/A'}`,
    `Total bars: ${report.total_bars} (expected in span: ${report.expected_bars_in_span})`,
    `Gaps: ${report.gaps.length} (missing bars: ${report.missing_bars_total}, ${report.missing_bars_percent.toFixed(4)}%)`,
    `Zero volume bars: ${report.zero_volume_count} | Zero trade_count bars: ${report.zero_trade_count}`,
    `Extreme |log_return| > ${(report.extreme_return_threshold * 100).toFixed(1)}%: ${report.extreme_return_count}`,
    `Timestamp units (files): MS=${report.timestamp_unit_distribution.MS}, US=${report.timestamp_unit_distribution.US}`,
    `close_time mismatches: ${report.total_close_time_mismatches}`,
    `Anomaly bars: ${report.anomaly_bar_indices.length} | Exclusion zone (${report.default_exclusion_zone_1500.lookback} bars): ${report.default_exclusion_zone_1500.excluded_bar_count} (${report.default_exclusion_zone_1500.excluded_percent.toFixed(2)}%)`,
  ];
  return lines.join('\n');
}
