/**
 * QuantForge Phase 6 — Strengthened M2 Gate Validator Test Suite
 *
 * Verifies:
 *  - Public export of validateSignalThresholdFields through @quantforge/signal-engine
 *  - Valid inputs, exact boundary values, explicit zero values, invalid values,
 *    NaN, +/-Infinity, floats, unsafe integers, and non-object/non-number inputs
 *  - -0 normalization on both validateSignalThresholdFields & createSignalEngineConfig
 *  - Deep immutability (strict-mode mutation throw)
 *  - Exact-string whitespace policy & deterministic signal_config_hash sensitivity
 */

import { describe, it, expect } from 'vitest';
import {
  DEFAULT_P_META_THRESHOLD,
  DEFAULT_MIN_PREDICTED_RETURN,
  DEFAULT_MAX_STALE_TOLERANCE_US,
  DEFAULT_SIGNAL_ENGINE_VERSION,
  validateSignalThresholdFields,
  createSignalEngineConfig,
  type SignalThresholdConfig,
} from '@quantforge/signal-engine';

describe('Phase 6 M2 Gate — validateSignalThresholdFields & SignalEngineConfig', () => {
  it('exports validateSignalThresholdFields and createSignalEngineConfig from @quantforge/signal-engine', () => {
    expect(typeof validateSignalThresholdFields).toBe('function');
    expect(typeof createSignalEngineConfig).toBe('function');
    expect(DEFAULT_P_META_THRESHOLD).toBe(0.5);
    expect(DEFAULT_MIN_PREDICTED_RETURN).toBe(0.0);
    expect(DEFAULT_MAX_STALE_TOLERANCE_US).toBe(300_000_000);
    expect(DEFAULT_SIGNAL_ENGINE_VERSION).toBe('v1.0.0');
  });

  describe('valid inputs, explicit zeros, and exact boundary conditions', () => {
    it('accepts default values and returns deeply frozen threshold config', () => {
      const validated = validateSignalThresholdFields({
        p_meta_threshold: DEFAULT_P_META_THRESHOLD,
        min_predicted_return: DEFAULT_MIN_PREDICTED_RETURN,
        max_stale_tolerance_us: DEFAULT_MAX_STALE_TOLERANCE_US,
      });

      expect(validated).toEqual({
        p_meta_threshold: 0.5,
        min_predicted_return: 0.0,
        max_stale_tolerance_us: 300_000_000,
      });
      expect(Object.isFrozen(validated)).toBe(true);
      expect(() => {
        (validated as { p_meta_threshold: number }).p_meta_threshold = 0.9;
      }).toThrow(TypeError);
    });

    it('accepts exact lower boundaries: p_meta=0.0, negative finite min_predicted_return, max_stale=0', () => {
      const validated = validateSignalThresholdFields({
        p_meta_threshold: 0.0,
        min_predicted_return: -0.025,
        max_stale_tolerance_us: 0,
      });

      expect(validated.p_meta_threshold).toBe(0);
      expect(validated.min_predicted_return).toBe(-0.025);
      expect(validated.max_stale_tolerance_us).toBe(0);
    });

    it('accepts exact upper boundaries: p_meta=1.0, positive finite min_predicted_return, max_stale=MAX_SAFE_INTEGER', () => {
      const validated = validateSignalThresholdFields({
        p_meta_threshold: 1.0,
        min_predicted_return: 0.15,
        max_stale_tolerance_us: Number.MAX_SAFE_INTEGER,
      });

      expect(validated.p_meta_threshold).toBe(1.0);
      expect(validated.min_predicted_return).toBe(0.15);
      expect(validated.max_stale_tolerance_us).toBe(Number.MAX_SAFE_INTEGER);
    });

    it('preserves explicit zero values in createSignalEngineConfig without falling back to defaults', () => {
      const zeroCfg = createSignalEngineConfig({
        p_meta_threshold: 0,
        min_predicted_return: 0,
        max_stale_tolerance_us: 0,
      });

      expect(Object.is(zeroCfg.p_meta_threshold, 0)).toBe(true);
      expect(Object.is(zeroCfg.min_predicted_return, 0)).toBe(true);
      expect(Object.is(zeroCfg.max_stale_tolerance_us, 0)).toBe(true);
    });

    it('normalizes -0 to +0 across threshold fields and createSignalEngineConfig output without altering hash', () => {
      const negZero = validateSignalThresholdFields({
        p_meta_threshold: -0,
        min_predicted_return: -0,
        max_stale_tolerance_us: -0,
      });

      expect(Object.is(negZero.p_meta_threshold, 0)).toBe(true);
      expect(Object.is(negZero.min_predicted_return, 0)).toBe(true);
      expect(Object.is(negZero.max_stale_tolerance_us, 0)).toBe(true);

      const cfgA = createSignalEngineConfig({
        p_meta_threshold: -0,
        min_predicted_return: -0,
        max_stale_tolerance_us: -0,
      });
      const cfgB = createSignalEngineConfig({
        p_meta_threshold: 0,
        min_predicted_return: 0,
        max_stale_tolerance_us: 0,
      });
      expect(Object.is(cfgA.p_meta_threshold, 0)).toBe(true);
      expect(Object.is(cfgA.min_predicted_return, 0)).toBe(true);
      expect(Object.is(cfgA.max_stale_tolerance_us, 0)).toBe(true);
      expect(cfgA.signal_config_hash).toBe(cfgB.signal_config_hash);
    });
  });

  describe('invalid p_meta_threshold rejection', () => {
    const invalidPMetaValues = [
      -0.0001,
      -1,
      1.0001,
      2,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ];

    for (const bad of invalidPMetaValues) {
      it(`rejects p_meta_threshold = ${String(bad)}`, () => {
        expect(() =>
          validateSignalThresholdFields({
            p_meta_threshold: bad,
            min_predicted_return: 0.0,
            max_stale_tolerance_us: 300_000_000,
          }),
        ).toThrow(/p_meta_threshold/);
      });
    }
  });

  describe('invalid min_predicted_return rejection', () => {
    const invalidReturns = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ];

    for (const bad of invalidReturns) {
      it(`rejects min_predicted_return = ${String(bad)}`, () => {
        expect(() =>
          validateSignalThresholdFields({
            p_meta_threshold: 0.5,
            min_predicted_return: bad,
            max_stale_tolerance_us: 300_000_000,
          }),
        ).toThrow(/min_predicted_return/);
      });
    }
  });

  describe('invalid max_stale_tolerance_us rejection', () => {
    const invalidStaleValues = [
      -1,
      -100,
      1.5,
      0.001,
      Number.MAX_SAFE_INTEGER + 1,
      1e20,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ];

    for (const bad of invalidStaleValues) {
      it(`rejects max_stale_tolerance_us = ${String(bad)}`, () => {
        expect(() =>
          validateSignalThresholdFields({
            p_meta_threshold: 0.5,
            min_predicted_return: 0.0,
            max_stale_tolerance_us: bad,
          }),
        ).toThrow(/max_stale_tolerance_us/);
      });
    }
  });

  describe('runtime non-object / non-number & createSignalEngineConfig option validation', () => {
    it('rejects null or non-object input to validateSignalThresholdFields', () => {
      expect(() =>
        validateSignalThresholdFields(null as unknown as SignalThresholdConfig),
      ).toThrow(/threshold config object is required/);
      expect(() =>
        validateSignalThresholdFields(
          undefined as unknown as SignalThresholdConfig,
        ),
      ).toThrow(/threshold config object is required/);
    });

    it('rejects non-number threshold values at runtime', () => {
      expect(() =>
        validateSignalThresholdFields({
          p_meta_threshold: '0.5' as unknown as number,
          min_predicted_return: 0,
          max_stale_tolerance_us: 0,
        }),
      ).toThrow(/p_meta_threshold/);
    });

    it('rejects invalid threshold options passed directly to createSignalEngineConfig', () => {
      expect(() => createSignalEngineConfig({ p_meta_threshold: 1.5 })).toThrow(
        /p_meta_threshold/,
      );
      expect(() =>
        createSignalEngineConfig({ min_predicted_return: Number.NaN }),
      ).toThrow(/min_predicted_return/);
      expect(() =>
        createSignalEngineConfig({ max_stale_tolerance_us: -5 }),
      ).toThrow(/max_stale_tolerance_us/);
    });
  });

  describe('createSignalEngineConfig & hash determinism', () => {
    it('rejects empty or whitespace-only engine_version and preserves valid non-empty strings verbatim', () => {
      expect(() => createSignalEngineConfig({ engine_version: '' })).toThrow(
        /engine_version/,
      );
      expect(() => createSignalEngineConfig({ engine_version: '   ' })).toThrow(
        /engine_version/,
      );

      // Exact-string whitespace policy (F-07): non-empty strings are not silently trimmed
      const exact = createSignalEngineConfig({ engine_version: 'v1.0.0' });
      const padded = createSignalEngineConfig({ engine_version: ' v1.0.0 ' });
      expect(padded.engine_version).toBe(' v1.0.0 ');
      expect(padded.signal_config_hash).not.toBe(exact.signal_config_hash);
    });

    it('produces deterministic 64-char SHA-256 signal_config_hash and enforces strict freeze', () => {
      const c1 = createSignalEngineConfig();
      const c2 = createSignalEngineConfig({
        p_meta_threshold: DEFAULT_P_META_THRESHOLD,
        min_predicted_return: DEFAULT_MIN_PREDICTED_RETURN,
        max_stale_tolerance_us: DEFAULT_MAX_STALE_TOLERANCE_US,
        engine_version: DEFAULT_SIGNAL_ENGINE_VERSION,
      });

      expect(c1.signal_config_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(c1.signal_config_hash).toBe(c2.signal_config_hash);
      expect(Object.isFrozen(c1)).toBe(true);
      expect(() => {
        (c1 as { engine_version: string }).engine_version = 'mutated';
      }).toThrow(TypeError);
    });

    it('changes signal_config_hash when any single configuration field is mutated', () => {
      const base = createSignalEngineConfig();

      const diffPMeta = createSignalEngineConfig({ p_meta_threshold: 0.55 });
      const diffMinRet = createSignalEngineConfig({ min_predicted_return: 0.001 });
      const diffStale = createSignalEngineConfig({ max_stale_tolerance_us: 60_000_000 });
      const diffVersion = createSignalEngineConfig({ engine_version: 'v1.0.1' });

      const hashes = new Set([
        base.signal_config_hash,
        diffPMeta.signal_config_hash,
        diffMinRet.signal_config_hash,
        diffStale.signal_config_hash,
        diffVersion.signal_config_hash,
      ]);
      expect(hashes.size).toBe(5);
    });
  });
});
