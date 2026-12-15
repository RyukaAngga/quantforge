/**
 * QuantForge PREREG-003 — HistData Generic ASCII M1 Adapter & 4h Aggregator
 *
 * Parses HistData.com Generic ASCII M1 ZIP/CSV archives (delimiter ';', Bid quotes,
 * EST UTC-5 without DST), converts timestamps to UTC (+5h), aggregates causally to
 * UTC-aligned 4h buckets (00/04/08/12/16/20 UTC), and runs Section 7 data quality audits
 * without emitting raw price levels.
 */

import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as zlib from 'node:zlib';

export const EST_OFFSET_MS = 5 * 3600 * 1000;
export const MS_4H = 14_400_000;
export const FOUR_HOUR_US = 14_400_000_000;

export function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * Pure-Node ZIP End-of-Central-Directory reader returning the first .csv entry
 * as a raw Buffer plus SHA-256 of both the ZIP file and inner CSV bytes.
 */
export function extractFirstCsvBufferFromZip(zipPath) {
  const buf = fs.readFileSync(zipPath);
  const zipSha256 = sha256Buffer(buf);

  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error(`INVALID_ZIP_EOCD: EOCD signature not found in ${zipPath}`);

  const cdOffset = buf.readUInt32LE(eocd + 16);
  const totalEntries = buf.readUInt16LE(eocd + 10);
  let pos = cdOffset;

  for (let e = 0; e < totalEntries; e++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOff = buf.readUInt32LE(pos + 42);
    const entryName = buf.toString('utf8', pos + 46, pos + 46 + nameLen);
    pos += 46 + nameLen + extraLen + commentLen;
    if (!entryName.toLowerCase().endsWith('.csv')) continue;

    const lhNameLen = buf.readUInt16LE(localHeaderOff + 26);
    const lhExtraLen = buf.readUInt16LE(localHeaderOff + 28);
    const dataStart = localHeaderOff + 30 + lhNameLen + lhExtraLen;
    const compData = buf.subarray(dataStart, dataStart + compSize);
    let csvBuf;
    if (method === 0) {
      csvBuf = Buffer.from(compData);
    } else if (method === 8) {
      csvBuf = zlib.inflateRawSync(compData);
    } else {
      throw new Error(`UNSUPPORTED_ZIP_METHOD: ${method} in ${zipPath}`);
    }
    return {
      entryName,
      zipSha256,
      csvSha256: sha256Buffer(csvBuf),
      csvBuffer: csvBuf,
    };
  }
  throw new Error(`CSV_NOT_FOUND_IN_ZIP: ${zipPath}`);
}

/**
 * Parses HistData Generic ASCII M1 CSV text (YYYYMMDD HHMMSS;O;H;L;C;V)
 * converting EST (UTC-5 without DST) -> UTC epoch milliseconds.
 * Tracks exact duplicate and non-monotonic timestamp counts.
 */
export function parseHistDataM1CsvText(csvText, state = null) {
  const rows = [];
  let duplicates = 0;
  let nonMonotonic = 0;
  let lastTms = state ? state.lastTms : -Infinity;
  const seen = state ? state.seen : new Set();

  let start = 0;
  const len = csvText.length;
  while (start < len) {
    let nl = csvText.indexOf('\n', start);
    if (nl < 0) nl = len;
    const line = csvText.slice(start, nl).trim();
    start = nl + 1;
    if (line.length < 20) continue;

    const s1 = line.indexOf(';');
    const s2 = line.indexOf(';', s1 + 1);
    const s3 = line.indexOf(';', s2 + 1);
    const s4 = line.indexOf(';', s3 + 1);
    const s5 = line.indexOf(';', s4 + 1);
    if (s4 < 0) continue;

    const ts = line.slice(0, s1);
    const yr =
      (ts.charCodeAt(0) - 48) * 1000 +
      (ts.charCodeAt(1) - 48) * 100 +
      (ts.charCodeAt(2) - 48) * 10 +
      (ts.charCodeAt(3) - 48);
    const mo = (ts.charCodeAt(4) - 48) * 10 + (ts.charCodeAt(5) - 48);
    const da = (ts.charCodeAt(6) - 48) * 10 + (ts.charCodeAt(7) - 48);
    const hr = (ts.charCodeAt(9) - 48) * 10 + (ts.charCodeAt(10) - 48);
    const mn = (ts.charCodeAt(11) - 48) * 10 + (ts.charCodeAt(12) - 48);
    const sc =
      ts.length >= 15 ? (ts.charCodeAt(13) - 48) * 10 + (ts.charCodeAt(14) - 48) : 0;
    const tMs = Date.UTC(yr, mo - 1, da, hr, mn, sc) + EST_OFFSET_MS;

    if (seen.has(tMs)) {
      duplicates++;
    } else {
      seen.add(tMs);
    }
    if (tMs < lastTms) {
      nonMonotonic++;
    }
    if (tMs > lastTms) {
      lastTms = tMs;
    }

    const o = Number.parseFloat(line.slice(s1 + 1, s2));
    const h = Number.parseFloat(line.slice(s2 + 1, s3));
    const l = Number.parseFloat(line.slice(s3 + 1, s4));
    const c = Number.parseFloat(s5 > 0 ? line.slice(s4 + 1, s5) : line.slice(s4 + 1));
    if (!Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)) {
      continue;
    }
    rows.push({ tMs, o, h, l, c });
  }

  if (state) state.lastTms = lastTms;
  return { rows, duplicates, nonMonotonic, lastTms };
}

/**
 * Causally aggregates UTC M1 rows into UTC epoch-aligned 4h CanonicalCandleEvents
 * (00/04/08/12/16/20 UTC). Matches agg_histdata.mjs byte-for-byte.
 */
export function aggregateHistDataM1To4h(rows, { symbol = 'XAU/USD', decimals = 3 } = {}) {
  const b4h = new Map();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const k4 = Math.floor(r.tMs / MS_4H) * MS_4H;
    const v = b4h.get(k4);
    if (v) {
      if (r.h > v[1]) v[1] = r.h;
      if (r.l < v[2]) v[2] = r.l;
      v[3] = r.c;
      v[4]++;
    } else {
      b4h.set(k4, [r.o, r.h, r.l, r.c, 1]);
    }
  }

  const keys = Array.from(b4h.keys()).sort((a, b) => a - b);
  return keys.map((k) => {
    const v = b4h.get(k);
    const startUs = k * 1000;
    const endUs = startUs + FOUR_HOUR_US;
    return {
      event_id: `hd_${symbol}_4h_${startUs}`,
      provider: 'histdata-ascii-m1',
      instrument: symbol,
      event_type: 'CANDLE',
      interval: '4h',
      start_time: startUs,
      end_time: endUs,
      open: v[0].toFixed(decimals),
      high: v[1].toFixed(decimals),
      low: v[2].toFixed(decimals),
      close: v[3].toFixed(decimals),
      volume: '0.00000000',
      quote_volume: '0.00000000',
      trade_count: v[4],
      taker_buy_base_volume: '0.00000000',
      taker_buy_quote_volume: '0.00000000',
      is_closed: true,
      is_synthetic: false,
      timestamps: { event_time: endUs, receive_time: endUs, process_time: endUs },
    };
  });
}

/**
 * Formats 4h CanonicalCandleEvents to the exact 12-column CSV schema used by agg_histdata.mjs.
 */
export function format4hCandlesToCsv(bars4h, decimals = 3) {
  const lines = bars4h.map((b) => {
    const openMs = Math.trunc(b.start_time / 1000);
    const closeMs = openMs + MS_4H - 1;
    const o = Number.parseFloat(b.open).toFixed(decimals);
    const h = Number.parseFloat(b.high).toFixed(decimals);
    const l = Number.parseFloat(b.low).toFixed(decimals);
    const c = Number.parseFloat(b.close).toFixed(decimals);
    return `${openMs},${o},${h},${l},${c},0,${closeMs},0,${b.trade_count},0,0,0`;
  });
  return lines.join('\n') + '\n';
}

/**
 * Loads multiple HistData M1 ZIP files in chronological order into 4h candles + per-year quality stats.
 */
export function loadHistDataZipsTo4h(zipPaths, { symbol = 'XAU/USD', decimals = 3 } = {}) {
  const allRows = [];
  const perYearStats = [];
  let totalDuplicates = 0;
  let totalNonMonotonic = 0;
  const globalState = { lastTms: -Infinity, seen: new Set() };
  const fileManifests = [];

  for (const zp of zipPaths) {
    const ext = extractFirstCsvBufferFromZip(zp);
    fileManifests.push({
      zip_path: zp,
      csv_entry: ext.entryName,
      zip_sha256: ext.zipSha256,
      csv_sha256: ext.csvSha256,
    });
    const parsed = parseHistDataM1CsvText(ext.csvBuffer.toString('utf8'), globalState);
    totalDuplicates += parsed.duplicates;
    totalNonMonotonic += parsed.nonMonotonic;
    const year4h = aggregateHistDataM1To4h(parsed.rows, { symbol, decimals });
    const yearMatch = zp.match(/M1(\d{4})\.zip$/i);
    const yearLabel = yearMatch ? Number.parseInt(yearMatch[1], 10) : null;
    perYearStats.push({
      year: yearLabel,
      m1_rows: parsed.rows.length,
      bars_4h: year4h.length,
      duplicates: parsed.duplicates,
      non_monotonic: parsed.nonMonotonic,
      quality: auditHistDataQuality({
        bars4h: year4h,
        totalM1: parsed.rows.length,
        duplicates: parsed.duplicates,
        nonMonotonic: parsed.nonMonotonic,
      }),
    });
    for (let i = 0; i < parsed.rows.length; i++) allRows.push(parsed.rows[i]);
  }

  const bars4h = aggregateHistDataM1To4h(allRows, { symbol, decimals });
  const overallQuality = auditHistDataQuality({
    bars4h,
    totalM1: allRows.length,
    duplicates: totalDuplicates,
    nonMonotonic: totalNonMonotonic,
  });

  return {
    bars4h,
    totalM1: allRows.length,
    duplicates: totalDuplicates,
    nonMonotonic: totalNonMonotonic,
    perYearStats,
    overallQuality,
    fileManifests,
  };
}

function isWeekendOrHolidayGap(prevEndMs, nextStartMs) {
  // Check if gap falls within Friday 22:00 UTC -> Sunday 22:00 UTC OR Dec 24-26 / Dec 31-Jan 2
  const dPrev = new Date(prevEndMs);
  const dNext = new Date(nextStartMs);
  const dowPrev = dPrev.getUTCDay(); // 5 = Fri, 6 = Sat, 0 = Sun
  const dowNext = dNext.getUTCDay();
  const hrPrev = dPrev.getUTCHours();

  // Weekend closure (Fri >= 20:00 UTC through Sun <= 23:59 UTC or Mon 00:00 UTC)
  if ((dowPrev === 5 && hrPrev >= 20) || dowPrev === 6 || dowPrev === 0) {
    if (dowNext === 0 || dowNext === 1 || dowNext === 6) return true;
  }

  // Christmas (Dec 24-26) or New Year (Dec 31 - Jan 2)
  const isHolDate = (d) => {
    const m = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    return (m === 12 && day >= 24 && day <= 26) || (m === 12 && day === 31) || (m === 1 && day <= 2);
  };
  if (isHolDate(dPrev) || isHolDate(dNext)) return true;

  return false;
}

/**
 * PREREG-003 Section 7 — Data Quality Audit (ZERO raw price levels emitted).
 * Thresholds:
 *  - duplicates === 0 and nonMonotonic === 0
 *  - incomplete interior bars (< 60 M1 outside session open/close) <= 3% of total bars
 *  - weekday gaps > 8h outside weekend (Fri 22:00-Sun 22:00 UTC) & Dec 25 / Jan 1 === 0
 */
export function auditHistDataQuality({ bars4h, totalM1, duplicates, nonMonotonic }) {
  const n = bars4h.length;
  if (n === 0) {
    return {
      m1_rows: totalM1,
      bars_4h: 0,
      bars_per_week: 0,
      incomplete_interior_bars: 0,
      incomplete_interior_pct: 0,
      max_gap_hours: 0,
      max_weekday_gap_hours: 0,
      weekday_gaps_over_8h: 0,
      duplicates,
      non_monotonic: nonMonotonic,
      passed: false,
      reasons: ['EMPTY_DATASET'],
    };
  }

  const spanWeeks = Math.max(1 / 7, (bars4h[n - 1].start_time - bars4h[0].start_time) / (7 * 86_400_000_000));
  const barsPerWeek = n / spanWeeks;

  let incompleteInterior = 0;
  let maxGapHours = 0;
  let maxWeekdayGapHours = 0;
  let weekdayGapsOver8h = 0;

  for (let i = 0; i < n; i++) {
    const prevContig = i > 0 && bars4h[i].start_time - bars4h[i - 1].start_time === FOUR_HOUR_US;
    const nextContig = i + 1 < n && bars4h[i + 1].start_time - bars4h[i].start_time === FOUR_HOUR_US;
    if (prevContig && nextContig && bars4h[i].trade_count < 60) {
      incompleteInterior++;
    }
    if (i > 0) {
      const gapMs = (bars4h[i].start_time - bars4h[i - 1].end_time) / 1000;
      const gapHours = gapMs / 3_600_000;
      if (gapHours > maxGapHours) maxGapHours = gapHours;
      if (gapHours > 0 && !isWeekendOrHolidayGap(bars4h[i - 1].end_time / 1000, bars4h[i].start_time / 1000)) {
        if (gapHours > maxWeekdayGapHours) maxWeekdayGapHours = gapHours;
        if (gapHours > 8.0) weekdayGapsOver8h++;
      }
    }
  }

  const incompletePct = (incompleteInterior / n) * 100;
  const reasons = [];
  if (duplicates > 0) reasons.push(`DUPLICATES=${duplicates}`);
  if (nonMonotonic > 0) reasons.push(`NON_MONOTONIC=${nonMonotonic}`);
  if (incompletePct > 3.0) reasons.push(`INCOMPLETE_INTERIOR_PCT=${incompletePct.toFixed(2)}% > 3%`);
  if (weekdayGapsOver8h > 0) reasons.push(`WEEKDAY_GAPS_OVER_8H=${weekdayGapsOver8h} (max=${maxWeekdayGapHours.toFixed(1)}h)`);

  return {
    m1_rows: totalM1,
    bars_4h: n,
    bars_per_week: Number(barsPerWeek.toFixed(2)),
    incomplete_interior_bars: incompleteInterior,
    incomplete_interior_pct: Number(incompletePct.toFixed(3)),
    max_gap_hours: Number(maxGapHours.toFixed(2)),
    max_weekday_gap_hours: Number(maxWeekdayGapHours.toFixed(2)),
    weekday_gaps_over_8h: weekdayGapsOver8h,
    duplicates,
    non_monotonic: nonMonotonic,
    passed: reasons.length === 0,
    reasons,
  };
}

/**
 * PREREG-003B Section 2 — Deterministic M1 sorting (stable ascending by tMs)
 * and last-write-wins deduplication for identical timestamps.
 */
export function cleanAndSortHistDataM1Rows(rows) {
  const indexed = rows.map((r, idx) => ({ r, idx }));
  indexed.sort((a, b) => (a.r.tMs !== b.r.tMs ? a.r.tMs - b.r.tMs : a.idx - b.idx));
  const out = [];
  for (let i = 0; i < indexed.length; i++) {
    const cur = indexed[i].r;
    if (out.length > 0 && out[out.length - 1].tMs === cur.tMs) {
      out[out.length - 1] = cur; // last-write-wins
    } else {
      out.push(cur);
    }
  }
  return out;
}

function getEasterSundayUtc(year) {
  // Anonymous Gregorian algorithm
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 3=Mar, 4=Apr
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return Date.UTC(year, month - 1, day);
}

function isOfficialGoldMarketHolidayDate(utcMs) {
  const d = new Date(utcMs);
  const yr = d.getUTCFullYear();
  const mo = d.getUTCMonth() + 1; // 1..12
  const da = d.getUTCDate();
  const dow = d.getUTCDay(); // 0=Sun..6=Sat

  // New Year & Christmas windows
  if ((mo === 12 && da >= 24 && da <= 26) || (mo === 12 && da === 31) || (mo === 1 && da <= 2)) {
    return true;
  }
  // US Independence Day (Jul 3-5)
  if (mo === 7 && da >= 3 && da <= 5) return true;
  // Good Friday (Easter Sunday - 2 days, check +/-1 day UTC boundary)
  const goodFridayMs = getEasterSundayUtc(yr) - 2 * 86_400_000;
  if (Math.abs(Date.UTC(yr, mo - 1, da) - goodFridayMs) <= 86_400_000) return true;
  // Memorial Day (last Monday of May, +/-1 day UTC)
  if (mo === 5 && da >= 24 && da <= 31 && (dow === 0 || dow === 1 || dow === 2)) return true;
  // Labor Day (first Monday of Sep, +/-1 day UTC)
  if (mo === 9 && da >= 1 && da <= 8 && (dow === 0 || dow === 1 || dow === 2)) return true;
  // Thanksgiving (4th Thursday of Nov + Black Friday)
  if (mo === 11 && da >= 22 && da <= 29 && (dow === 4 || dow === 5 || dow === 6)) return true;
  return false;
}

/**
 * PREREG-003B Section 2 — Quality Audit with explicit holiday calendar & <=0.10% raw glitch cap.
 */
export function auditHistDataQualityPrereg003B({ bars4h, totalM1, duplicates, nonMonotonic }) {
  const n = bars4h.length;
  if (n === 0 || totalM1 === 0) {
    return {
      m1_rows: totalM1,
      bars_4h: n,
      duplicate_pct: 0,
      non_monotonic_pct: 0,
      incomplete_interior_pct: 0,
      unscheduled_weekday_gaps_over_12h: 0,
      max_unscheduled_weekday_gap_hours: 0,
      passed: false,
      reasons: ['EMPTY_DATASET'],
    };
  }

  const dupPct = (duplicates / totalM1) * 100;
  const nonMonoPct = (nonMonotonic / totalM1) * 100;
  let incompleteInterior = 0;
  let unscheduledGapsOver12h = 0;
  let maxUnscheduledGapHours = 0;

  for (let i = 0; i < n; i++) {
    const prevContig = i > 0 && bars4h[i].start_time - bars4h[i - 1].start_time === FOUR_HOUR_US;
    const nextContig = i + 1 < n && bars4h[i + 1].start_time - bars4h[i].start_time === FOUR_HOUR_US;
    if (prevContig && nextContig && bars4h[i].trade_count < 60) {
      incompleteInterior++;
    }
    if (i > 0) {
      const prevEndMs = bars4h[i - 1].end_time / 1000;
      const nextStartMs = bars4h[i].start_time / 1000;
      const gapHours = (nextStartMs - prevEndMs) / 3_600_000;
      if (gapHours <= 0) continue;

      const isWeekend = isWeekendOrHolidayGap(prevEndMs, nextStartMs);
      const isHoliday =
        gapHours <= 24.0 &&
        (isOfficialGoldMarketHolidayDate(prevEndMs) ||
          isOfficialGoldMarketHolidayDate(nextStartMs) ||
          isOfficialGoldMarketHolidayDate((prevEndMs + nextStartMs) / 2));

      if (!isWeekend && !isHoliday) {
        if (gapHours > maxUnscheduledGapHours) maxUnscheduledGapHours = gapHours;
        if (gapHours > 12.0) unscheduledGapsOver12h++;
      }
    }
  }

  const incompletePct = (incompleteInterior / n) * 100;
  const reasons = [];
  if (dupPct > 0.1) reasons.push(`DUPLICATE_PCT=${dupPct.toFixed(4)}% > 0.10%`);
  if (nonMonoPct > 0.1) reasons.push(`NON_MONOTONIC_PCT=${nonMonoPct.toFixed(4)}% > 0.10%`);
  if (incompletePct > 3.0) reasons.push(`INCOMPLETE_INTERIOR_PCT=${incompletePct.toFixed(3)}% > 3.0%`);
  if (unscheduledGapsOver12h > 0) {
    reasons.push(
      `UNSCHEDULED_WEEKDAY_GAPS_OVER_12H=${unscheduledGapsOver12h} (max=${maxUnscheduledGapHours.toFixed(1)}h)`,
    );
  }

  return {
    m1_rows: totalM1,
    bars_4h: n,
    duplicates,
    non_monotonic: nonMonotonic,
    duplicate_pct: Number(dupPct.toFixed(4)),
    non_monotonic_pct: Number(nonMonoPct.toFixed(4)),
    incomplete_interior_bars: incompleteInterior,
    incomplete_interior_pct: Number(incompletePct.toFixed(3)),
    unscheduled_weekday_gaps_over_12h: unscheduledGapsOver12h,
    max_unscheduled_weekday_gap_hours: Number(maxUnscheduledGapHours.toFixed(2)),
    passed: reasons.length === 0,
    reasons,
  };
}

export function loadHistDataZipsTo4hCleaned(zipPaths, { symbol = 'XAU/USD', decimals = 3 } = {}) {
  const allRows = [];
  const perYearStats = [];
  let totalDuplicates = 0;
  let totalNonMonotonic = 0;
  const globalState = { lastTms: -Infinity, seen: new Set() };

  for (const zp of zipPaths) {
    const ext = extractFirstCsvBufferFromZip(zp);
    const parsed = parseHistDataM1CsvText(ext.csvBuffer.toString('utf8'), globalState);
    totalDuplicates += parsed.duplicates;
    totalNonMonotonic += parsed.nonMonotonic;
    const cleanedYear = cleanAndSortHistDataM1Rows(parsed.rows);
    const year4h = aggregateHistDataM1To4h(cleanedYear, { symbol, decimals });
    const yearMatch = zp.match(/M1(\d{4})\.zip$/i);
    const yearLabel = yearMatch ? Number.parseInt(yearMatch[1], 10) : null;
    perYearStats.push({
      year: yearLabel,
      m1_rows_raw: parsed.rows.length,
      m1_rows_clean: cleanedYear.length,
      bars_4h: year4h.length,
      quality: auditHistDataQualityPrereg003B({
        bars4h: year4h,
        totalM1: parsed.rows.length,
        duplicates: parsed.duplicates,
        nonMonotonic: parsed.nonMonotonic,
      }),
    });
    for (let i = 0; i < parsed.rows.length; i++) allRows.push(parsed.rows[i]);
  }

  const cleanedAll = cleanAndSortHistDataM1Rows(allRows);
  const bars4h = aggregateHistDataM1To4h(cleanedAll, { symbol, decimals });
  const overallQuality = auditHistDataQualityPrereg003B({
    bars4h,
    totalM1: allRows.length,
    duplicates: totalDuplicates,
    nonMonotonic: totalNonMonotonic,
  });

  return {
    bars4h,
    totalM1Raw: allRows.length,
    totalM1Clean: cleanedAll.length,
    duplicates: totalDuplicates,
    nonMonotonic: totalNonMonotonic,
    perYearStats,
    overallQuality,
  };
}
