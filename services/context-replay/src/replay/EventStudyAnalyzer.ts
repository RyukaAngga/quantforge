/**
 * QuantForge Phase 9 (Bagian 1) — EventStudyAnalyzer.
 *
 * Performs strictly causal event-based evaluation around high-impact historical
 * context catalysts (POLICY_LEADER_SPEECH, MACRO_MONETARY, INFLATION_DATA,
 * GEOPOLITICAL, CRYPTO_REGULATORY, etc.):
 *  - Maps each event's effective_available_timestamp_us to the FIRST closed bar i0
 *    where candle[i0].end_time - safety_margin >= effective_available_timestamp_us.
 *  - Computes executable post-event returns using QuantForge's EXECUTABLE_OPEN
 *    convention: entry = open[i0 + 1], exit = open[i0 + 1 + H] for each horizon H.
 *  - Computes pre-event signed drift (close[i0 - preBars] -> close[i0]) to diagnose
 *    whether the market had already priced the headline before its availability timestamp.
 */

import { compareIdentifier } from '@quantforge/statistical-engine';
import {
  canonicalSerialize,
  deepFreeze,
  sha256Hex,
} from '@quantforge/signal-engine';
import {
  DeterministicContextClassifier,
  SourceReliabilityRegistry,
  type ContextCategory,
} from '@quantforge/context-intelligence';
import {
  createContextFusionConfig,
  sanitizeAndClassifyContextBatch,
  type ContextFusionConfigOptions,
} from '@quantforge/context-fusion';
import { createReplayConfig } from '../config/ReplayConfig.js';
import type {
  EventStudyCategorySummary,
  EventStudyHorizonStats,
  EventStudyReport,
  HistoricalContextReplayOutput,
  ReplayConfig,
  ReplayConfigOptions,
} from '../types.js';

function round6(v: number): number {
  const r = Math.round(v * 1_000_000) / 1_000_000;
  return Object.is(r, -0) ? 0 : r;
}

function meanOrNull(arr: readonly number[]): number | null {
  if (arr.length === 0) return null;
  let sum = 0;
  for (const v of arr) sum += v;
  return round6(sum / arr.length);
}

/** Binary search for the smallest bar index i with candles[i].end_time - safetyMargin >= availTs. */
function findFirstObservingBarIndex(
  endTimes: readonly number[],
  availTs: number,
  safetyMargin: number,
): number {
  let lo = 0;
  let hi = endTimes.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (endTimes[mid] - safetyMargin >= availTs) {
      ans = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return ans;
}

export interface EventStudyInput {
  readonly replay: Readonly<HistoricalContextReplayOutput>;
  readonly replay_config?: ReplayConfigOptions | ReplayConfig;
  readonly fusion_config?: ContextFusionConfigOptions;
}

interface EventObservation {
  readonly category: ContextCategory;
  readonly barIndex: number;
  readonly sign: 1 | -1;
  readonly preSignedReturnBps: number | null;
}

export class EventStudyAnalyzer {
  public analyze(input: EventStudyInput): Readonly<EventStudyReport> {
    const { replay } = input;
    const replayCfg = createReplayConfig(input.replay_config);
    const fusionCfg = createContextFusionConfig(input.fusion_config);

    const classifier = new DeterministicContextClassifier(new SourceReliabilityRegistry());
    const sanitized = sanitizeAndClassifyContextBatch(
      replay.adjusted_items,
      classifier,
      fusionCfg,
    );

    const candles = replay.candles;
    const endTimes = candles.map((c) => c.end_time);
    const preBars = replayCfg.event_study_pre_bars;
    const minStrength = replayCfg.event_study_min_signal_strength;
    const safetyMargin = replayCfg.decision_safety_margin_us;

    const observations: EventObservation[] = [];

    for (const ev of sanitized.events) {
      const impact = ev.asset_impacts[replay.target_asset];
      const bias = impact.directional_bias;
      const strength = Math.max(Math.abs(bias), impact.shock_intensity);
      if (strength < minStrength || bias === 0) {
        continue;
      }

      // Exclude pre-dataset historical events preceding candles[0].start_time so they never pile onto bar 0
      if (candles.length === 0 || ev.available_timestamp_us < candles[0].start_time) {
        continue;
      }

      const barIdx = findFirstObservingBarIndex(endTimes, ev.available_timestamp_us, safetyMargin);
      if (barIdx < 0) {
        continue; // Event occurs after the end of the candle series
      }

      const sign: 1 | -1 = bias > 0 ? 1 : -1;

      // Strictly pre-event drift: stops at open[barIdx] (at candles[barIdx].start_time <= t_eff_avail)
      // so post-event reaction inside barIdx NEVER contaminates pre-event drift!
      let preSignedReturnBps: number | null = null;
      if (barIdx >= preBars) {
        const cPrev = Number(candles[barIdx - preBars].close);
        const preEndPrice = Number(candles[barIdx].open);
        if (Number.isFinite(cPrev) && cPrev > 0 && Number.isFinite(preEndPrice) && preEndPrice > 0) {
          preSignedReturnBps = sign * ((preEndPrice - cPrev) / cPrev) * 10_000;
        }
      }

      observations.push({
        category: ev.category,
        barIndex: barIdx,
        sign,
        preSignedReturnBps,
      });
    }

    const computeHorizonStats = (
      obsList: readonly EventObservation[],
      horizon: number,
    ): Readonly<EventStudyHorizonStats> => {
      const rawRets: number[] = [];
      const signedRets: number[] = [];
      const volRatios: number[] = [];
      let hits = 0;

      for (const obs of obsList) {
        const entryIdx = obs.barIndex + 1;
        const exitIdx = obs.barIndex + 1 + horizon;
        if (exitIdx >= candles.length) continue;

        const entryOpen = Number(candles[entryIdx].open);
        const exitOpen = Number(candles[exitIdx].open);
        if (!Number.isFinite(entryOpen) || entryOpen <= 0 || !Number.isFinite(exitOpen) || exitOpen <= 0) {
          continue;
        }

        const rawBps = ((exitOpen - entryOpen) / entryOpen) * 10_000;
        const signedBps = obs.sign * rawBps;
        rawRets.push(rawBps);
        signedRets.push(signedBps);
        if (signedBps > 0) hits++;

        const atrPre = replay.snapshots[obs.barIndex]?.indicator_snapshot.atr_pct ?? null;
        const atrPost = replay.snapshots[exitIdx]?.indicator_snapshot.atr_pct ?? null;
        if (
          atrPre !== null &&
          atrPost !== null &&
          Number.isFinite(atrPre) &&
          atrPre > 0 &&
          Number.isFinite(atrPost) &&
          atrPost > 0
        ) {
          volRatios.push(atrPost / atrPre);
        }
      }

      return deepFreeze({
        horizon_bars: horizon,
        sample_count: rawRets.length,
        mean_raw_return_bps: meanOrNull(rawRets),
        mean_signed_return_bps: meanOrNull(signedRets),
        directional_hit_rate: rawRets.length > 0 ? round6(hits / rawRets.length) : null,
        mean_volatility_expansion_ratio: meanOrNull(volRatios),
      });
    };

    const overallPreValues = observations
      .map((o) => o.preSignedReturnBps)
      .filter((v): v is number => v !== null);

    const overallHorizons = replayCfg.event_study_horizons.map((h) =>
      computeHorizonStats(observations, h),
    );

    const byCatMap = new Map<ContextCategory, EventObservation[]>();
    for (const obs of observations) {
      const list = byCatMap.get(obs.category) ?? [];
      list.push(obs);
      byCatMap.set(obs.category, list);
    }

    const sortedCategories = [...byCatMap.keys()].sort(compareIdentifier);
    const byCategory: Readonly<EventStudyCategorySummary>[] = sortedCategories.map((cat) => {
      const list = byCatMap.get(cat)!;
      const preVals = list
        .map((o) => o.preSignedReturnBps)
        .filter((v): v is number => v !== null);
      return deepFreeze({
        category: cat,
        event_count: list.length,
        pre_event_mean_signed_return_bps: meanOrNull(preVals),
        horizons: replayCfg.event_study_horizons.map((h) => computeHorizonStats(list, h)),
      });
    });

    const reportWithoutHash = {
      dataset_identity: replay.dataset_identity,
      target_asset: replay.target_asset,
      interval: replay.interval,
      total_qualifying_events: observations.length,
      pre_event_bars: preBars,
      overall_pre_event_signed_return_bps: meanOrNull(overallPreValues),
      overall_horizons: overallHorizons,
      by_category: byCategory,
    };

    const event_study_hash = sha256Hex(canonicalSerialize(reportWithoutHash));
    return deepFreeze({ ...reportWithoutHash, event_study_hash });
  }
}
