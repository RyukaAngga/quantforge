/**
 * QuantForge Phase 6b — Deterministic Monotonic SimulationClock (§7 / P6-R51, P6-R59).
 *
 * Strictly event-driven. ZERO wall-clock time calls.
 */

import {
  assertSafeTimestamp,
  safeAddTimestamp,
  TimestampOverflowError,
} from '@quantforge/signal-engine';

export { assertSafeTimestamp, safeAddTimestamp, TimestampOverflowError };

export class SimulationClock {
  private currentTimeUs = 0;

  constructor(initialTimeUs = 0) {
    this.currentTimeUs = assertSafeTimestamp(initialTimeUs, 'initial_simulation_time_us');
  }

  /** Monotonic advance: t_sim_clock = max(t_sim_clock, t_event). */
  public advance(eventTimeUs: number): number {
    const validated = assertSafeTimestamp(eventTimeUs, 'event_time_us');
    if (validated > this.currentTimeUs) {
      this.currentTimeUs = validated;
    }
    return this.currentTimeUs;
  }

  public nowUs(): number {
    return this.currentTimeUs;
  }
}
