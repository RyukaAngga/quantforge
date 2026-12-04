import { ScaleAwareDecimal, SerializedDecimal } from '../types.js';

const DECIMAL_REGEX = /^-?\d+(\.\d+)?$/;

function pow10n(exp: number): bigint {
  if (exp === 0) return 1n;
  let res = 1n;
  for (let i = 0; i < exp; i++) {
    res *= 10n;
  }
  return res;
}

export class ScaleAwareDecimalMath {
  /**
   * Parses an exact decimal string into a ScaleAwareDecimal.
   * Throws an error if the string is not a valid non-empty decimal representation.
   */
  static parse(val: string): ScaleAwareDecimal {
    if (typeof val !== 'string') {
      throw new Error(`ScaleAwareDecimal: expected string input, received: ${typeof val}`);
    }
    const trimmed = val.trim();
    if (!trimmed || !DECIMAL_REGEX.test(trimmed)) {
      throw new Error(`ScaleAwareDecimal: invalid decimal string format: "${val}"`);
    }

    const isNegative = trimmed.startsWith('-');
    const cleanStr = isNegative ? trimmed.slice(1) : trimmed;

    const dotIndex = cleanStr.indexOf('.');
    if (dotIndex === -1) {
      const coeff = BigInt(cleanStr);
      return {
        coefficient: isNegative ? -coeff : coeff,
        scale: 0,
      };
    }

    const intPart = cleanStr.slice(0, dotIndex);
    const fracPart = cleanStr.slice(dotIndex + 1);
    const scale = fracPart.length;

    const coeff = BigInt(intPart + fracPart);
    return {
      coefficient: isNegative ? -coeff : coeff,
      scale,
    };
  }

  /**
   * Formats a ScaleAwareDecimal back into its exact string representation.
   */
  static format(dec: ScaleAwareDecimal): string {
    const isNegative = dec.coefficient < 0n;
    const absCoeff = isNegative ? -dec.coefficient : dec.coefficient;
    const coeffStr = absCoeff.toString();

    let formatted: string;
    if (dec.scale === 0) {
      formatted = coeffStr;
    } else if (coeffStr.length <= dec.scale) {
      const leadingZeros = '0'.repeat(dec.scale - coeffStr.length);
      formatted = `0.${leadingZeros}${coeffStr}`;
    } else {
      const splitPos = coeffStr.length - dec.scale;
      const intPart = coeffStr.slice(0, splitPos);
      const fracPart = coeffStr.slice(splitPos);
      formatted = `${intPart}.${fracPart}`;
    }

    return isNegative ? `-${formatted}` : formatted;
  }

  /**
   * Exact addition with automatic scale alignment to max(a.scale, b.scale).
   */
  static add(a: ScaleAwareDecimal, b: ScaleAwareDecimal): ScaleAwareDecimal {
    const targetScale = Math.max(a.scale, b.scale);
    const alignedA = a.coefficient * pow10n(targetScale - a.scale);
    const alignedB = b.coefficient * pow10n(targetScale - b.scale);

    return {
      coefficient: alignedA + alignedB,
      scale: targetScale,
    };
  }

  /**
   * Exact subtraction with automatic scale alignment.
   */
  static subtract(a: ScaleAwareDecimal, b: ScaleAwareDecimal): ScaleAwareDecimal {
    const targetScale = Math.max(a.scale, b.scale);
    const alignedA = a.coefficient * pow10n(targetScale - a.scale);
    const alignedB = b.coefficient * pow10n(targetScale - b.scale);

    return {
      coefficient: alignedA - alignedB,
      scale: targetScale,
    };
  }

  /**
   * Exact multiplication: multiplies coefficients and sums scales.
   */
  static multiply(a: ScaleAwareDecimal, b: ScaleAwareDecimal): ScaleAwareDecimal {
    return {
      coefficient: a.coefficient * b.coefficient,
      scale: a.scale + b.scale,
    };
  }

  /**
   * Compares two decimals: returns -1 if a < b, 0 if a == b, 1 if a > b.
   */
  static compare(a: ScaleAwareDecimal, b: ScaleAwareDecimal): number {
    const targetScale = Math.max(a.scale, b.scale);
    const alignedA = a.coefficient * pow10n(targetScale - a.scale);
    const alignedB = b.coefficient * pow10n(targetScale - b.scale);

    if (alignedA < alignedB) return -1;
    if (alignedA > alignedB) return 1;
    return 0;
  }

  static max(a: ScaleAwareDecimal, b: ScaleAwareDecimal): ScaleAwareDecimal {
    return this.compare(a, b) >= 0 ? a : b;
  }

  static min(a: ScaleAwareDecimal, b: ScaleAwareDecimal): ScaleAwareDecimal {
    return this.compare(a, b) <= 0 ? a : b;
  }

  static zero(scale: number = 0): ScaleAwareDecimal {
    return {
      coefficient: 0n,
      scale,
    };
  }

  static serialize(dec: ScaleAwareDecimal): SerializedDecimal {
    return {
      coefficient: dec.coefficient.toString(),
      scale: dec.scale,
    };
  }

  static deserialize(ser: SerializedDecimal): ScaleAwareDecimal {
    return {
      coefficient: BigInt(ser.coefficient),
      scale: ser.scale,
    };
  }
}
