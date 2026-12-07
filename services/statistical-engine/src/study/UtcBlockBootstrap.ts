import { SeededRng } from './SeededRng.js';

export const UTC_DAY_US = 86_400_000_000 as const;

export interface TimestampedReturnTrade {
  readonly timestamp_us: number;
  readonly net_return: number;
}

export interface UtcDailyAggregate {
  readonly day_index: number;
  readonly sum_return: number;
  readonly trade_count: number;
}

export interface UtcBlockBootstrapParams {
  readonly trades: readonly TimestampedReturnTrade[];
  readonly oosStartUs: number;
  readonly oosEndUs: number;
  readonly blockDays?: number;
  readonly replicates?: number;
  readonly seed?: number;
}

export interface UtcBlockBootstrapResult {
  readonly point_estimate: number;
  readonly ci_lower_95: number;
  readonly ci_upper_95: number;
  readonly total_trades: number;
  readonly total_utc_days: number;
  readonly block_days: number;
  readonly replicates: number;
  readonly seed: number;
}

export interface PairedUtcBlockBootstrapParams {
  readonly primaryTrades: readonly TimestampedReturnTrade[];
  readonly comparatorDailySums: readonly UtcDailyAggregate[];
  readonly comparatorPointMean?: number;
  readonly oosStartUs: number;
  readonly oosEndUs: number;
  readonly blockDays?: number;
  readonly replicates?: number;
  readonly seed?: number;
}

export interface PairedUtcBlockBootstrapResult {
  readonly primary_mean: number;
  readonly comparator_mean: number;
  readonly point_diff: number;
  readonly ci_lower_95: number;
  readonly ci_upper_95: number;
  readonly total_utc_days: number;
  readonly block_days: number;
  readonly replicates: number;
  readonly seed: number;
}

function percentileSorted(sorted: Float64Array, q: number): number {
  if (sorted.length === 0) return 0;
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (pos - lo) * (sorted[hi] - sorted[lo]);
}

function buildDaySpanArrays(
  oosStartUs: number,
  oosEndUs: number,
): { firstDay: number; totalDays: number } {
  if (!Number.isFinite(oosStartUs) || !Number.isFinite(oosEndUs) || oosEndUs < oosStartUs) {
    throw new Error(
      `INVALID_OOS_SPAN: expected oosEndUs >= oosStartUs (received ${oosStartUs}..${oosEndUs})`,
    );
  }
  const firstDay = Math.floor(oosStartUs / UTC_DAY_US);
  const lastDay = Math.floor(oosEndUs / UTC_DAY_US);
  return { firstDay, totalDays: lastDay - firstDay + 1 };
}

/**
 * PREREG-001 Section 6 Moving-Block Bootstrap over UTC Calendar Days:
 *  - Block length = 5 UTC days, B = 10,000 replicates, seed = 42.
 *  - Statistic = sum(net_return) / sum(trade_count) on resampled days; empty days contribute 0 trades.
 *  - Two-sided 95% CI = [2.5th percentile, 97.5th percentile].
 */
export function computeUtcBlockBootstrap(params: UtcBlockBootstrapParams): UtcBlockBootstrapResult {
  const {
    trades,
    oosStartUs,
    oosEndUs,
    blockDays = 5,
    replicates = 10_000,
    seed = 42,
  } = params;

  if (!Number.isSafeInteger(blockDays) || blockDays < 1) {
    throw new Error(`INVALID_BLOCK_DAYS: expected >= 1 (received ${String(blockDays)})`);
  }
  if (!Number.isSafeInteger(replicates) || replicates < 1) {
    throw new Error(`INVALID_REPLICATES: expected >= 1 (received ${String(replicates)})`);
  }

  const { firstDay, totalDays } = buildDaySpanArrays(oosStartUs, oosEndUs);
  const daySum = new Float64Array(totalDays);
  const dayCount = new Float64Array(totalDays);

  let totalSum = 0;
  let totalTrades = 0;
  for (const t of trades) {
    const d = Math.floor(t.timestamp_us / UTC_DAY_US) - firstDay;
    if (d >= 0 && d < totalDays) {
      daySum[d] += t.net_return;
      dayCount[d] += 1;
      totalSum += t.net_return;
      totalTrades += 1;
    }
  }

  const pointEstimate = totalTrades > 0 ? totalSum / totalTrades : 0;
  const effBlock = Math.min(blockDays, totalDays);
  const numCandidateBlocks = totalDays - effBlock + 1;
  const blocksPerSample = Math.ceil(totalDays / effBlock);

  const rng = new SeededRng(seed);
  const stats = new Float64Array(replicates);

  for (let b = 0; b < replicates; b++) {
    let sRet = 0;
    let sCnt = 0;
    let daysFilled = 0;
    for (let k = 0; k < blocksPerSample && daysFilled < totalDays; k++) {
      const start = rng.nextInt(numCandidateBlocks);
      const take = Math.min(effBlock, totalDays - daysFilled);
      for (let j = 0; j < take; j++) {
        const idx = start + j;
        sRet += daySum[idx];
        sCnt += dayCount[idx];
      }
      daysFilled += take;
    }
    stats[b] = sCnt > 0 ? sRet / sCnt : 0;
  }

  stats.sort();

  return {
    point_estimate: pointEstimate,
    ci_lower_95: percentileSorted(stats, 0.025),
    ci_upper_95: percentileSorted(stats, 0.975),
    total_trades: totalTrades,
    total_utc_days: totalDays,
    block_days: blockDays,
    replicates,
    seed,
  };
}

/**
 * PREREG-001 Section 6 Paired Moving-Block Bootstrap Difference:
 *  Evaluates `Rbar_primary - Rbar_comparator` on the EXACT same resampled UTC day blocks
 *  for every bootstrap replicate `b in 1..B`.
 */
export function computePairedUtcBlockBootstrapDiff(
  params: PairedUtcBlockBootstrapParams,
): PairedUtcBlockBootstrapResult {
  const {
    primaryTrades,
    comparatorDailySums,
    comparatorPointMean,
    oosStartUs,
    oosEndUs,
    blockDays = 5,
    replicates = 10_000,
    seed = 42,
  } = params;

  const { firstDay, totalDays } = buildDaySpanArrays(oosStartUs, oosEndUs);
  const pSum = new Float64Array(totalDays);
  const pCnt = new Float64Array(totalDays);
  const cSum = new Float64Array(totalDays);
  const cCnt = new Float64Array(totalDays);

  let totPSum = 0;
  let totPCnt = 0;
  for (const t of primaryTrades) {
    const d = Math.floor(t.timestamp_us / UTC_DAY_US) - firstDay;
    if (d >= 0 && d < totalDays) {
      pSum[d] += t.net_return;
      pCnt[d] += 1;
      totPSum += t.net_return;
      totPCnt += 1;
    }
  }

  let totCSum = 0;
  let totCCnt = 0;
  for (const c of comparatorDailySums) {
    const d = c.day_index - firstDay;
    if (d >= 0 && d < totalDays) {
      cSum[d] += c.sum_return;
      cCnt[d] += c.trade_count;
      totCSum += c.sum_return;
      totCCnt += c.trade_count;
    }
  }

  const primaryMean = totPCnt > 0 ? totPSum / totPCnt : 0;
  const compMean = comparatorPointMean ?? (totCCnt > 0 ? totCSum / totCCnt : 0);

  const effBlock = Math.min(blockDays, totalDays);
  const numCandidateBlocks = totalDays - effBlock + 1;
  const blocksPerSample = Math.ceil(totalDays / effBlock);

  const rng = new SeededRng(seed);
  const diffs = new Float64Array(replicates);

  for (let b = 0; b < replicates; b++) {
    let spRet = 0;
    let spCnt = 0;
    let scRet = 0;
    let scCnt = 0;
    let daysFilled = 0;
    for (let k = 0; k < blocksPerSample && daysFilled < totalDays; k++) {
      const start = rng.nextInt(numCandidateBlocks);
      const take = Math.min(effBlock, totalDays - daysFilled);
      for (let j = 0; j < take; j++) {
        const idx = start + j;
        spRet += pSum[idx];
        spCnt += pCnt[idx];
        scRet += cSum[idx];
        scCnt += cCnt[idx];
      }
      daysFilled += take;
    }
    const rP = spCnt > 0 ? spRet / spCnt : 0;
    const rC = scCnt > 0 ? scRet / scCnt : 0;
    diffs[b] = rP - rC;
  }

  diffs.sort();

  return {
    primary_mean: primaryMean,
    comparator_mean: compMean,
    point_diff: primaryMean - compMean,
    ci_lower_95: percentileSorted(diffs, 0.025),
    ci_upper_95: percentileSorted(diffs, 0.975),
    total_utc_days: totalDays,
    block_days: blockDays,
    replicates,
    seed,
  };
}
