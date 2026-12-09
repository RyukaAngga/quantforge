/**
 * QuantForge Phase 7 (Bagian 1) — Deterministic Source Reliability Registry.
 *
 * Assigns transparent, tiered credibility scores to official institutions (Fed, White House,
 * BLS, SEC, Bank Indonesia, BPS, BEI/IDX), global wire agencies, established global &
 * Indonesian financial media, specialist analytics, and unverified social feeds, with an
 * explicit clickbait/rumor penalty.
 */

import { deepFreeze } from '@quantforge/signal-engine';
import type { SourceReliabilityAssessment, SourceTier } from '../types.js';

interface KnownSourceEntry {
  readonly canonical_id: string;
  readonly tier: SourceTier;
  readonly base_reliability: number;
}

const TIER_DEFAULT_SCORE: Readonly<Record<SourceTier, number>> = Object.freeze({
  TIER_1_OFFICIAL: 0.95,
  TIER_2_ESTABLISHED_MEDIA: 0.80,
  TIER_3_SPECIALIST_ANALYTICS: 0.65,
  TIER_4_SOCIAL_UNVERIFIED: 0.30,
  UNKNOWN: 0.25,
});

const KNOWN_SOURCES: Readonly<Record<string, KnownSourceEntry>> = Object.freeze({
  // Tier 1: Official Central Banks, Regulators, Government Statistics, Global Wire Services
  'federal_reserve': { canonical_id: 'federal_reserve', tier: 'TIER_1_OFFICIAL', base_reliability: 1.0 },
  'fed': { canonical_id: 'federal_reserve', tier: 'TIER_1_OFFICIAL', base_reliability: 1.0 },
  'fomc': { canonical_id: 'federal_reserve', tier: 'TIER_1_OFFICIAL', base_reliability: 1.0 },
  'white_house': { canonical_id: 'white_house', tier: 'TIER_1_OFFICIAL', base_reliability: 0.98 },
  'us_treasury': { canonical_id: 'us_treasury', tier: 'TIER_1_OFFICIAL', base_reliability: 0.98 },
  'bls': { canonical_id: 'bls', tier: 'TIER_1_OFFICIAL', base_reliability: 1.0 },
  'bea': { canonical_id: 'bea', tier: 'TIER_1_OFFICIAL', base_reliability: 1.0 },
  'sec': { canonical_id: 'sec', tier: 'TIER_1_OFFICIAL', base_reliability: 0.98 },
  'cftc': { canonical_id: 'cftc', tier: 'TIER_1_OFFICIAL', base_reliability: 0.98 },
  'ecb': { canonical_id: 'ecb', tier: 'TIER_1_OFFICIAL', base_reliability: 0.98 },
  'boj': { canonical_id: 'boj', tier: 'TIER_1_OFFICIAL', base_reliability: 0.98 },
  'bank_indonesia': { canonical_id: 'bank_indonesia', tier: 'TIER_1_OFFICIAL', base_reliability: 0.98 },
  'bi': { canonical_id: 'bank_indonesia', tier: 'TIER_1_OFFICIAL', base_reliability: 0.98 },
  'bps': { canonical_id: 'bps', tier: 'TIER_1_OFFICIAL', base_reliability: 0.98 },
  'idx': { canonical_id: 'idx', tier: 'TIER_1_OFFICIAL', base_reliability: 0.96 },
  'bei': { canonical_id: 'idx', tier: 'TIER_1_OFFICIAL', base_reliability: 0.96 },
  'ojk': { canonical_id: 'ojk', tier: 'TIER_1_OFFICIAL', base_reliability: 0.96 },
  'reuters': { canonical_id: 'reuters', tier: 'TIER_1_OFFICIAL', base_reliability: 0.95 },
  'bloomberg': { canonical_id: 'bloomberg', tier: 'TIER_1_OFFICIAL', base_reliability: 0.95 },
  'ap': { canonical_id: 'ap', tier: 'TIER_1_OFFICIAL', base_reliability: 0.92 },

  // Tier 2: Established Global & Indonesian Financial Media
  'wsj': { canonical_id: 'wsj', tier: 'TIER_2_ESTABLISHED_MEDIA', base_reliability: 0.86 },
  'wall_street_journal': { canonical_id: 'wsj', tier: 'TIER_2_ESTABLISHED_MEDIA', base_reliability: 0.86 },
  'financial_times': { canonical_id: 'financial_times', tier: 'TIER_2_ESTABLISHED_MEDIA', base_reliability: 0.86 },
  'ft': { canonical_id: 'financial_times', tier: 'TIER_2_ESTABLISHED_MEDIA', base_reliability: 0.86 },
  'cnbc': { canonical_id: 'cnbc', tier: 'TIER_2_ESTABLISHED_MEDIA', base_reliability: 0.82 },
  'cnbc_indonesia': { canonical_id: 'cnbc_indonesia', tier: 'TIER_2_ESTABLISHED_MEDIA', base_reliability: 0.80 },
  'kontan': { canonical_id: 'kontan', tier: 'TIER_2_ESTABLISHED_MEDIA', base_reliability: 0.82 },
  'bisnis_indonesia': { canonical_id: 'bisnis_indonesia', tier: 'TIER_2_ESTABLISHED_MEDIA', base_reliability: 0.82 },
  'bisnis': { canonical_id: 'bisnis_indonesia', tier: 'TIER_2_ESTABLISHED_MEDIA', base_reliability: 0.82 },
  'investor_daily': { canonical_id: 'investor_daily', tier: 'TIER_2_ESTABLISHED_MEDIA', base_reliability: 0.78 },
  'kitco': { canonical_id: 'kitco', tier: 'TIER_2_ESTABLISHED_MEDIA', base_reliability: 0.80 },
  'forexlive': { canonical_id: 'forexlive', tier: 'TIER_2_ESTABLISHED_MEDIA', base_reliability: 0.80 },
  'fxstreet': { canonical_id: 'fxstreet', tier: 'TIER_2_ESTABLISHED_MEDIA', base_reliability: 0.76 },
  'coindesk': { canonical_id: 'coindesk', tier: 'TIER_2_ESTABLISHED_MEDIA', base_reliability: 0.80 },
  'the_block': { canonical_id: 'the_block', tier: 'TIER_2_ESTABLISHED_MEDIA', base_reliability: 0.80 },
  'marketwatch': { canonical_id: 'marketwatch', tier: 'TIER_2_ESTABLISHED_MEDIA', base_reliability: 0.78 },
  'yahoo_finance': { canonical_id: 'yahoo_finance', tier: 'TIER_2_ESTABLISHED_MEDIA', base_reliability: 0.75 },

  // Tier 3: Specialist Quantitative / On-Chain / Economic Calendar Analytics
  'glassnode': { canonical_id: 'glassnode', tier: 'TIER_3_SPECIALIST_ANALYTICS', base_reliability: 0.70 },
  'cryptoquant': { canonical_id: 'cryptoquant', tier: 'TIER_3_SPECIALIST_ANALYTICS', base_reliability: 0.70 },
  'trading_economics': { canonical_id: 'trading_economics', tier: 'TIER_3_SPECIALIST_ANALYTICS', base_reliability: 0.72 },
  'investing_com': { canonical_id: 'investing_com', tier: 'TIER_3_SPECIALIST_ANALYTICS', base_reliability: 0.68 },
  'cointelegraph': { canonical_id: 'cointelegraph', tier: 'TIER_3_SPECIALIST_ANALYTICS', base_reliability: 0.62 },
  'stockbit': { canonical_id: 'stockbit', tier: 'TIER_3_SPECIALIST_ANALYTICS', base_reliability: 0.62 },

  // Tier 4: Unverified Social & Viral Public Discussion
  'x': { canonical_id: 'x_social', tier: 'TIER_4_SOCIAL_UNVERIFIED', base_reliability: 0.30 },
  'twitter': { canonical_id: 'x_social', tier: 'TIER_4_SOCIAL_UNVERIFIED', base_reliability: 0.30 },
  'x_social': { canonical_id: 'x_social', tier: 'TIER_4_SOCIAL_UNVERIFIED', base_reliability: 0.30 },
  'truth_social': { canonical_id: 'truth_social', tier: 'TIER_4_SOCIAL_UNVERIFIED', base_reliability: 0.35 },
  'reddit': { canonical_id: 'reddit', tier: 'TIER_4_SOCIAL_UNVERIFIED', base_reliability: 0.28 },
  'telegram': { canonical_id: 'telegram', tier: 'TIER_4_SOCIAL_UNVERIFIED', base_reliability: 0.25 },
  'discord': { canonical_id: 'discord', tier: 'TIER_4_SOCIAL_UNVERIFIED', base_reliability: 0.25 },
  'forum': { canonical_id: 'forum', tier: 'TIER_4_SOCIAL_UNVERIFIED', base_reliability: 0.20 },
});

const RUMOR_PATTERNS: readonly { readonly tag: string; readonly regex: RegExp; readonly penalty: number }[] = [
  { tag: 'RUMOR_UNCONFIRMED', regex: /\b(rumor|rumour|unconfirmed|allegedly|hearsay|katanya|isu\s+liar|belum\s+terkonfirmasi)\b/i, penalty: 0.20 },
  { tag: 'HYPE_SHILL_CLICKBAIT', regex: /\b(100x|1000x|guaranteed\s+profit|to\s+the\s+moon|auto\s+cuan|pasti\s+naik|pasti\s+kaya)\b/i, penalty: 0.25 },
  { tag: 'EXCESSIVE_PUNCTUATION', regex: /[!?]{3,}/, penalty: 0.10 },
];

export function normalizeSourceKey(rawSource: string): string {
  return rawSource
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export class SourceReliabilityRegistry {
  private readonly customSources = new Map<string, KnownSourceEntry>();

  public registerSource(
    sourceKey: string,
    tier: SourceTier,
    baseReliability?: number,
  ): void {
    const key = normalizeSourceKey(sourceKey);
    if (key.length === 0) {
      throw new Error('INVALID_SOURCE_KEY: sourceKey must contain alphanumeric characters');
    }
    const score = baseReliability ?? TIER_DEFAULT_SCORE[tier];
    if (!Number.isFinite(score) || score <= 0 || score > 1) {
      throw new Error(
        `INVALID_SOURCE_RELIABILITY: baseReliability must be in (0, 1] (received: ${String(score)})`,
      );
    }
    this.customSources.set(key, {
      canonical_id: key,
      tier,
      base_reliability: score,
    });
  }

  public assess(rawSource: string, headline: string): Readonly<SourceReliabilityAssessment> {
    if (typeof rawSource !== 'string' || rawSource.trim().length === 0) {
      throw new Error('INVALID_SOURCE_NAME: source must be a non-empty string');
    }

    const key = normalizeSourceKey(rawSource);
    const entry =
      this.customSources.get(key) ??
      (Object.prototype.hasOwnProperty.call(KNOWN_SOURCES, key) ? KNOWN_SOURCES[key] : undefined);

    const normalizedId = entry ? entry.canonical_id : key || 'unknown';
    const tier: SourceTier = entry ? entry.tier : 'UNKNOWN';
    const baseReliability = entry ? entry.base_reliability : TIER_DEFAULT_SCORE.UNKNOWN;

    let penalty = 0;
    const penaltyReasons: string[] = [];

    for (const rule of RUMOR_PATTERNS) {
      if (rule.regex.test(headline)) {
        penalty += rule.penalty;
        penaltyReasons.push(rule.tag);
      }
    }

    // Excessive ALL-CAPS headline penalty (only for headlines >= 20 alpha chars)
    const letters = headline.replace(/[^a-zA-Z]/g, '');
    if (letters.length >= 20) {
      const upperCount = letters.replace(/[^A-Z]/g, '').length;
      if (upperCount / letters.length > 0.75) {
        penalty += 0.10;
        penaltyReasons.push('EXCESSIVE_ALL_CAPS');
      }
    }

    const clampedPenalty = Math.min(0.60, Number(penalty.toFixed(6)));
    const finalScore = Math.max(0.05, Number((baseReliability - clampedPenalty).toFixed(6)));

    return deepFreeze({
      normalized_source_id: normalizedId,
      source_tier: tier,
      base_reliability: baseReliability,
      clickbait_penalty: clampedPenalty,
      reliability_score: finalScore,
      penalty_reasons: penaltyReasons,
    });
  }
}
