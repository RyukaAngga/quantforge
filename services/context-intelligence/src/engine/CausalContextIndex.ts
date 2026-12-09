/**
 * QuantForge Phase 7 (Bagian 2) — Point-in-Time Causal Context Index.
 *
 * Maintains CanonicalContextEvents sorted strictly by:
 *   (available_timestamp_us ASC, compareIdentifier(context_event_id) ASC)
 * and serves O(log N) causal range queries that STRICTLY enforce available_timestamp_us <= t.
 */

import { compareIdentifier, deepFreeze } from '@quantforge/signal-engine';
import type { CanonicalContextEvent } from '../types.js';

export interface SilentHeadlineRevisionRecord {
  readonly source: string;
  readonly external_id: string;
  readonly original_event_id: string;
  readonly revised_event_id: string;
  readonly original_available_timestamp_us: number;
  readonly revised_available_timestamp_us: number;
  readonly original_content_hash: string;
  readonly revised_content_hash: string;
}

function compareCanonicalEvents(
  a: CanonicalContextEvent,
  b: CanonicalContextEvent,
): number {
  const tsDiff = a.available_timestamp_us - b.available_timestamp_us;
  if (tsDiff !== 0) return tsDiff;
  return compareIdentifier(a.context_event_id, b.context_event_id);
}

export class CausalContextIndex {
  private readonly byId = new Map<string, Readonly<CanonicalContextEvent>>();
  private readonly latestByExternalKey = new Map<string, Readonly<CanonicalContextEvent>>();
  private readonly revisions: Readonly<SilentHeadlineRevisionRecord>[] = [];
  private sortedEvents: Readonly<CanonicalContextEvent>[] = [];
  private isDirty = false;

  public add(event: Readonly<CanonicalContextEvent>): void {
    const existing = this.byId.get(event.context_event_id);
    if (existing !== undefined) {
      if (existing.content_hash !== event.content_hash) {
        throw new Error(
          `DUPLICATE_CONFLICTING_CONTEXT_EVENT_ID: conflicting content for ${event.context_event_id}`,
        );
      }
      return; // Idempotent re-ingest of identical event
    }

    // Silent Headline Revision Guard: detect changed content sharing (source, external_id)
    if (event.external_id !== null && event.external_id.length > 0) {
      const extKey = `${event.source}::${event.external_id}`;
      const prior = this.latestByExternalKey.get(extKey);
      if (prior !== undefined && prior.content_hash !== event.content_hash) {
        if (event.available_timestamp_us < prior.available_timestamp_us) {
          throw new Error(
            `INVALID_REVISION_CAUSALITY: revised headline for (${extKey}) has available_timestamp_us (${event.available_timestamp_us}) earlier than original (${prior.available_timestamp_us})`,
          );
        }
        this.revisions.push(
          deepFreeze({
            source: event.source,
            external_id: event.external_id,
            original_event_id: prior.context_event_id,
            revised_event_id: event.context_event_id,
            original_available_timestamp_us: prior.available_timestamp_us,
            revised_available_timestamp_us: event.available_timestamp_us,
            original_content_hash: prior.content_hash,
            revised_content_hash: event.content_hash,
          }),
        );
      }
      this.latestByExternalKey.set(extKey, event);
    }

    this.byId.set(event.context_event_id, event);
    this.isDirty = true;
  }

  public addMany(events: readonly Readonly<CanonicalContextEvent>[]): void {
    // Sort batch chronologically so multi-event ingestion is permutation-invariant for valid revisions
    const ordered = [...events].sort(compareCanonicalEvents);
    for (const ev of ordered) {
      this.add(ev);
    }
  }

  public get size(): number {
    return this.byId.size;
  }

  public get detectedRevisions(): readonly Readonly<SilentHeadlineRevisionRecord>[] {
    return [...this.revisions];
  }

  public clear(): void {
    this.byId.clear();
    this.latestByExternalKey.clear();
    this.revisions.length = 0;
    this.sortedEvents = [];
    this.isDirty = false;
  }

  private ensureSorted(): void {
    if (!this.isDirty) return;
    this.sortedEvents = [...this.byId.values()].sort(compareCanonicalEvents);
    this.isDirty = false;
  }

  /** First index with available_timestamp_us >= targetUs. */
  private lowerBound(targetUs: number): number {
    let lo = 0;
    let hi = this.sortedEvents.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.sortedEvents[mid].available_timestamp_us < targetUs) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  }

  /** First index with available_timestamp_us > targetUs. */
  private upperBound(targetUs: number): number {
    let lo = 0;
    let hi = this.sortedEvents.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.sortedEvents[mid].available_timestamp_us <= targetUs) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  }

  /**
   * Returns all events with startInclusiveUs <= available_timestamp_us <= endInclusiveUs.
   * Strictly prevents look-ahead beyond endInclusiveUs.
   */
  public queryRange(
    startInclusiveUs: number,
    endInclusiveUs: number,
  ): readonly Readonly<CanonicalContextEvent>[] {
    if (!Number.isSafeInteger(startInclusiveUs) || !Number.isSafeInteger(endInclusiveUs)) {
      throw new Error(
        `INVALID_QUERY_RANGE: timestamps must be safe integers (${String(startInclusiveUs)}, ${String(endInclusiveUs)})`,
      );
    }
    if (endInclusiveUs < startInclusiveUs) {
      return [];
    }
    this.ensureSorted();
    const startIdx = this.lowerBound(startInclusiveUs);
    const endIdx = this.upperBound(endInclusiveUs);
    return this.sortedEvents.slice(startIdx, endIdx);
  }

  /** Counts events in (startExclusiveUs, endInclusiveUs] in O(log N) without allocating slices. */
  public countHalfOpen(startExclusiveUs: number, endInclusiveUs: number): number {
    if (endInclusiveUs <= startExclusiveUs) return 0;
    this.ensureSorted();
    const startIdx = this.upperBound(startExclusiveUs);
    const endIdx = this.upperBound(endInclusiveUs);
    return Math.max(0, endIdx - startIdx);
  }

  public allEvents(): readonly Readonly<CanonicalContextEvent>[] {
    this.ensureSorted();
    return [...this.sortedEvents];
  }
}
