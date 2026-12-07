/**
 * Deterministic 32-bit PRNG (Mulberry32 seeded via SplitMix32).
 * Strictly pure & cross-platform reproducible; zero Math.random() calls.
 */
export class SeededRng {
  private state: number;

  constructor(seed: number) {
    if (!Number.isSafeInteger(seed)) {
      throw new Error(`INVALID_RNG_SEED: seed must be a safe integer (received: ${String(seed)})`);
    }
    // SplitMix32 avalanche initialization so adjacent integer seeds (1..100) decorrelate immediately
    let z = (seed + 0x9e3779b9) | 0;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
    this.state = (z ^ (z >>> 16)) >>> 0;
  }

  /** Returns a uniform float64 in [0, 1). */
  nextFloat(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Returns a uniform integer in [0, maxExclusive). */
  nextInt(maxExclusive: number): number {
    if (!Number.isSafeInteger(maxExclusive) || maxExclusive <= 0) {
      throw new Error(
        `INVALID_RNG_BOUND: maxExclusive must be > 0 (received: ${String(maxExclusive)})`,
      );
    }
    return Math.floor(this.nextFloat() * maxExclusive);
  }

  /** Standard normal N(0, 1) via Box-Muller transform. */
  nextGaussian(): number {
    let u1 = this.nextFloat();
    while (u1 <= 1e-15) u1 = this.nextFloat();
    const u2 = this.nextFloat();
    return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  }

  /** Samples `k` distinct indices uniformly from `[0 .. n - 1]` without replacement (partial Fisher-Yates). */
  sampleIndicesWithoutReplacement(n: number, k: number): number[] {
    if (k < 0 || k > n) {
      throw new Error(`INVALID_SAMPLE_SIZE: cannot sample k=${k} from n=${n}`);
    }
    if (k === 0) return [];
    const pool = new Int32Array(n);
    for (let i = 0; i < n; i++) pool[i] = i;
    const out = new Array<number>(k);
    for (let i = 0; i < k; i++) {
      const j = i + this.nextInt(n - i);
      const picked = pool[j];
      pool[j] = pool[i];
      out[i] = picked;
    }
    return out;
  }
}
