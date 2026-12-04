import { describe, it, expect } from 'vitest';
import { ScaleAwareDecimalMath } from '../../services/market-state/src/index.js';

describe('ScaleAwareDecimalMath (Exact Financial Decimal Engine)', () => {
  it('parses and formats standard decimal strings without floating point loss', () => {
    const val = '50123.45';
    const parsed = ScaleAwareDecimalMath.parse(val);

    expect(parsed.coefficient).toBe(5012345n);
    expect(parsed.scale).toBe(2);
    expect(ScaleAwareDecimalMath.format(parsed)).toBe('50123.45');
  });

  it('correctly handles integer-only decimal strings', () => {
    const val = '1000';
    const parsed = ScaleAwareDecimalMath.parse(val);

    expect(parsed.coefficient).toBe(1000n);
    expect(parsed.scale).toBe(0);
    expect(ScaleAwareDecimalMath.format(parsed)).toBe('1000');
  });

  it('correctly handles negative decimal strings', () => {
    const val = '-45.678';
    const parsed = ScaleAwareDecimalMath.parse(val);

    expect(parsed.coefficient).toBe(-45678n);
    expect(parsed.scale).toBe(3);
    expect(ScaleAwareDecimalMath.format(parsed)).toBe('-45.678');
  });

  it('rejects malformed and non-decimal strings', () => {
    expect(() => ScaleAwareDecimalMath.parse('')).toThrow();
    expect(() => ScaleAwareDecimalMath.parse('abc')).toThrow();
    expect(() => ScaleAwareDecimalMath.parse('12.34.56')).toThrow();
    expect(() => ScaleAwareDecimalMath.parse('1e10')).toThrow();
    expect(() => ScaleAwareDecimalMath.parse('NaN')).toThrow();
  });

  it('adds decimal values with same and different scales without floating-point drift (0.1 + 0.2 = 0.3)', () => {
    const d1 = ScaleAwareDecimalMath.parse('0.1');
    const d2 = ScaleAwareDecimalMath.parse('0.2');
    const sum = ScaleAwareDecimalMath.add(d1, d2);

    expect(ScaleAwareDecimalMath.format(sum)).toBe('0.3');
    expect(sum.coefficient).toBe(3n);
    expect(sum.scale).toBe(1);

    // Different scales: 1.5 + 0.0025 = 1.5025
    const a = ScaleAwareDecimalMath.parse('1.5');
    const b = ScaleAwareDecimalMath.parse('0.0025');
    const diffScaleSum = ScaleAwareDecimalMath.add(a, b);

    expect(ScaleAwareDecimalMath.format(diffScaleSum)).toBe('1.5025');
    expect(diffScaleSum.scale).toBe(4);
    expect(diffScaleSum.coefficient).toBe(15025n);
  });

  it('subtracts decimal values with exact scale alignment', () => {
    const a = ScaleAwareDecimalMath.parse('10.500');
    const b = ScaleAwareDecimalMath.parse('0.25');
    const diff = ScaleAwareDecimalMath.subtract(a, b);

    expect(ScaleAwareDecimalMath.format(diff)).toBe('10.250');
    expect(diff.coefficient).toBe(10250n);
    expect(diff.scale).toBe(3);
  });

  it('performs exact multiplication without floating point rounding', () => {
    // Price: 50000.25 (scale 2), Quantity: 0.12345678 (scale 8)
    const price = ScaleAwareDecimalMath.parse('50000.25');
    const qty = ScaleAwareDecimalMath.parse('0.12345678');
    const quote = ScaleAwareDecimalMath.multiply(price, qty);

    expect(quote.scale).toBe(10);
    expect(quote.coefficient).toBe(61728698641950n);
    expect(ScaleAwareDecimalMath.format(quote)).toBe('6172.8698641950');
  });

  it('handles micro-price tokens with up to 18 decimal places without truncation', () => {
    const microPrice = ScaleAwareDecimalMath.parse('0.000000000000123456'); // 18 decimals
    const qty = ScaleAwareDecimalMath.parse('500.00'); // 2 decimals
    const quote = ScaleAwareDecimalMath.multiply(microPrice, qty);

    expect(quote.scale).toBe(20);
    expect(quote.coefficient).toBe(6172800000n);
    expect(ScaleAwareDecimalMath.format(quote)).toBe('0.00000000006172800000');
  });

  it('correctly compares decimal values across different scales', () => {
    const a = ScaleAwareDecimalMath.parse('50.0');
    const b = ScaleAwareDecimalMath.parse('50.00000');
    const c = ScaleAwareDecimalMath.parse('50.00001');

    expect(ScaleAwareDecimalMath.compare(a, b)).toBe(0);
    expect(ScaleAwareDecimalMath.compare(a, c)).toBe(-1);
    expect(ScaleAwareDecimalMath.compare(c, a)).toBe(1);

    expect(ScaleAwareDecimalMath.max(a, c)).toEqual(c);
    expect(ScaleAwareDecimalMath.min(a, c)).toEqual(a);
  });

  it('serializes and deserializes ScaleAwareDecimal cleanly', () => {
    const original = ScaleAwareDecimalMath.parse('123456.789012345678');
    const serialized = ScaleAwareDecimalMath.serialize(original);
    const deserialized = ScaleAwareDecimalMath.deserialize(serialized);

    expect(deserialized.coefficient).toBe(original.coefficient);
    expect(deserialized.scale).toBe(original.scale);
    expect(ScaleAwareDecimalMath.format(deserialized)).toBe('123456.789012345678');
  });
});
