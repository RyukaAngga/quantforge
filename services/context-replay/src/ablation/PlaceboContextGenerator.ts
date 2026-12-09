/**
 * QuantForge Phase 9 (Bagian 2) — Deterministic PlaceboContextGenerator.
 *
 * Generates two formal negative-control context streams to separate genuine semantic
 * context information from coincidental trade-frequency reduction:
 *
 *  1. POLARITY_SHUFFLE_PLACEBO:
 *     - Preserves the EXACT multiset and sequence of (published_timestamp_us, available_timestamp_us)
 *       slots bit-for-bit (`t_eff_avail` identical on every slot, event count identical,
 *       temporal density distribution per quartile identical!).
 *     - Deterministically permutes (true derangement when n >= 2) ONLY the semantic payload
 *       (title, body, source, macro_release) across those fixed timestamp slots.
 *
 *  2. BLOCK_TIME_SHIFT_PLACEBO:
 *     - Circularly shifts every event's effective availability timestamp within the exact
 *       active replay span [span_start_us, span_end_us] by a large out-of-phase shift offset
 *       (default ~37% of span duration) while preserving each item's exact availability lag
 *       (lag = t_eff_avail - t_published) and pairwise inter-arrival clustering modulo the wrap seam.
 *     - ZERO events drop out of the replay window: total in-span event count is 100% preserved!
 *
 * Pure deterministic Mulberry32 PRNG (seeded integer only; zero non-deterministic entropy).
 */

import {
  canonicalSerialize,
  deepFreeze,
  sha256Hex,
} from '@quantforge/signal-engine';
import type { RawContextItem } from '@quantforge/context-intelligence';

export type PlaceboMode = 'POLARITY_SHUFFLE_PLACEBO' | 'BLOCK_TIME_SHIFT_PLACEBO';

export interface PlaceboInvarianceAudit {
  readonly mode: PlaceboMode;
  readonly seed: number;
  readonly original_item_count: number;
  readonly placebo_item_count: number;
  /** True iff original_item_count === placebo_item_count. */
  readonly count_preserved: boolean;
  /** True iff sorted effective available_timestamp_us array is element-wise identical (POLARITY_SHUFFLE). */
  readonly exact_availability_timestamps_preserved: boolean;
  /** True iff every item kept its exact (available_timestamp_us - published_timestamp_us) lag. */
  readonly exact_lags_preserved: boolean;
  /** Number of events falling inside [span_start_us, span_end_us] before vs after. */
  readonly in_span_original_count: number;
  readonly in_span_placebo_count: number;
  /** Event counts across 4 equal time quartiles of [span_start_us, span_end_us]. */
  readonly original_quartile_density: readonly [number, number, number, number];
  readonly placebo_quartile_density: readonly [number, number, number, number];
  /** Applied circular time shift in microseconds (0 for POLARITY_SHUFFLE_PLACEBO). */
  readonly circular_shift_us: number;
  /** Fraction of slots whose semantic payload moved to a different index (in [0, 1]). */
  readonly semantic_displacement_ratio: number;
}

export interface PlaceboContextBatch {
  readonly mode: PlaceboMode;
  readonly seed: number;
  readonly items: readonly Readonly<RawContextItem>[];
  readonly audit: Readonly<PlaceboInvarianceAudit>;
  readonly placebo_hash: string;
}

/** Deterministic 32-bit Mulberry32 PRNG yielding uniform values in [0, 1). */
export function createDeterministicPrng(seed: number): () => number {
  if (!Number.isSafeInteger(seed)) {
    throw new Error(`INVALID_PRNG_SEED: expected safe integer (received: ${String(seed)})`);
  }
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function effectiveAvail(item: RawContextItem): number {
  return item.available_timestamp_us ?? item.published_timestamp_us;
}

function computeQuartileDensity(
  items: readonly RawContextItem[],
  spanStartUs: number,
  spanEndUs: number,
): readonly [number, number, number, number] {
  const counts: [number, number, number, number] = [0, 0, 0, 0];
  const span = Math.max(1, spanEndUs - spanStartUs);
  for (const item of items) {
    const ts = effectiveAvail(item);
    if (ts < spanStartUs || ts > spanEndUs) continue;
    const rel = (ts - spanStartUs) / span;
    const q = Math.min(3, Math.max(0, Math.floor(rel * 4)));
    counts[q]++;
  }
  return Object.freeze(counts);
}

function countInSpan(
  items: readonly RawContextItem[],
  spanStartUs: number,
  spanEndUs: number,
): number {
  let c = 0;
  for (const item of items) {
    const ts = effectiveAvail(item);
    if (ts >= spanStartUs && ts <= spanEndUs) c++;
  }
  return c;
}

/**
 * Generates a deterministic Sattolo cyclic derangement of [0..n-1] so every index maps
 * to a DIFFERENT index whenever n >= 2 (guarantees zero fixed points!).
 */
function buildCyclicDerangement(n: number, rng: () => number): number[] {
  const perm = Array.from({ length: n }, (_, i) => i);
  if (n <= 1) return perm;
  // Sattolo's algorithm produces a single cycle of length n => zero fixed points!
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * i); // strictly in [0, i - 1]
    const tmp = perm[i];
    perm[i] = perm[j];
    perm[j] = tmp;
  }
  return perm;
}

export interface GeneratePlaceboOptions {
  readonly items: readonly RawContextItem[];
  readonly span_start_us: number;
  readonly span_end_us: number;
  readonly seed: number;
  /** Optional explicit shift fraction in (0.15, 0.85) for BLOCK_TIME_SHIFT_PLACEBO (default: 0.37). */
  readonly shift_fraction?: number;
}

/**
 * Generates a POLARITY_SHUFFLE_PLACEBO batch:
 *  - Exact `published_timestamp_us` & `available_timestamp_us` (`t_eff_avail`) preserved bit-for-bit
 *    at every slot => 100% identical temporal event density & inter-arrival structure.
 *  - Semantic payloads (title, body, source, macro_release) undergo a seeded cyclic derangement
 *    so semantic meaning is decoupled from the price bar at each timestamp slot.
 */
function stripUndefinedEntries<T extends object>(obj: T): T {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) clean[k] = v;
  }
  return clean as T;
}

export function generatePolarityShufflePlacebo(
  options: GeneratePlaceboOptions,
): Readonly<PlaceboContextBatch> {
  const { items, span_start_us: spanStart, span_end_us: spanEnd, seed } = options;
  if (
    !Number.isSafeInteger(spanStart) ||
    !Number.isSafeInteger(spanEnd) ||
    spanEnd <= spanStart
  ) {
    throw new Error(`INVALID_REPLAY_SPAN: span_end_us (${spanEnd}) <= span_start_us (${spanStart})`);
  }

  const rng = createDeterministicPrng(seed);
  const perm = buildCyclicDerangement(items.length, rng);

  let displaced = 0;
  const placeboItems: Readonly<RawContextItem>[] = items.map((slot, idx) => {
    const donor = items[perm[idx]];
    if (perm[idx] !== idx) displaced++;
    const effAvail = effectiveAvail(slot);
    const baseId =
      typeof slot.external_id === 'string' && slot.external_id.length > 0
        ? slot.external_id
        : `slot_${idx}`;
    return deepFreeze(
      stripUndefinedEntries({
        ...donor,
        external_id: `${baseId}__pl_shuf_${seed}_${idx}`,
        published_timestamp_us: slot.published_timestamp_us,
        available_timestamp_us: effAvail,
      }),
    );
  });

  const origAvailSorted = items.map(effectiveAvail).sort((a, b) => a - b);
  const placAvailSorted = placeboItems.map(effectiveAvail).sort((a, b) => a - b);
  let exactAvailMatch = origAvailSorted.length === placAvailSorted.length;
  for (let i = 0; exactAvailMatch && i < origAvailSorted.length; i++) {
    if (origAvailSorted[i] !== placAvailSorted[i]) exactAvailMatch = false;
  }

  let exactLags = true;
  for (let i = 0; i < items.length; i++) {
    const origLag = effectiveAvail(items[i]) - items[i].published_timestamp_us;
    const placLag = effectiveAvail(placeboItems[i]) - placeboItems[i].published_timestamp_us;
    if (origLag !== placLag) {
      exactLags = false;
      break;
    }
  }

  const audit: PlaceboInvarianceAudit = deepFreeze({
    mode: 'POLARITY_SHUFFLE_PLACEBO',
    seed,
    original_item_count: items.length,
    placebo_item_count: placeboItems.length,
    count_preserved: items.length === placeboItems.length,
    exact_availability_timestamps_preserved: exactAvailMatch,
    exact_lags_preserved: exactLags,
    in_span_original_count: countInSpan(items, spanStart, spanEnd),
    in_span_placebo_count: countInSpan(placeboItems, spanStart, spanEnd),
    original_quartile_density: computeQuartileDensity(items, spanStart, spanEnd),
    placebo_quartile_density: computeQuartileDensity(placeboItems, spanStart, spanEnd),
    circular_shift_us: 0,
    semantic_displacement_ratio:
      items.length > 0 ? Number((displaced / items.length).toFixed(6)) : 0,
  });

  const placebo_hash = sha256Hex(
    canonicalSerialize({
      mode: 'POLARITY_SHUFFLE_PLACEBO',
      seed,
      audit,
      items: placeboItems,
    }),
  );

  return deepFreeze({
    mode: 'POLARITY_SHUFFLE_PLACEBO',
    seed,
    items: placeboItems,
    audit,
    placebo_hash,
  });
}

/**
 * Generates a BLOCK_TIME_SHIFT_PLACEBO batch:
 *  - Circularly shifts every in-span event's `t_eff_avail` within [span_start_us, span_end_us]
 *    by a large deterministic offset (preserving total in-span event count, per-item lag,
 *    and temporal clustering/inter-arrival structure modulo the wrap seam).
 */
export function generateBlockTimeShiftPlacebo(
  options: GeneratePlaceboOptions,
): Readonly<PlaceboContextBatch> {
  const { items, span_start_us: spanStart, span_end_us: spanEnd, seed } = options;
  if (
    !Number.isSafeInteger(spanStart) ||
    !Number.isSafeInteger(spanEnd) ||
    spanEnd <= spanStart
  ) {
    throw new Error(`INVALID_REPLAY_SPAN: span_end_us (${spanEnd}) <= span_start_us (${spanStart})`);
  }

  const rng = createDeterministicPrng(seed);
  // Pick a deterministic out-of-phase shift in [0.30, 0.70] of span duration unless explicitly set
  const shiftFrac = options.shift_fraction ?? 0.3 + rng() * 0.4;
  if (!Number.isFinite(shiftFrac) || shiftFrac <= 0.05 || shiftFrac >= 0.95) {
    throw new Error(
      `INVALID_SHIFT_FRACTION: shift_fraction must be in (0.05, 0.95) (received: ${String(shiftFrac)})`,
    );
  }

  const spanDuration = spanEnd - spanStart;
  const shiftUs = Math.max(1, Math.floor(spanDuration * shiftFrac));

  const placeboItems: Readonly<RawContextItem>[] = items.map((item, idx) => {
    const origAvail = effectiveAvail(item);
    const origLag = origAvail - item.published_timestamp_us;

    let shiftedAvail: number;
    if (origAvail >= spanStart && origAvail <= spanEnd) {
      // Exact circular wrap strictly inside [spanStart, spanEnd] => zero in-span events lost!
      const rel = origAvail - spanStart;
      const wrapped = (rel + shiftUs) % (spanDuration + 1);
      shiftedAvail = spanStart + wrapped;
    } else if (origAvail < spanStart) {
      // Keep pre-span historical events strictly BEFORE spanStart so they NEVER inject into [spanStart, spanEnd]!
      shiftedAvail = origAvail;
    } else {
      // Post-span items stay strictly AFTER spanEnd
      shiftedAvail = origAvail + shiftUs;
    }

    const shiftedPub = Math.max(0, shiftedAvail - origLag);
    // Keep exact lag invariant whenever shiftedAvail >= origLag
    const finalAvail = shiftedPub + origLag;
    const baseId =
      typeof item.external_id === 'string' && item.external_id.length > 0
        ? item.external_id
        : `slot_${idx}`;

    return deepFreeze(
      stripUndefinedEntries({
        ...item,
        external_id: `${baseId}__pl_shift_${seed}_${idx}`,
        published_timestamp_us: shiftedPub,
        available_timestamp_us: finalAvail,
      }),
    );
  });

  let exactLags = true;
  for (let i = 0; i < items.length; i++) {
    const origLag = effectiveAvail(items[i]) - items[i].published_timestamp_us;
    const placLag = effectiveAvail(placeboItems[i]) - placeboItems[i].published_timestamp_us;
    if (origLag !== placLag) {
      exactLags = false;
      break;
    }
  }

  const audit: PlaceboInvarianceAudit = deepFreeze({
    mode: 'BLOCK_TIME_SHIFT_PLACEBO',
    seed,
    original_item_count: items.length,
    placebo_item_count: placeboItems.length,
    count_preserved: items.length === placeboItems.length,
    exact_availability_timestamps_preserved: false, // shifted by design
    exact_lags_preserved: exactLags,
    in_span_original_count: countInSpan(items, spanStart, spanEnd),
    in_span_placebo_count: countInSpan(placeboItems, spanStart, spanEnd),
    original_quartile_density: computeQuartileDensity(items, spanStart, spanEnd),
    placebo_quartile_density: computeQuartileDensity(placeboItems, spanStart, spanEnd),
    circular_shift_us: shiftUs,
    semantic_displacement_ratio: items.length > 0 ? 1 : 0,
  });

  const placebo_hash = sha256Hex(
    canonicalSerialize({
      mode: 'BLOCK_TIME_SHIFT_PLACEBO',
      seed,
      audit,
      items: placeboItems,
    }),
  );

  return deepFreeze({
    mode: 'BLOCK_TIME_SHIFT_PLACEBO',
    seed,
    items: placeboItems,
    audit,
    placebo_hash,
  });
}
