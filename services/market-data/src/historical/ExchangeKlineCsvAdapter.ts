import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import { compareIdentifier } from './CanonicalHashUtils.js';
import {
  buildDataQualityReport,
  formatDataQualityReportText,
  type DataQualityReport,
  type FileQualitySummary,
  type TimestampSourceUnit,
} from './DataQualityReport.js';
import {
  DATASET_MANIFEST_SCHEMA_VERSION,
  IGNORED_KLINE_COLUMNS,
  IGNORED_KLINE_COLUMNS_WITH_FLOW,
  type DatasetFileManifestEntry,
  type DatasetManifest,
} from './DatasetManifest.js';
import {
  readHoldoutLock,
  assertHoldoutFileAllowed,
  assertHoldoutCandleAllowed,
  type HoldoutLockFile,
  type HoldoutLockStatus,
} from './HoldoutSeal.js';

/** Repository-standard pair symbol convention (matches MockMarketDataProvider.ts:50 & event-schema/base.ts:24). */
export const DEFAULT_KLINE_INSTRUMENT = 'BTC/USDT' as const;

export interface ExchangeKlineCsvAdapterOptions {
  /** Standardized instrument pair symbol (default: 'BTC/USDT' per repository convention). */
  readonly instrument?: string;
  readonly interval?: string;
  readonly intervalUs?: number;
  readonly providerName?: string;
  /** Default matches e.g. BTCUSDT-1m-2024-06.csv */
  readonly filePattern?: RegExp;
  /** Optional path to holdout_lock.json; enforces seal BEFORE reading files and per candle */
  readonly holdoutLockPath?: string;
  /** Threshold fraction for close_time mismatch abort (default: 0.01 = 1%) */
  readonly maxCloseTimeMismatchFraction?: number;
  /** Threshold for extreme per-bar |log_return| reporting (default: 0.05 = 5%) */
  readonly extremeReturnThreshold?: number;
  /** Optional stream factory override (defaults to `fs.createReadStream`; primarily for zero-byte read audit spies). */
  readonly readStreamFactory?: (
    filePath: string,
    options?: { highWaterMark?: number },
  ) => fs.ReadStream;
  /** Phase 5.3 / PREREG-002 opt-in: parse columns 9-10 into taker_buy_base_volume & taker_buy_quote_volume (default false for 5.2a/PREREG-001 backward compatibility). */
  readonly includeTakerBuyVolume?: boolean;
}

export interface ExchangeKlineLoadResult {
  readonly candles: CanonicalCandleEvent[];
  readonly manifest: DatasetManifest;
  readonly qualityReport: DataQualityReport;
  readonly qualityReportText: string;
  readonly holdoutStatus: HoldoutLockStatus | 'NO_LOCK';
}

const DEFAULT_INTERVAL_US_MAP: Readonly<Record<string, number>> = {
  '1s': 1_000_000,
  '5s': 5_000_000,
  '1m': 60_000_000,
  '3m': 180_000_000,
  '5m': 300_000_000,
  '15m': 900_000_000,
  '30m': 1_800_000_000,
  '1h': 3_600_000_000,
  '4h': 14_400_000_000,
  '1d': 86_400_000_000,
};

const DEFAULT_FILE_PATTERN = /^[A-Z0-9]+-[0-9]+[smhd]-\d{4}-\d{2}\.csv$/;
const UNSIGNED_INT_RE = /^\d+$/;
const STRICT_DECIMAL_RE = /^-?\d+(\.\d+)?$/;
const EXPECTED_COLUMN_COUNT = 12;

function detectTimestampUnit(rawDigits: string, filename: string, lineNum: number): TimestampSourceUnit {
  if (!UNSIGNED_INT_RE.test(rawDigits)) {
    throw new Error(
      `INVALID_NUMERIC_VALUE: non-integer timestamp "${rawDigits}" at ${filename}:${lineNum}`,
    );
  }
  const num = Number(rawDigits);
  if (!Number.isSafeInteger(num)) {
    throw new Error(
      `UNSUPPORTED_TIMESTAMP_UNIT: timestamp "${rawDigits}" is not a safe integer at ${filename}:${lineNum}`,
    );
  }
  if (rawDigits.length === 13 && num >= 1e12 && num < 1e14) {
    return 'MS';
  }
  if (rawDigits.length === 16 && num >= 1e15 && num < 1e17) {
    return 'US';
  }
  throw new Error(
    `UNSUPPORTED_TIMESTAMP_UNIT: expected 13-digit MS or 16-digit US timestamp (received "${rawDigits}", ${rawDigits.length} digits) at ${filename}:${lineNum}`,
  );
}

function parseStrictDecimal(raw: string, field: string, filename: string, lineNum: number): number {
  if (!STRICT_DECIMAL_RE.test(raw)) {
    throw new Error(
      `INVALID_NUMERIC_VALUE: field "${field}" has invalid numeric literal "${raw}" at ${filename}:${lineNum}`,
    );
  }
  const val = Number.parseFloat(raw);
  if (!Number.isFinite(val)) {
    throw new Error(
      `INVALID_NUMERIC_VALUE: field "${field}" is non-finite ("${raw}") at ${filename}:${lineNum}`,
    );
  }
  return val;
}

/**
 * ExchangeKlineCsvAdapter — Phase 5.2a Streaming Binance Spot 12-Column Kline CSV Loader.
 *
 * Strictly separate from legacy `parseCandleCsv` / `HistoricalFileMarketDataProvider`.
 * Follows CanonicalCandleEvent timestamp convention from
 * `services/market-data/src/historical/HistoricalFileProvider.ts:103-128`:
 *   - `start_time` = open_time converted to UTC microseconds
 *   - `end_time`   = `start_time + interval_us` (NOT raw `close_time` which is open + interval - 1)
 *   - `timestamps.event_time`   = `end_time`
 *   - `timestamps.receive_time` = `end_time + 200`
 *   - `timestamps.process_time` = `receive_time + 100`
 *   - `is_closed = true`, `is_synthetic = false`
 *
 * Single-pass streaming I/O: hashes raw file bytes and parses lines incrementally without ever
 * holding an entire CSV string in memory.
 */
export class ExchangeKlineCsvAdapter {
  private readonly instrument: string;
  private readonly interval: string;
  private readonly intervalUs: number;
  private readonly providerName: string;
  private readonly filePattern: RegExp;
  private readonly holdoutLockPath?: string;
  private readonly maxCloseTimeMismatchFraction: number;
  private readonly extremeReturnThreshold: number;
  private readonly includeTakerBuyVolume: boolean;
  private readonly readStreamFactory: (
    filePath: string,
    options?: { highWaterMark?: number },
  ) => fs.ReadStream;

  constructor(options: ExchangeKlineCsvAdapterOptions = {}) {
    this.instrument = options.instrument ?? DEFAULT_KLINE_INSTRUMENT;
    this.interval = options.interval ?? '1m';
    const resolvedUs = options.intervalUs ?? DEFAULT_INTERVAL_US_MAP[this.interval];
    if (!resolvedUs || !Number.isSafeInteger(resolvedUs) || resolvedUs <= 0 || resolvedUs % 1000 !== 0) {
      throw new Error(
        `INVALID_INTERVAL: unsupported or invalid interval "${this.interval}" (intervalUs=${String(resolvedUs)})`,
      );
    }
    this.intervalUs = resolvedUs;
    this.providerName = options.providerName ?? 'exchange_kline_csv';
    this.filePattern = options.filePattern ?? DEFAULT_FILE_PATTERN;
    this.holdoutLockPath = options.holdoutLockPath;
    this.maxCloseTimeMismatchFraction = options.maxCloseTimeMismatchFraction ?? 0.01;
    this.extremeReturnThreshold = options.extremeReturnThreshold ?? 0.05;
    this.includeTakerBuyVolume = options.includeTakerBuyVolume ?? false;
    this.readStreamFactory = options.readStreamFactory ?? fs.createReadStream;
  }

  /**
   * Discovers matching monthly kline CSV files in `dirPath`, sorts by UTF-16 filename order,
   * and streams them into validated `CanonicalCandleEvent[]` + manifest + quality report.
   */
  async loadDirectory(dirPath: string): Promise<ExchangeKlineLoadResult> {
    const entries = await fsp.readdir(dirPath, { withFileTypes: true });
    const matchedNames = entries
      .filter((e) => e.isFile() && this.filePattern.test(e.name))
      .map((e) => e.name)
      .sort(compareIdentifier);

    if (matchedNames.length === 0) {
      throw new Error(
        `EMPTY_DATA_DIRECTORY: no CSV files matching ${String(this.filePattern)} found in "${dirPath}"`,
      );
    }

    const fullPaths = matchedNames.map((name) => path.join(dirPath, name));
    return this.loadFiles(fullPaths);
  }

  /**
   * Streams an explicit list of kline CSV files ordered deterministically by UTF-16 basename.
   */
  async loadFiles(filePaths: readonly string[]): Promise<ExchangeKlineLoadResult> {
    if (filePaths.length === 0) {
      throw new Error('EMPTY_FILE_LIST: at least one CSV file path is required');
    }

    let lock: HoldoutLockFile | null = null;
    if (this.holdoutLockPath !== undefined) {
      lock = await readHoldoutLock(this.holdoutLockPath);
    }

    const sortedPaths = [...filePaths].sort((a, b) =>
      compareIdentifier(path.basename(a), path.basename(b)),
    );

    // Enforce hold-out file seal BEFORE opening ANY file descriptor
    if (lock !== null) {
      for (const fp of sortedPaths) {
        assertHoldoutFileAllowed(lock, fp);
      }
    }

    const candles: CanonicalCandleEvent[] = [];
    const fileManifestEntries: DatasetFileManifestEntry[] = [];
    const fileQualitySummaries: FileQualitySummary[] = [];
    const combinedRawHash = createHash('sha256');
    let prevStartTimeUs: number | null = null;

    for (const fp of sortedPaths) {
      const result = await this._streamSingleFile(fp, lock, combinedRawHash, candles, prevStartTimeUs);
      prevStartTimeUs = result.lastStartTimeUs ?? prevStartTimeUs;
      fileManifestEntries.push(result.manifestEntry);
      fileQualitySummaries.push(result.qualitySummary);
    }

    const datasetIdentityRaw = combinedRawHash.digest('hex');

    const manifest: DatasetManifest = {
      manifest_schema_version: DATASET_MANIFEST_SCHEMA_VERSION,
      instrument: this.instrument,
      interval: this.interval,
      interval_us: this.intervalUs,
      ignored_columns: this.includeTakerBuyVolume
        ? IGNORED_KLINE_COLUMNS_WITH_FLOW
        : IGNORED_KLINE_COLUMNS,
      files: fileManifestEntries,
      dataset_identity_raw: datasetIdentityRaw,
    };

    const qualityReport = buildDataQualityReport(candles, fileQualitySummaries, {
      instrument: this.instrument,
      interval: this.interval,
      interval_us: this.intervalUs,
      extreme_return_threshold: this.extremeReturnThreshold,
    });

    return {
      candles,
      manifest,
      qualityReport,
      qualityReportText: formatDataQualityReportText(qualityReport),
      holdoutStatus: lock !== null ? lock.status : 'NO_LOCK',
    };
  }

  private async _streamSingleFile(
    filePath: string,
    lock: HoldoutLockFile | null,
    combinedRawHash: ReturnType<typeof createHash>,
    candlesOut: CanonicalCandleEvent[],
    initialPrevStartTimeUs: number | null,
  ): Promise<{
    manifestEntry: DatasetFileManifestEntry;
    qualitySummary: FileQualitySummary;
    lastStartTimeUs: number | null;
  }> {
    const filename = path.basename(filePath);
    const fileHash = createHash('sha256');
    let byteLength = 0;

    let fileUnit: TimestampSourceUnit | null = null;
    let headerPresent = false;
    let sawFirstNonEmpty = false;
    let lineNum = 0;
    let rowCount = 0;
    let firstStartUs: number | null = null;
    let lastStartUs: number | null = null;
    let prevStartUs = initialPrevStartTimeUs;
    let closeTimeMismatchCount = 0;

    const intervalMs = this.intervalUs / 1000;

    const processLine = (rawLine: string): void => {
      lineNum++;
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1).trim() : rawLine.trim();
      if (line.length === 0) return;

      const parts = line.split(',');
      if (!sawFirstNonEmpty) {
        sawFirstNonEmpty = true;
        // Strip optional UTF-8 BOM on very first token before header check
        const firstToken = parts[0].replace(/^\uFEFF/, '').trim();
        parts[0] = firstToken;
        if (!UNSIGNED_INT_RE.test(firstToken) && /^[a-zA-Z_]/.test(firstToken)) {
          headerPresent = true;
          return;
        }
      }

      if (parts.length !== EXPECTED_COLUMN_COUNT) {
        throw new Error(
          `INVALID_COLUMN_COUNT: expected ${EXPECTED_COLUMN_COUNT} columns, received ${parts.length} at ${filename}:${lineNum}`,
        );
      }

      const openTimeStr = parts[0].trim();
      const openStr = parts[1].trim();
      const highStr = parts[2].trim();
      const lowStr = parts[3].trim();
      const closeStr = parts[4].trim();
      const volStr = parts[5].trim();
      const closeTimeStr = parts[6].trim();
      const quoteVolStr = parts[7].trim();
      const tradeCountStr = parts[8].trim();
      const takerBuyBaseStr = parts[9].trim();
      const takerBuyQuoteStr = parts[10].trim();
      const ignoreStr = parts[11].trim();

      // Detect and enforce single timestamp unit per file from contents
      const rowUnit = detectTimestampUnit(openTimeStr, filename, lineNum);
      if (fileUnit === null) {
        fileUnit = rowUnit;
      } else if (rowUnit !== fileUnit) {
        throw new Error(
          `MIXED_TIMESTAMP_UNIT_IN_FILE: file "${filename}" started with ${fileUnit} but line ${lineNum} has ${rowUnit} ("${openTimeStr}")`,
        );
      }

      const rawOpenTime = Number(openTimeStr);
      const startTimeUs = fileUnit === 'MS' ? rawOpenTime * 1000 : rawOpenTime;
      const endTimeUs = startTimeUs + this.intervalUs;
      if (!Number.isSafeInteger(startTimeUs) || !Number.isSafeInteger(endTimeUs)) {
        throw new Error(
          `UNSUPPORTED_TIMESTAMP_UNIT: microsecond conversion overflows safe integer at ${filename}:${lineNum}`,
        );
      }

      // Validate raw close_time (strict integer; count mismatches vs open_time + interval - 1)
      if (!UNSIGNED_INT_RE.test(closeTimeStr)) {
        throw new Error(
          `INVALID_NUMERIC_VALUE: non-integer close_time "${closeTimeStr}" at ${filename}:${lineNum}`,
        );
      }
      const rawCloseTime = Number(closeTimeStr);
      const expectedRawCloseTime = rawOpenTime + (fileUnit === 'MS' ? intervalMs : this.intervalUs) - 1;
      if (rawCloseTime !== expectedRawCloseTime) {
        closeTimeMismatchCount++;
      }

      // Strict monotonicity & duplicate check (within-file & cross-file)
      if (prevStartUs !== null) {
        if (startTimeUs === prevStartUs) {
          throw new Error(
            `DUPLICATE_TIMESTAMP: duplicate open_time ${startTimeUs} us at ${filename}:${lineNum}`,
          );
        }
        if (startTimeUs < prevStartUs) {
          throw new Error(
            `NON_MONOTONIC_TIMESTAMP: open_time ${startTimeUs} us < previous ${prevStartUs} us at ${filename}:${lineNum}`,
          );
        }
      }

      // Enforce hold-out timestamp seal per candle BEFORE storing
      if (lock !== null) {
        assertHoldoutCandleAllowed(lock, startTimeUs);
      }

      // Strict numeric checks across all columns (no silent continue)
      const open = parseStrictDecimal(openStr, 'open', filename, lineNum);
      const high = parseStrictDecimal(highStr, 'high', filename, lineNum);
      const low = parseStrictDecimal(lowStr, 'low', filename, lineNum);
      const close = parseStrictDecimal(closeStr, 'close', filename, lineNum);
      const volume = parseStrictDecimal(volStr, 'volume', filename, lineNum);
      const quoteVolume = parseStrictDecimal(quoteVolStr, 'quote_asset_volume', filename, lineNum);
      if (!UNSIGNED_INT_RE.test(tradeCountStr)) {
        throw new Error(
          `INVALID_NUMERIC_VALUE: field "number_of_trades" must be a non-negative integer (received "${tradeCountStr}") at ${filename}:${lineNum}`,
        );
      }
      const tradeCount = Number.parseInt(tradeCountStr, 10);
      const takerBuyBase = parseStrictDecimal(takerBuyBaseStr, 'taker_buy_base_asset_volume', filename, lineNum);
      const takerBuyQuote = parseStrictDecimal(takerBuyQuoteStr, 'taker_buy_quote_asset_volume', filename, lineNum);
      parseStrictDecimal(ignoreStr, 'ignore', filename, lineNum);

      // Price positivity
      if (open <= 0 || high <= 0 || low <= 0 || close <= 0) {
        throw new Error(
          `INVALID_PRICE: prices must be strictly positive (O=${openStr},H=${highStr},L=${lowStr},C=${closeStr}) at ${filename}:${lineNum}`,
        );
      }

      // OHLC invariant: low <= min(open, close) <= max(open, close) <= high
      const bodyMin = Math.min(open, close);
      const bodyMax = Math.max(open, close);
      if (low > bodyMin || high < bodyMax || low > high) {
        throw new Error(
          `INVALID_OHLC_INVARIANT: expected low <= min(O,C) <= max(O,C) <= high (O=${openStr},H=${highStr},L=${lowStr},C=${closeStr}) at ${filename}:${lineNum}`,
        );
      }

      // Volume non-negativity
      if (volume < 0 || quoteVolume < 0) {
        throw new Error(
          `INVALID_VOLUME: volume and quote_volume must be >= 0 (vol=${volStr}, quoteVol=${quoteVolStr}) at ${filename}:${lineNum}`,
        );
      }

      if (this.includeTakerBuyVolume) {
        if (
          takerBuyBase < 0 ||
          takerBuyQuote < 0 ||
          takerBuyBase > volume * (1 + 1e-9) ||
          takerBuyQuote > quoteVolume * (1 + 1e-9)
        ) {
          throw new Error(
            `INVALID_TAKER_BUY_VOLUME: taker buy volume out of bounds [0, total] (takerBuyBase=${takerBuyBaseStr}, vol=${volStr}) at ${filename}:${lineNum}`,
          );
        }
      }

      // CanonicalCandleEvent mapping (matches HistoricalFileProvider.ts:103-128)
      const receiveTime = endTimeUs + 200;
      const processTime = receiveTime + 100;
      candlesOut.push({
        event_id: `kline_${this.instrument}_${this.interval}_${startTimeUs}`,
        provider: this.providerName,
        instrument: this.instrument,
        event_type: 'CANDLE',
        timestamps: {
          event_time: endTimeUs,
          receive_time: receiveTime,
          process_time: processTime,
        },
        is_synthetic: false,
        interval: this.interval,
        start_time: startTimeUs,
        end_time: endTimeUs,
        open: openStr,
        high: highStr,
        low: lowStr,
        close: closeStr,
        volume: volStr,
        quote_volume: quoteVolStr,
        trade_count: tradeCount,
        is_closed: true,
        ...(this.includeTakerBuyVolume
          ? {
              taker_buy_base_volume: takerBuyBaseStr,
              taker_buy_quote_volume: takerBuyQuoteStr,
            }
          : {}),
      });

      if (firstStartUs === null) firstStartUs = startTimeUs;
      lastStartUs = startTimeUs;
      prevStartUs = startTimeUs;
      rowCount++;
    };

    const decoder = new StringDecoder('utf8');
    let remainder = '';
    const stream = this.readStreamFactory(filePath, { highWaterMark: 256 * 1024 });

    for await (const chunk of stream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      byteLength += buf.byteLength;
      fileHash.update(buf);
      combinedRawHash.update(buf);

      const text = remainder + decoder.write(buf);
      let startIdx = 0;
      let nlIdx = text.indexOf('\n', startIdx);
      while (nlIdx !== -1) {
        processLine(text.slice(startIdx, nlIdx));
        startIdx = nlIdx + 1;
        nlIdx = text.indexOf('\n', startIdx);
      }
      remainder = text.slice(startIdx);
    }

    const tail = remainder + decoder.end();
    if (tail.length > 0) {
      processLine(tail);
    }

    if (rowCount === 0 || fileUnit === null) {
      throw new Error(`EMPTY_DATA_FILE: file "${filename}" contains zero valid data rows`);
    }

    const mismatchFraction = closeTimeMismatchCount / rowCount;
    if (mismatchFraction >= this.maxCloseTimeMismatchFraction) {
      throw new Error(
        `INCONSISTENT_CLOSE_TIME: file "${filename}" has ${closeTimeMismatchCount}/${rowCount} (${(mismatchFraction * 100).toFixed(2)}%) close_time mismatches (>= ${(this.maxCloseTimeMismatchFraction * 100).toFixed(2)}% threshold)`,
      );
    }

    const sha256Raw = fileHash.digest('hex');

    return {
      manifestEntry: {
        filename,
        byte_length: byteLength,
        sha256_raw: sha256Raw,
        source_timestamp_unit: fileUnit,
        header_present: headerPresent,
        row_count: rowCount,
        first_start_time_us: firstStartUs,
        last_start_time_us: lastStartUs,
        close_time_mismatch_count: closeTimeMismatchCount,
        ignored_columns: this.includeTakerBuyVolume
          ? IGNORED_KLINE_COLUMNS_WITH_FLOW
          : IGNORED_KLINE_COLUMNS,
      },
      qualitySummary: {
        filename,
        row_count: rowCount,
        source_timestamp_unit: fileUnit,
        header_present: headerPresent,
        close_time_mismatch_count: closeTimeMismatchCount,
      },
      lastStartTimeUs: lastStartUs,
    };
  }
}
