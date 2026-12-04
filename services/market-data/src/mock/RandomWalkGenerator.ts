/**
 * Deterministic Pseudo-Random Number Generator and Geometric Brownian Motion.
 * Uses Mulberry32 algorithm and Box-Muller transformation for normal variates.
 */

export class Mulberry32 {
  private state: number;

  constructor(seed: number) {
    this.state = (seed >>> 0) || 1;
  }

  /** Returns pseudo-random float in [0, 1) */
  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}

export interface GBMConfig {
  seed: number;
  initialPrice: number;
  annualMu: number;       // Drift rate (e.g. 0.05 for 5%)
  annualSigma: number;    // Volatility (e.g. 0.60 for 60% crypto vol)
  timeStepSeconds: number;// Interval between steps
}

export class GeometricBrownianMotion {
  private prng: Mulberry32;
  private currentPrice: number;
  private readonly drift: number;
  private readonly vol: number;
  private hasSpare: boolean = false;
  private spare: number = 0;

  constructor(config: GBMConfig) {
    this.prng = new Mulberry32(config.seed);
    this.currentPrice = config.initialPrice;

    // Seconds in 365-day crypto year: 365 * 24 * 3600 = 31,536,000
    const dt = config.timeStepSeconds / 31536000;
    this.drift = (config.annualMu - 0.5 * config.annualSigma * config.annualSigma) * dt;
    this.vol = config.annualSigma * Math.sqrt(dt);
  }

  /** Standard normal distribution Z ~ N(0, 1) via Box-Muller transform */
  private nextGaussian(): number {
    if (this.hasSpare) {
      this.hasSpare = false;
      return this.spare;
    }

    let u1 = this.prng.next();
    let u2 = this.prng.next();
    // Avoid log(0)
    while (u1 <= 1e-15) {
      u1 = this.prng.next();
    }

    const radius = Math.sqrt(-2.0 * Math.log(u1));
    const theta = 2.0 * Math.PI * u2;

    this.spare = radius * Math.sin(theta);
    this.hasSpare = true;
    return radius * Math.cos(theta);
  }

  /** Generates next price value */
  nextPrice(): number {
    const z = this.nextGaussian();
    const returnVal = Math.exp(this.drift + this.vol * z);
    this.currentPrice *= returnVal;
    return this.currentPrice;
  }

  getCurrentPrice(): number {
    return this.currentPrice;
  }
}
