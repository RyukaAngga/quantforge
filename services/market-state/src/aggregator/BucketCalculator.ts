const KNOWN_INTERVALS_US: Record<string, number> = {
  '1s': 1_000_000,
  '5s': 5_000_000,
  '15s': 15_000_000,
  '30s': 30_000_000,
  '1m': 60_000_000,
  '3m': 180_000_000,
  '5m': 300_000_000,
  '15m': 900_000_000,
  '30m': 1_800_000_000,
  '1h': 3_600_000_000,
  '2h': 7_200_000_000,
  '4h': 14_400_000_000,
  '6h': 21_600_000_000,
  '8h': 28_800_000_000,
  '12h': 43_200_000_000,
  '1d': 86_400_000_000,
};

export class BucketCalculator {
  /**
   * Converts timeframe interval string to duration in microseconds.
   * Throws error if interval is not recognized.
   */
  static parseIntervalToUs(interval: string): number {
    const known = KNOWN_INTERVALS_US[interval];
    if (known !== undefined) {
      return known;
    }

    // Parse pattern e.g. "10s", "2m", "100ms"
    const match = /^(\d+)(ms|s|m|h|d)$/.exec(interval.trim().toLowerCase());
    if (!match) {
      throw new Error(`BucketCalculator: unsupported interval format: "${interval}"`);
    }

    const value = parseInt(match[1], 10);
    const unit = match[2];

    switch (unit) {
      case 'ms':
        return value * 1_000;
      case 's':
        return value * 1_000_000;
      case 'm':
        return value * 60_000_000;
      case 'h':
        return value * 3_600_000_000;
      case 'd':
        return value * 86_400_000_000;
      default:
        throw new Error(`BucketCalculator: unknown unit in interval: "${interval}"`);
    }
  }

  /**
   * Returns bucket start timestamp (UTC microseconds inclusive) for a given event time.
   */
  static getBucketStart(eventTimeUs: number, intervalUs: number): number {
    return Math.floor(eventTimeUs / intervalUs) * intervalUs;
  }

  /**
   * Returns bucket end timestamp (UTC microseconds exclusive) for a given bucket start.
   */
  static getBucketEnd(bucketStartUs: number, intervalUs: number): number {
    return bucketStartUs + intervalUs;
  }
}
