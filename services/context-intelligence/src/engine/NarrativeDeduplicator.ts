/**
 * QuantForge Phase 7 (Bagian 2) — Deterministic Narrative Deduplicator.
 *
 * Prevents syndicated wire reprints (e.g., 15 outlets copying 1 Reuters/Fed headline)
 * from inflating sentiment 15x, while preserving exact echo counts for viral velocity
 * detection and always selecting the highest-reliability representative source.
 */

import { compareIdentifier, deepFreeze } from '@quantforge/signal-engine';
import type { CanonicalContextEvent } from '../types.js';
import { tokenizeText } from '../nlp/DeterministicContextClassifier.js';

const STOP_WORDS: ReadonlySet<string> = new Set([
  'the',
  'a',
  'an',
  'and',
  'or',
  'of',
  'to',
  'in',
  'on',
  'at',
  'for',
  'by',
  'with',
  'as',
  'is',
  'are',
  'was',
  'were',
  'be',
  'that',
  'this',
  'it',
  'from',
  'di',
  'ke',
  'dari',
  'yang',
  'dan',
  'pada',
  'untuk',
  'dengan',
]);

export interface DeduplicatedNarrativeCluster {
  readonly representative: Readonly<CanonicalContextEvent>;
  /** Number of additional echo/reprint events beyond the primary representative. */
  readonly echo_count: number;
  readonly total_mentions: number;
  readonly earliest_available_timestamp_us: number;
  readonly latest_available_timestamp_us: number;
  readonly unique_sources: readonly string[];
  readonly member_event_ids: readonly string[];
}

export function extractHeadlineSignatureTokens(title: string): ReadonlySet<string> {
  const tokens = tokenizeText(title).filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  return new Set(tokens);
}

export function computeJaccardSimilarity(
  a: ReadonlySet<string>,
  b: ReadonlySet<string>,
): number {
  if (a.size === 0 && b.size === 0) return 1.0;
  if (a.size === 0 || b.size === 0) return 0.0;
  let intersection = 0;
  for (const tok of a) {
    if (b.has(tok)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0.0 : intersection / union;
}

function compareRepresentativePriority(
  a: CanonicalContextEvent,
  b: CanonicalContextEvent,
): number {
  const relDiff =
    b.source_reliability.reliability_score - a.source_reliability.reliability_score;
  if (Math.abs(relDiff) > 1e-12) return relDiff;

  const tsDiff = a.available_timestamp_us - b.available_timestamp_us;
  if (tsDiff !== 0) return tsDiff;

  return compareIdentifier(a.context_event_id, b.context_event_id);
}

interface MutableCluster {
  members: CanonicalContextEvent[];
  signatureTokens: ReadonlySet<string>;
  contentHashes: Set<string>;
  earliestTs: number;
  latestTs: number;
}

/**
 * Deterministically clusters near-duplicate events within `dedupWindowUs` using exact
 * content_hash equality OR headline Jaccard similarity >= `jaccardThreshold`.
 */
export function deduplicateNarratives(
  events: readonly Readonly<CanonicalContextEvent>[],
  jaccardThreshold: number,
  dedupWindowUs: number,
): readonly Readonly<DeduplicatedNarrativeCluster>[] {
  if (events.length === 0) return [];

  // Canonical chronological input order guarantees permutation-invariant clustering
  const sorted = [...events].sort((a, b) => {
    const ts = a.available_timestamp_us - b.available_timestamp_us;
    if (ts !== 0) return ts;
    return compareIdentifier(a.context_event_id, b.context_event_id);
  });

  const clusters: MutableCluster[] = [];

  for (const ev of sorted) {
    const sig = extractHeadlineSignatureTokens(ev.title);
    let matchedCluster: MutableCluster | null = null;

    for (const cluster of clusters) {
      const withinWindow =
        ev.available_timestamp_us - cluster.latestTs <= dedupWindowUs;
      if (!withinWindow) continue;

      if (
        cluster.contentHashes.has(ev.content_hash) ||
        computeJaccardSimilarity(sig, cluster.signatureTokens) >= jaccardThreshold
      ) {
        matchedCluster = cluster;
        break;
      }
    }

    if (matchedCluster !== null) {
      matchedCluster.members.push(ev);
      matchedCluster.contentHashes.add(ev.content_hash);
      if (ev.available_timestamp_us < matchedCluster.earliestTs) {
        matchedCluster.earliestTs = ev.available_timestamp_us;
      }
      if (ev.available_timestamp_us > matchedCluster.latestTs) {
        matchedCluster.latestTs = ev.available_timestamp_us;
      }
    } else {
      clusters.push({
        members: [ev],
        signatureTokens: sig,
        contentHashes: new Set([ev.content_hash]),
        earliestTs: ev.available_timestamp_us,
        latestTs: ev.available_timestamp_us,
      });
    }
  }

  return clusters.map((c) => {
    const ranked = [...c.members].sort(compareRepresentativePriority);
    const representative = ranked[0];
    const uniqueSources = [...new Set(ranked.map((m) => m.source))].sort(compareIdentifier);
    const memberIds = ranked.map((m) => m.context_event_id).sort(compareIdentifier);

    return deepFreeze({
      representative,
      echo_count: ranked.length - 1,
      total_mentions: ranked.length,
      earliest_available_timestamp_us: c.earliestTs,
      latest_available_timestamp_us: c.latestTs,
      unique_sources: uniqueSources,
      member_event_ids: memberIds,
    });
  });
}
