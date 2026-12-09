/**
 * QuantForge Phase 7 (Bagian 1) — Pure Offline Local Context Intake Adapters.
 *
 * Parses locally stored market context archives into RawContextItem[] with ZERO network calls:
 *  1. parseJsonlContextArchive   — NDJSON / JSONL news & social archives
 *  2. parseEconomicCalendarCsv   — Structured macro economic release CSVs (CPI, NFP, FOMC, BI-Rate)
 *  3. parseRssAtomXml            — Zero-dependency RSS 2.0 & Atom 1.0 XML parser
 */

import type { RawContextItem } from '../types.js';
import { parseUtcTimestampToUs } from './UtcTimestampParser.js';

/** Default conservative ingestion latency buffers when available_utc is omitted. */
export const DEFAULT_JSONL_AVAILABILITY_LAG_US = 120_000_000; // +2 minutes
export const DEFAULT_CALENDAR_AVAILABILITY_LAG_US = 5_000_000; // +5 seconds
export const DEFAULT_RSS_AVAILABILITY_LAG_US = 60_000_000; // +1 minute

export interface LocalAdapterOptions {
  /** Default ingestion lag added to published_timestamp_us when available_timestamp_us is omitted. */
  readonly default_availability_lag_us?: number;
  /** Fallback source identifier (required for RSS/Atom XML when feed lacks explicit source). */
  readonly default_source?: string;
}

function assertNonNegativeLag(lagUs: number): number {
  if (!Number.isSafeInteger(lagUs) || lagUs < 0) {
    throw new Error(
      `INVALID_AVAILABILITY_LAG: default_availability_lag_us must be an integer >= 0 (received: ${String(lagUs)})`,
    );
  }
  return lagUs;
}

/**
 * 1. Parses a local NDJSON / JSONL archive of news, policy speeches, or social records.
 */
export function parseJsonlContextArchive(
  jsonlText: string,
  options?: LocalAdapterOptions,
): readonly RawContextItem[] {
  const defaultLag = assertNonNegativeLag(
    options?.default_availability_lag_us ?? DEFAULT_JSONL_AVAILABILITY_LAG_US,
  );
  const lines = jsonlText.split(/\r?\n/);
  const items: RawContextItem[] = [];

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const trimmed = lines[lineIdx].trim();
    if (trimmed.length === 0) continue;

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      throw new Error(`INVALID_JSONL_LINE: malformed JSON at line ${lineIdx + 1}`);
    }

    const source =
      typeof parsed.source === 'string' && parsed.source.trim().length > 0
        ? parsed.source.trim()
        : options?.default_source ?? '';
    if (source.length === 0) {
      throw new Error(`INVALID_JSONL_LINE: missing "source" at line ${lineIdx + 1}`);
    }

    const title = typeof parsed.title === 'string' ? parsed.title.trim() : '';
    if (title.length === 0) {
      throw new Error(`INVALID_JSONL_LINE: missing "title" at line ${lineIdx + 1}`);
    }

    const pubRaw = parsed.published_timestamp_us ?? parsed.published_utc;
    if (pubRaw === undefined || pubRaw === null) {
      throw new Error(
        `INVALID_JSONL_LINE: missing published_timestamp_us / published_utc at line ${lineIdx + 1}`,
      );
    }
    const publishedUs = parseUtcTimestampToUs(pubRaw as string | number);

    const availRaw = parsed.available_timestamp_us ?? parsed.available_utc;
    const availableUs =
      availRaw !== undefined && availRaw !== null
        ? parseUtcTimestampToUs(availRaw as string | number)
        : publishedUs + defaultLag;

    if (availableUs < publishedUs) {
      throw new Error(
        `INVALID_CONTEXT_TIMESTAMP_CAUSALITY: line ${lineIdx + 1} available (${availableUs}) < published (${publishedUs})`,
      );
    }

    items.push({
      external_id: typeof parsed.external_id === 'string' ? parsed.external_id : undefined,
      source,
      title,
      body: typeof parsed.body === 'string' ? parsed.body : undefined,
      published_timestamp_us: publishedUs,
      available_timestamp_us: availableUs,
      explicit_symbols: Array.isArray(parsed.explicit_symbols)
        ? parsed.explicit_symbols.filter((s): s is string => typeof s === 'string')
        : undefined,
    });
  }

  return items;
}

function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

/**
 * 2. Parses a local Economic Calendar CSV into RawContextItems with structured MacroReleaseData.
 * Expected columns:
 *   published_utc,available_utc,source,country,indicator_name,actual,forecast,previous,higher_is_hawkish
 */
export function parseEconomicCalendarCsv(
  csvText: string,
  options?: LocalAdapterOptions,
): readonly RawContextItem[] {
  const defaultLag = assertNonNegativeLag(
    options?.default_availability_lag_us ?? DEFAULT_CALENDAR_AVAILABILITY_LAG_US,
  );
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return [];

  const header = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const colIdx = (name: string): number => header.indexOf(name);

  const iPub = colIdx('published_utc');
  const iAvail = colIdx('available_utc');
  const iSource = colIdx('source');
  const iCountry = colIdx('country');
  const iName = colIdx('indicator_name');
  const iActual = colIdx('actual');
  const iForecast = colIdx('forecast');
  const iPrev = colIdx('previous');
  const iHawk = colIdx('higher_is_hawkish');

  if (iPub === -1 || iName === -1 || iActual === -1 || iForecast === -1) {
    throw new Error(
      'INVALID_CALENDAR_CSV: required columns are published_utc, indicator_name, actual, forecast',
    );
  }

  const items: RawContextItem[] = [];
  for (let r = 1; r < lines.length; r++) {
    const cols = splitCsvLine(lines[r]);
    const publishedUs = parseUtcTimestampToUs(cols[iPub] ?? '');
    const availCell = iAvail >= 0 ? cols[iAvail] : '';
    const availableUs =
      availCell && availCell.length > 0
        ? parseUtcTimestampToUs(availCell)
        : publishedUs + defaultLag;

    if (availableUs < publishedUs) {
      throw new Error(
        `INVALID_CONTEXT_TIMESTAMP_CAUSALITY: calendar row ${r + 1} available (${availableUs}) < published (${publishedUs})`,
      );
    }

    const country = (iCountry >= 0 && cols[iCountry] ? cols[iCountry] : 'US').toUpperCase();
    const indicatorName = (cols[iName] ?? '').trim();
    if (indicatorName.length === 0) {
      throw new Error(`INVALID_CALENDAR_CSV: missing indicator_name at row ${r + 1}`);
    }
    const actualRaw = (cols[iActual] ?? '').trim();
    const forecastRaw = (cols[iForecast] ?? '').trim();
    if (actualRaw.length === 0 || forecastRaw.length === 0) {
      throw new Error(`INVALID_CALENDAR_CSV: blank actual/forecast cell at row ${r + 1}`);
    }
    const actual = Number(actualRaw);
    const forecast = Number(forecastRaw);
    const prevRaw = iPrev >= 0 ? (cols[iPrev] ?? '').trim() : '';
    const previous = prevRaw.length > 0 ? Number(prevRaw) : null;
    if (previous !== null && !Number.isFinite(previous)) {
      throw new Error(`INVALID_CALENDAR_CSV: non-finite previous value "${prevRaw}" at row ${r + 1}`);
    }
    const higherIsHawkish =
      iHawk >= 0 && cols[iHawk] ? cols[iHawk].toLowerCase() !== 'false' : true;
    const source =
      iSource >= 0 && cols[iSource]
        ? cols[iSource]
        : options?.default_source ?? (country === 'ID' ? 'bps' : 'bls');

    if (!Number.isFinite(actual) || !Number.isFinite(forecast)) {
      throw new Error(`INVALID_CALENDAR_CSV: non-finite actual/forecast at row ${r + 1}`);
    }

    const comparison =
      actual > forecast
        ? higherIsHawkish
          ? 'hotter than expected'
          : 'cooler than expected'
        : actual < forecast
          ? higherIsHawkish
            ? 'cooler than expected'
            : 'hotter than expected'
          : 'in line with forecast';

    const title = `${country} ${indicatorName} ${comparison} (${actual} vs ${forecast} forecast)`;

    items.push({
      external_id: `cal-${country}-${indicatorName.toLowerCase().replace(/\s+/g, '_')}-${publishedUs}`,
      source,
      title,
      body: `Macro release ${country} ${indicatorName}: actual=${actual}, forecast=${forecast}, previous=${previous ?? 'n/a'}`,
      published_timestamp_us: publishedUs,
      available_timestamp_us: availableUs,
      macro_release: {
        indicator_name: indicatorName,
        country,
        actual,
        forecast,
        previous,
        higher_is_hawkish: higherIsHawkish,
      },
    });
  }

  return items;
}

function decodeXmlEntities(text: string): string {
  // Strip real XML/HTML tags (starting with a letter or '/') BEFORE decoding &lt;/&gt; comparisons (e.g., "CPI < 3%"),
  // and decode &amp; LAST to prevent double-unescaping.
  return text
    .replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, '$1')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<\/?[a-zA-Z][^>]*>/g, ' ')
    .replace(/&lt;\/?[a-zA-Z][^&]*?&gt;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractXmlTag(block: string, tagName: string): string | null {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const match = re.exec(block);
  return match ? decodeXmlEntities(match[1]) : null;
}

/**
 * 3. Pure zero-dependency local RSS 2.0 & Atom 1.0 XML parser.
 */
export function parseRssAtomXml(
  xmlText: string,
  options: LocalAdapterOptions & { readonly default_source: string },
): readonly RawContextItem[] {
  if (!options.default_source || options.default_source.trim().length === 0) {
    throw new Error('INVALID_RSS_OPTIONS: default_source must be a non-empty string');
  }
  const lagUs = assertNonNegativeLag(
    options.default_availability_lag_us ?? DEFAULT_RSS_AVAILABILITY_LAG_US,
  );

  const items: RawContextItem[] = [];
  const itemRegex = /<(?:item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/(?:item|entry)>/gi;
  let match: RegExpExecArray | null;

  while ((match = itemRegex.exec(xmlText)) !== null) {
    const block = match[1];
    const title = extractXmlTag(block, 'title');
    if (!title || title.length === 0) continue;

    const body =
      extractXmlTag(block, 'description') ??
      extractXmlTag(block, 'summary') ??
      extractXmlTag(block, 'content') ??
      '';

    const dateStr =
      extractXmlTag(block, 'pubDate') ??
      extractXmlTag(block, 'published') ??
      extractXmlTag(block, 'updated');
    if (!dateStr) {
      throw new Error(`INVALID_RSS_ITEM: missing pubDate/published/updated for title "${title}"`);
    }

    const publishedUs = parseUtcTimestampToUs(dateStr);
    const availableUs = publishedUs + lagUs;
    const guid =
      extractXmlTag(block, 'guid') ??
      extractXmlTag(block, 'id') ??
      extractXmlTag(block, 'link') ??
      undefined;

    items.push({
      external_id: guid,
      source: options.default_source,
      title,
      body,
      published_timestamp_us: publishedUs,
      available_timestamp_us: availableUs,
    });
  }

  return items;
}
