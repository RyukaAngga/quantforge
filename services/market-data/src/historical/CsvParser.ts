/**
 * High-precision CSV parser for historical market data files.
 * Preserves exact numerical string representations.
 */

export interface ParsedTradeRow {
  timestamp_us: number;
  trade_id: string;
  price: string;
  quantity: string;
  quote_quantity?: string;
  side: 'BUY' | 'SELL' | 'UNKNOWN';
  is_buyer_maker: boolean;
}

export interface ParsedCandleRow {
  start_time_us: number;
  end_time_us: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  quote_volume: string;
  trade_count: number;
}

export function parseTimestampToMicroseconds(raw: string | number): number {
  if (typeof raw === 'number') {
    // If it's seconds (< 1e11), convert to microseconds
    if (raw < 1e11) return Math.floor(raw * 1_000_000);
    // If it's milliseconds (< 1e14), convert to microseconds
    if (raw < 1e14) return Math.floor(raw * 1_000);
    // Already microseconds
    return Math.floor(raw);
  }

  const trimmed = raw.trim();
  const numeric = Number(trimmed);
  if (!Number.isNaN(numeric)) {
    return parseTimestampToMicroseconds(numeric);
  }

  // Parse ISO date string
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) {
    throw new Error(`Invalid date/timestamp string: ${raw}`);
  }
  return ms * 1_000;
}

export function parseTradeCsv(csvContent: string): ParsedTradeRow[] {
  const lines = csvContent.split(/\r?\n/);
  const rows: ParsedTradeRow[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;

    // Check for header
    if (i === 0 && line.toLowerCase().includes('price')) continue;

    const parts = line.split(',').map((p) => p.trim());
    if (parts.length < 4) continue; // Skip malformed rows

    try {
      const timestamp_us = parseTimestampToMicroseconds(parts[0]);
      const trade_id = parts[1] || `trd_${i}`;
      const price = parts[2];
      const quantity = parts[3];
      const quote_quantity = parts[4] || undefined;
      const rawSide = (parts[5] || 'UNKNOWN').toUpperCase();
      const side = rawSide === 'BUY' ? 'BUY' : rawSide === 'SELL' ? 'SELL' : 'UNKNOWN';
      const is_buyer_maker = parts[6] === 'true' || parts[6] === '1';

      if (!/^\d+(\.\d+)?$/.test(price) || !/^\d+(\.\d+)?$/.test(quantity)) {
        continue; // Skip invalid numbers
      }

      rows.push({
        timestamp_us,
        trade_id,
        price,
        quantity,
        quote_quantity,
        side,
        is_buyer_maker,
      });
    } catch {
      // Gracefully skip corrupt row line
      continue;
    }
  }

  return rows;
}

export function parseCandleCsv(csvContent: string, defaultIntervalUs: number = 60_000_000): ParsedCandleRow[] {
  const lines = csvContent.split(/\r?\n/);
  const rows: ParsedCandleRow[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;

    // Check for header
    if (i === 0 && line.toLowerCase().includes('open')) continue;

    const parts = line.split(',').map((p) => p.trim());
    if (parts.length < 6) continue;

    try {
      const start_time_us = parseTimestampToMicroseconds(parts[0]);
      const end_time_us = parts[1] ? parseTimestampToMicroseconds(parts[1]) : start_time_us + defaultIntervalUs;
      const open = parts[2];
      const high = parts[3];
      const low = parts[4];
      const close = parts[5];
      const volume = parts[6] || '0.00000';
      const quote_volume = parts[7] || '0.00';
      const trade_count = parts[8] ? parseInt(parts[8], 10) : 0;

      rows.push({
        start_time_us,
        end_time_us,
        open,
        high,
        low,
        close,
        volume,
        quote_volume,
        trade_count: Number.isNaN(trade_count) ? 0 : trade_count,
      });
    } catch {
      continue;
    }
  }

  return rows;
}
