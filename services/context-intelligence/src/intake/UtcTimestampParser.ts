/**
 * QuantForge Phase 7 (Bagian 1) — Pure Integer UTC Timestamp Parser.
 *
 * Parses ISO-8601 and RFC-2822 timestamps into exact UTC microseconds using Howard Hinnant's
 * exact Gregorian days-from-civil integer arithmetic — ZERO wall-clock or Date object usage!
 */

const SECOND_US = 1_000_000;
const MINUTE_US = 60 * SECOND_US;
const HOUR_US = 60 * MINUTE_US;
const DAY_US = 24 * HOUR_US;

const RFC2822_MONTHS: Readonly<Record<string, number>> = Object.freeze({
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
});

const TZ_OFFSET_MINUTES: Readonly<Record<string, number>> = Object.freeze({
  UTC: 0,
  GMT: 0,
  Z: 0,
  EST: -300,
  EDT: -240,
  CST: -360,
  CDT: -300,
  WIB: 420,
  WITA: 480,
  WIT: 540,
});

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
  return 31;
}

/** Howard Hinnant civil-to-days relative to 1970-01-01 (exact proleptic Gregorian). */
export function civilToUnixDays(year: number, month: number, day: number): number {
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    throw new Error(`INVALID_UTC_DATE: invalid calendar date ${year}-${month}-${day}`);
  }
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400; // [0, 399]
  const mPrime = month > 2 ? month - 3 : month + 9; // [0, 11]
  const doy = Math.floor((153 * mPrime + 2) / 5) + day - 1; // [0, 365]
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy; // [0, 146096]
  return era * 146097 + doe - 719468;
}

export function buildUtcMicroseconds(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  microsecond = 0,
  tzOffsetMinutes = 0,
): number {
  if (
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59 ||
    microsecond < 0 ||
    microsecond >= SECOND_US
  ) {
    throw new Error(
      `INVALID_UTC_TIME: invalid time ${hour}:${minute}:${second}.${microsecond}`,
    );
  }
  const days = civilToUnixDays(year, month, day);
  const us =
    days * DAY_US +
    hour * HOUR_US +
    minute * MINUTE_US +
    second * SECOND_US +
    microsecond -
    tzOffsetMinutes * MINUTE_US;
  if (!Number.isSafeInteger(us) || us < 0) {
    throw new Error(`INVALID_UTC_TIMESTAMP: out of safe non-negative range (${us})`);
  }
  return us;
}

function parseNumericTzOffset(sign: string, hh: string, mm: string): number {
  const h = Number(hh);
  const m = Number(mm);
  if (h > 23 || m > 59) {
    throw new Error(`INVALID_TZ_OFFSET: ${sign}${hh}${mm}`);
  }
  const total = h * 60 + m;
  return sign === '-' ? -total : total;
}

/**
 * Parses an ISO-8601 or RFC-2822 UTC string (or integer microsecond string) into UTC microseconds.
 */
export function parseUtcTimestampToUs(input: string | number): number {
  if (typeof input === 'number') {
    if (!Number.isSafeInteger(input) || input < 0) {
      throw new Error(`INVALID_UTC_TIMESTAMP: expected non-negative safe integer (${String(input)})`);
    }
    return Object.is(input, -0) ? 0 : input;
  }

  const trimmed = input.trim();
  if (/^\d+$/.test(trimmed)) {
    const val = Number(trimmed);
    if (!Number.isSafeInteger(val) || val < 0) {
      throw new Error(`INVALID_UTC_TIMESTAMP: numeric timestamp out of safe range (${trimmed})`);
    }
    // Distinguish 10-digit Unix seconds, 13-digit Unix ms, and >=14-digit Unix us with overflow check
    let us: number;
    if (trimmed.length === 10) {
      us = val * 1_000_000;
    } else if (trimmed.length === 13) {
      us = val * 1_000;
    } else {
      us = val;
    }
    if (!Number.isSafeInteger(us) || us < 0) {
      throw new Error(`INVALID_UTC_TIMESTAMP: converted microsecond timestamp overflows safe integer (${trimmed})`);
    }
    return Object.is(us, -0) ? 0 : us;
  }

  // ISO-8601: YYYY-MM-DD[T| ]HH:MM[:SS[.ffffff]][Z|±HH:MM|±HHMM]
  const isoMatch =
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?)?(Z|([+-])(\d{2}):?(\d{2}))?$/i.exec(
      trimmed,
    );
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    const hour = isoMatch[4] ? Number(isoMatch[4]) : 0;
    const minute = isoMatch[5] ? Number(isoMatch[5]) : 0;
    const second = isoMatch[6] ? Number(isoMatch[6]) : 0;
    const fracRaw = isoMatch[7] ?? '';
    const microsecond = fracRaw.length > 0 ? Number(fracRaw.padEnd(6, '0')) : 0;

    let tzOffsetMinutes = 0;
    if (isoMatch[8] && isoMatch[8].toUpperCase() !== 'Z') {
      tzOffsetMinutes = parseNumericTzOffset(isoMatch[9], isoMatch[10], isoMatch[11]);
    }
    return buildUtcMicroseconds(
      year,
      month,
      day,
      hour,
      minute,
      second,
      microsecond,
      tzOffsetMinutes,
    );
  }

  // RFC-2822: [Day, ]DD Mon YYYY HH:MM[:SS] (GMT|UTC|EST|EDT|WIB|±HHMM)
  const rfcMatch =
    /^(?:[A-Za-z]{3},\s*)?(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?\s+([A-Za-z]{1,4}|([+-])(\d{2})(\d{2}))$/.exec(
      trimmed,
    );
  if (rfcMatch) {
    const day = Number(rfcMatch[1]);
    const monthKey = rfcMatch[2].toLowerCase();
    const month = RFC2822_MONTHS[monthKey];
    if (!month) {
      throw new Error(`INVALID_UTC_TIMESTAMP: unknown RFC-2822 month "${rfcMatch[2]}"`);
    }
    const year = Number(rfcMatch[3]);
    const hour = Number(rfcMatch[4]);
    const minute = Number(rfcMatch[5]);
    const second = rfcMatch[6] ? Number(rfcMatch[6]) : 0;

    let tzOffsetMinutes = 0;
    if (rfcMatch[8]) {
      tzOffsetMinutes = parseNumericTzOffset(rfcMatch[8], rfcMatch[9], rfcMatch[10]);
    } else {
      const tzName = rfcMatch[7].toUpperCase();
      if (!(tzName in TZ_OFFSET_MINUTES)) {
        throw new Error(`INVALID_UTC_TIMESTAMP: unsupported timezone "${rfcMatch[7]}"`);
      }
      tzOffsetMinutes = TZ_OFFSET_MINUTES[tzName];
    }
    return buildUtcMicroseconds(year, month, day, hour, minute, second, 0, tzOffsetMinutes);
  }

  throw new Error(`INVALID_UTC_TIMESTAMP: unable to parse timestamp "${input}"`);
}
