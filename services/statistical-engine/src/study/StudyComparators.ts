import type { HypothesisDirection, ResearchCostConfig } from '../types.js';
import { computeExecutableNetReturn, resolveResearchCostConfig } from '../cost/ResearchCostModel.js';
import { SeededRng } from './SeededRng.js';
import { UTC_DAY_US, type UtcDailyAggregate } from './UtcBlockBootstrap.js';

export interface RandomPoolCandidate {
  readonly match_id: string;
  readonly timestamp_us: number;
  readonly net_return: number;
}

export interface RandomSelectionFoldInput {
  readonly fold_index: number;
  readonly selected_long_count: number;
  readonly selected_short_count: number;
  readonly long_pool: readonly RandomPoolCandidate[];
  readonly short_pool: readonly RandomPoolCandidate[];
}

export interface RandomComparatorResult {
  readonly num_seeds: number;
  readonly mean_net_return: number;
  readonly mean_win_rate: number;
  readonly seed_means: readonly number[];
  readonly averaged_daily_aggregates: readonly UtcDailyAggregate[];
}

/**
 * PREREG-001 Section 7.1 — Random Selection Comparator (100 seeds, 1..100):
 *  Per fold and direction, samples a random subset of validation candidates of exact size
 *  matching model selection (`selected_long_count`, `selected_short_count`), applies same-match
 *  conflict abstention, and averages across `numSeeds` (`1..numSeeds`).
 */
export function evaluateRandomSelectionComparator(params: {
  readonly folds: readonly RandomSelectionFoldInput[];
  readonly numSeeds?: number;
}): RandomComparatorResult {
  const { folds, numSeeds = 100 } = params;
  if (!Number.isSafeInteger(numSeeds) || numSeeds < 1) {
    throw new Error(`INVALID_NUM_SEEDS: expected >= 1 (received ${String(numSeeds)})`);
  }

  const seedMeans: number[] = new Array(numSeeds);
  let sumMeans = 0;
  let sumWinRates = 0;
  const dailyAcc = new Map<number, { sumRet: number; sumCnt: number }>();

  for (let s = 1; s <= numSeeds; s++) {
    const rng = new SeededRng(s);
    let seedRet = 0;
    let seedCnt = 0;
    let seedWins = 0;

    for (const f of folds) {
      const kL = Math.min(f.selected_long_count, f.long_pool.length);
      const kS = Math.min(f.selected_short_count, f.short_pool.length);
      const idxL = rng.sampleIndicesWithoutReplacement(f.long_pool.length, kL);
      const idxS = rng.sampleIndicesWithoutReplacement(f.short_pool.length, kS);

      const pickedLongMatches = new Map<string, RandomPoolCandidate>();
      for (const i of idxL) {
        const c = f.long_pool[i];
        pickedLongMatches.set(c.match_id, c);
      }
      const pickedShortMatches = new Map<string, RandomPoolCandidate>();
      for (const i of idxS) {
        const c = f.short_pool[i];
        pickedShortMatches.set(c.match_id, c);
      }

      for (const [mId, c] of pickedLongMatches.entries()) {
        if (pickedShortMatches.has(mId)) continue; // bidirectional conflict -> ABSTAIN
        seedRet += c.net_return;
        seedCnt++;
        if (c.net_return > 0) seedWins++;
        const day = Math.floor(c.timestamp_us / UTC_DAY_US);
        let acc = dailyAcc.get(day);
        if (!acc) {
          acc = { sumRet: 0, sumCnt: 0 };
          dailyAcc.set(day, acc);
        }
        acc.sumRet += c.net_return;
        acc.sumCnt += 1;
      }

      for (const [mId, c] of pickedShortMatches.entries()) {
        if (pickedLongMatches.has(mId)) continue;
        seedRet += c.net_return;
        seedCnt++;
        if (c.net_return > 0) seedWins++;
        const day = Math.floor(c.timestamp_us / UTC_DAY_US);
        let acc = dailyAcc.get(day);
        if (!acc) {
          acc = { sumRet: 0, sumCnt: 0 };
          dailyAcc.set(day, acc);
        }
        acc.sumRet += c.net_return;
        acc.sumCnt += 1;
      }
    }

    const m = seedCnt > 0 ? seedRet / seedCnt : 0;
    const w = seedCnt > 0 ? seedWins / seedCnt : 0;
    seedMeans[s - 1] = m;
    sumMeans += m;
    sumWinRates += w;
  }

  const averagedDaily: UtcDailyAggregate[] = [...dailyAcc.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([day_index, acc]) => ({
      day_index,
      sum_return: acc.sumRet / numSeeds,
      trade_count: acc.sumCnt / numSeeds,
    }));

  return {
    num_seeds: numSeeds,
    mean_net_return: sumMeans / numSeeds,
    mean_win_rate: sumWinRates / numSeeds,
    seed_means: seedMeans,
    averaged_daily_aggregates: averagedDaily,
  };
}

export interface RandomDirectionMatchInput {
  readonly match_id: string;
  readonly timestamp_us: number;
  readonly long_net_return: number;
  readonly short_net_return: number;
}

/**
 * PREREG-001 Section 7.2 — Random Direction Comparator (100 seeds, 1..100):
 *  On the exact same matches selected by the primary model, picks LONG or SHORT uniformly
 *  at random (`p = 0.5`) across `1..numSeeds`.
 */
export function evaluateRandomDirectionComparator(params: {
  readonly selectedMatches: readonly RandomDirectionMatchInput[];
  readonly numSeeds?: number;
}): RandomComparatorResult {
  const { selectedMatches, numSeeds = 100 } = params;
  if (!Number.isSafeInteger(numSeeds) || numSeeds < 1) {
    throw new Error(`INVALID_NUM_SEEDS: expected >= 1 (received ${String(numSeeds)})`);
  }

  const seedMeans: number[] = new Array(numSeeds);
  let sumMeans = 0;
  let sumWinRates = 0;
  const dailyAcc = new Map<number, { sumRet: number; sumCnt: number }>();

  for (let s = 1; s <= numSeeds; s++) {
    const rng = new SeededRng(s);
    let seedRet = 0;
    let seedWins = 0;

    for (const m of selectedMatches) {
      const pickLong = rng.nextFloat() < 0.5;
      const r = pickLong ? m.long_net_return : m.short_net_return;
      seedRet += r;
      if (r > 0) seedWins++;

      const day = Math.floor(m.timestamp_us / UTC_DAY_US);
      let acc = dailyAcc.get(day);
      if (!acc) {
        acc = { sumRet: 0, sumCnt: 0 };
        dailyAcc.set(day, acc);
      }
      acc.sumRet += r;
      acc.sumCnt += 1;
    }

    const mean = selectedMatches.length > 0 ? seedRet / selectedMatches.length : 0;
    const wr = selectedMatches.length > 0 ? seedWins / selectedMatches.length : 0;
    seedMeans[s - 1] = mean;
    sumMeans += mean;
    sumWinRates += wr;
  }

  const averagedDaily: UtcDailyAggregate[] = [...dailyAcc.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([day_index, acc]) => ({
      day_index,
      sum_return: acc.sumRet / numSeeds,
      trade_count: acc.sumCnt / numSeeds,
    }));

  return {
    num_seeds: numSeeds,
    mean_net_return: sumMeans / numSeeds,
    mean_win_rate: sumWinRates / numSeeds,
    seed_means: seedMeans,
    averaged_daily_aggregates: averagedDaily,
  };
}

export interface CostStressTradeInput {
  readonly direction: HypothesisDirection;
  readonly base_entry_price: number;
  readonly base_exit_price: number;
}

export interface CostStressPointResult {
  readonly trade_count: number;
  readonly mean_net_return: number;
  readonly win_rate: number;
}

export interface CostStressGridResult {
  readonly multipliers: {
    readonly '0.5x': CostStressPointResult;
    readonly '1.0x': CostStressPointResult;
    readonly '1.5x': CostStressPointResult;
    readonly '2.0x': CostStressPointResult;
  };
  readonly latency_additions: {
    readonly '+1bps': CostStressPointResult;
    readonly '+2bps': CostStressPointResult;
    readonly '+5bps': CostStressPointResult;
  };
}

function evalAtCost(
  trades: readonly CostStressTradeInput[],
  costCfg: Partial<ResearchCostConfig>,
): CostStressPointResult {
  if (trades.length === 0) {
    return { trade_count: 0, mean_net_return: 0, win_rate: 0 };
  }
  let sum = 0;
  let wins = 0;
  for (const t of trades) {
    const res = computeExecutableNetReturn(
      t.direction,
      t.base_entry_price,
      t.base_exit_price,
      costCfg,
    );
    sum += res.net_return_exact;
    if (res.net_return_exact > 0) wins++;
  }
  return {
    trade_count: trades.length,
    mean_net_return: sum / trades.length,
    win_rate: wins / trades.length,
  };
}

/**
 * PREREG-001 Section 10 — Cost Stress Re-Evaluation (without retraining models or changing labels):
 *  Round-trip multipliers: 0.5x, 1.0x, 1.5x, 2.0x;
 *  Additional latency_slippage_bps per leg: +1, +2, +5 bps.
 */
export function evaluateCostStressGrid(
  trades: readonly CostStressTradeInput[],
  baseCostConfig?: Partial<ResearchCostConfig>,
): CostStressGridResult {
  const base = resolveResearchCostConfig(baseCostConfig);

  const scaleRoundTrip = (mult: number): Partial<ResearchCostConfig> => ({
    ...base,
    fee_bps: base.fee_bps * mult,
    fixed_slippage_bps: base.fixed_slippage_bps * mult,
    latency_slippage_bps: base.latency_slippage_bps * mult,
  });

  const addLatency = (addBps: number): Partial<ResearchCostConfig> => ({
    ...base,
    latency_slippage_bps: base.latency_slippage_bps + addBps,
  });

  return {
    multipliers: {
      '0.5x': evalAtCost(trades, scaleRoundTrip(0.5)),
      '1.0x': evalAtCost(trades, scaleRoundTrip(1.0)),
      '1.5x': evalAtCost(trades, scaleRoundTrip(1.5)),
      '2.0x': evalAtCost(trades, scaleRoundTrip(2.0)),
    },
    latency_additions: {
      '+1bps': evalAtCost(trades, addLatency(1.0)),
      '+2bps': evalAtCost(trades, addLatency(2.0)),
      '+5bps': evalAtCost(trades, addLatency(5.0)),
    },
  };
}
