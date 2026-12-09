/**
 * QuantForge Phase 7 (Bagian 1) — Deterministic Local Context Classifier.
 *
 * Classifies RawContextItems into deeply frozen CanonicalContextEvents using 100% local,
 * zero-API financial NLP:
 *  - Strict timestamp causality check (available_timestamp_us >= published_timestamp_us)
 *  - Negation-aware & intensifier-aware phrase matching (bilingual EN + ID)
 *  - Policy Leader Speech detection (Fed Chair Powell, US President/Trump, Treasury, BI Governor)
 *  - 5-axis emotions (fear, greed, optimism, panic, uncertainty) & geopolitical risk score
 *  - Deterministic Macro Surprise calculation
 *  - Cross-asset macro-consistent directional bias across CRYPTO, XAUUSD_GOLD, FOREX_USD,
 *    US_EQUITIES, and ID_EQUITIES (IHSG/IDX)
 */

import {
  canonicalSerialize,
  compareIdentifier,
  deepFreeze,
  sha256Hex,
} from '@quantforge/signal-engine';
import {
  ALL_CONTEXT_ASSET_CLASSES,
  type AssetImpactAssessment,
  type CanonicalContextEvent,
  type ContextAssetClass,
  type ContextCategory,
  type CrossAssetImpactMap,
  type EmotionProfile,
  type ImpactHorizon,
  type MacroReleaseData,
  type RawContextItem,
} from '../types.js';
import { SourceReliabilityRegistry } from '../sources/SourceReliabilityRegistry.js';
import {
  ASSET_KEYWORD_GROUPS,
  INTENSIFIER_TOKENS,
  NEGATION_BIGRAMS,
  NEGATION_TOKENS,
  NON_MARKET_EXCLUSION_PATTERNS,
  PHRASE_RULES,
  POLICY_LEADER_PATTERNS,
  SPEECH_VERB_REGEX,
} from './FinancialLexicon.js';

function clamp(v: number, lo: number, hi: number): number {
  const c = Math.max(lo, Math.min(hi, v));
  return Object.is(c, -0) ? 0 : c;
}

function round6(v: number): number {
  const r = Math.round(v * 1_000_000) / 1_000_000;
  return Object.is(r, -0) ? 0 : r;
}

export function tokenizeText(text: string): readonly string[] {
  const cleaned = text
    .toLowerCase()
    .replace(/[^a-z0-9%\-\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length === 0) return [];
  return cleaned.split(' ');
}

function isPhraseNegated(lowerText: string, matchIndex: number): boolean {
  const prefix = lowerText.slice(Math.max(0, matchIndex - 32), matchIndex);
  for (const bg of NEGATION_BIGRAMS) {
    if (prefix.includes(bg)) return true;
  }
  const prevTokens = tokenizeText(prefix).slice(-3);
  return prevTokens.some((tok) => NEGATION_TOKENS.has(tok));
}

function isWordChar(code: number): boolean {
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 97 && code <= 122) // a-z (text is already lowercased)
  );
}

/** Finds the first whole-word occurrence of `phrase` in `lowerText` (avoids "corporate cuts" matching "rate cut"). */
function findPhraseWithWordBoundary(lowerText: string, phrase: string): number {
  let startPos = 0;
  while (startPos <= lowerText.length - phrase.length) {
    const idx = lowerText.indexOf(phrase, startPos);
    if (idx === -1) return -1;
    const beforeOk = idx === 0 || !isWordChar(lowerText.charCodeAt(idx - 1));
    const afterIdx = idx + phrase.length;
    const afterOk = afterIdx >= lowerText.length || !isWordChar(lowerText.charCodeAt(afterIdx));
    if (beforeOk && afterOk) return idx;
    startPos = idx + 1;
  }
  return -1;
}

function computeIntensifierScale(lowerText: string, matchIndex: number): number {
  const windowText = lowerText.slice(Math.max(0, matchIndex - 28), matchIndex + 24);
  const tokens = tokenizeText(windowText);
  let scale = 1.0;
  for (const tok of tokens) {
    if (!Object.prototype.hasOwnProperty.call(INTENSIFIER_TOKENS, tok)) continue;
    const mult = INTENSIFIER_TOKENS[tok];
    scale = mult > 1 ? Math.max(scale, mult) : Math.min(scale, mult);
  }
  return scale;
}

function computeMacroSurprise(
  release: Omit<MacroReleaseData, 'normalized_surprise'>,
): MacroReleaseData {
  if (!Number.isFinite(release.actual) || !Number.isFinite(release.forecast)) {
    throw new Error(
      `INVALID_MACRO_RELEASE: actual (${String(release.actual)}) and forecast (${String(release.forecast)}) must be finite numbers`,
    );
  }
  if (release.previous !== null && !Number.isFinite(release.previous)) {
    throw new Error(`INVALID_MACRO_RELEASE: previous must be finite or null`);
  }

  const denom = Math.max(Math.abs(release.forecast), 0.25);
  const rawDiff = (release.actual - release.forecast) / denom;
  const signed = release.higher_is_hawkish ? rawDiff : -rawDiff;
  // Smoothly compress large surprises via tanh into [-1, +1]
  const normalizedSurprise = round6(clamp(Math.tanh(signed * 2.5), -1, 1));

  return {
    indicator_name: release.indicator_name,
    country: release.country,
    actual: release.actual,
    forecast: release.forecast,
    previous: release.previous,
    higher_is_hawkish: release.higher_is_hawkish,
    normalized_surprise: normalizedSurprise,
  };
}

function assertValidTimestamps(publishedUs: number, availableUs: number): void {
  if (!Number.isSafeInteger(publishedUs) || publishedUs < 0) {
    throw new Error(
      `INVALID_CONTEXT_TIMESTAMP: published_timestamp_us must be a non-negative safe integer (received: ${String(publishedUs)})`,
    );
  }
  if (!Number.isSafeInteger(availableUs) || availableUs < 0) {
    throw new Error(
      `INVALID_CONTEXT_TIMESTAMP: available_timestamp_us must be a non-negative safe integer (received: ${String(availableUs)})`,
    );
  }
  if (availableUs < publishedUs) {
    throw new Error(
      `INVALID_CONTEXT_TIMESTAMP_CAUSALITY: available_timestamp_us (${availableUs}) cannot precede published_timestamp_us (${publishedUs})`,
    );
  }
}

export class DeterministicContextClassifier {
  private readonly registry: SourceReliabilityRegistry;

  constructor(registry?: SourceReliabilityRegistry) {
    this.registry = registry ?? new SourceReliabilityRegistry();
  }

  public classify(raw: RawContextItem): Readonly<CanonicalContextEvent> {
    if (typeof raw.title !== 'string' || raw.title.trim().length === 0) {
      throw new Error('INVALID_CONTEXT_ITEM: title must be a non-empty string');
    }
    assertValidTimestamps(raw.published_timestamp_us, raw.available_timestamp_us);

    const title = raw.title.trim();
    const body = (raw.body ?? '').trim();
    const fullText = body.length > 0 ? `${title}. ${body}` : title;
    const rawLowerText = fullText.toLowerCase();
    let lowerText = rawLowerText;
    for (const excl of NON_MARKET_EXCLUSION_PATTERNS) {
      lowerText = lowerText.replace(excl, (m) => ' '.repeat(m.length));
    }
    const tokens = tokenizeText(fullText);

    const reliability = this.registry.assess(raw.source, title);

    // 1. Detect policy leaders & speeches (Fed Chair Powell, US President/Trump, Treasury, BI Governor)
    const detectedLeaders: string[] = [];
    const leaderAffectedAssets = new Set<ContextAssetClass>();
    for (const lp of POLICY_LEADER_PATTERNS) {
      if (lp.regex.test(fullText)) {
        detectedLeaders.push(lp.leader_id);
        for (const a of lp.primary_assets) leaderAffectedAssets.add(a);
      }
    }
    detectedLeaders.sort(compareIdentifier);

    const isLeaderSpeech =
      detectedLeaders.length > 0 &&
      (SPEECH_VERB_REGEX.test(fullText) ||
        /\b(powell|trump|fomc|jackson\s+hole|rdg\s+bi)\b/i.test(title));

    // 2. Detect mentioned assets & symbols
    const mentionedAssets = new Set<ContextAssetClass>(leaderAffectedAssets);
    const symbolSet = new Set<string>(
      (raw.explicit_symbols ?? []).map((s) => s.trim().toUpperCase()).filter((s) => s.length > 0),
    );
    for (const group of ASSET_KEYWORD_GROUPS) {
      if (group.regex.test(fullText)) {
        mentionedAssets.add(group.asset);
      }
      for (const sp of group.symbol_patterns) {
        if (sp.regex.test(fullText)) {
          symbolSet.add(sp.symbol);
          mentionedAssets.add(group.asset);
        }
      }
    }

    // 3. Evaluate phrase rules with negation & intensifier handling
    let riskPolSum = 0;
    let riskPolWeight = 0;
    let hawkishSum = 0;
    let hawkishWeight = 0;
    let geoRiskMax = 0;

    let fear = 0;
    let greed = 0;
    let optimism = 0;
    let panic = 0;
    let uncertainty = 0;

    const overrideSums: Record<ContextAssetClass, number> = {
      CRYPTO: 0,
      XAUUSD_GOLD: 0,
      FOREX_USD: 0,
      US_EQUITIES: 0,
      ID_EQUITIES: 0,
    };
    const overrideCounts: Record<ContextAssetClass, number> = {
      CRYPTO: 0,
      XAUUSD_GOLD: 0,
      FOREX_USD: 0,
      US_EQUITIES: 0,
      ID_EQUITIES: 0,
    };

    const matchedRules: string[] = [];
    let categoryHint: ContextCategory | null = null;
    let horizonHint: ImpactHorizon | null = null;

    for (const rule of PHRASE_RULES) {
      const idx = findPhraseWithWordBoundary(lowerText, rule.phrase);
      if (idx === -1) continue;

      const negated = isPhraseNegated(lowerText, idx);
      const scale = computeIntensifierScale(lowerText, idx);
      const sign = negated ? -0.75 : 1.0;

      matchedRules.push(negated ? `NEG:${rule.id}` : rule.id);

      const effRisk = clamp(rule.risk_polarity * sign * scale, -1, 1);
      riskPolSum += effRisk;
      riskPolWeight += 1;

      if (rule.hawkish_bias !== undefined) {
        hawkishSum += clamp(rule.hawkish_bias * sign * scale, -1, 1);
        hawkishWeight += 1;
      }

      if (rule.geo_risk !== undefined && !negated) {
        geoRiskMax = Math.max(geoRiskMax, clamp(rule.geo_risk * scale, 0, 1));
      }

      if (rule.emotions) {
        if (!negated) {
          fear = Math.max(fear, clamp((rule.emotions.fear ?? 0) * scale, 0, 1));
          greed = Math.max(greed, clamp((rule.emotions.greed ?? 0) * scale, 0, 1));
          optimism = Math.max(optimism, clamp((rule.emotions.optimism ?? 0) * scale, 0, 1));
          panic = Math.max(panic, clamp((rule.emotions.panic ?? 0) * scale, 0, 1));
          uncertainty = Math.max(
            uncertainty,
            clamp((rule.emotions.uncertainty ?? 0) * scale, 0, 1),
          );
        } else {
          // Negating a fear/hawkish catalyst shifts mildly toward relief/uncertainty
          optimism = Math.max(optimism, clamp((rule.emotions.fear ?? 0) * 0.45, 0, 1));
          uncertainty = Math.max(uncertainty, 0.30);
        }
      }

      if (rule.asset_overrides) {
        for (const asset of ALL_CONTEXT_ASSET_CLASSES) {
          const ov = rule.asset_overrides[asset];
          if (ov !== undefined) {
            overrideSums[asset] += clamp(ov * sign * scale, -1, 1);
            overrideCounts[asset] += 1;
            mentionedAssets.add(asset);
          }
        }
      }

      if (categoryHint === null && rule.category_hint) {
        categoryHint = rule.category_hint;
      }
      if (horizonHint === null && rule.horizon_hint) {
        horizonHint = rule.horizon_hint;
      }
    }

    // 4. Incorporate structured Macro Release surprise if provided
    let macroRelease: MacroReleaseData | null = null;
    if (raw.macro_release) {
      macroRelease = computeMacroSurprise(raw.macro_release);
      hawkishSum += macroRelease.normalized_surprise * 1.2;
      hawkishWeight += 1.2;
      riskPolSum += -macroRelease.normalized_surprise * 0.75;
      riskPolWeight += 0.75;
      uncertainty = Math.max(uncertainty, Math.abs(macroRelease.normalized_surprise) * 0.6);
      if (macroRelease.normalized_surprise > 0.2) {
        fear = Math.max(fear, macroRelease.normalized_surprise * 0.65);
      } else if (macroRelease.normalized_surprise < -0.2) {
        optimism = Math.max(optimism, Math.abs(macroRelease.normalized_surprise) * 0.65);
      }
      matchedRules.push(`MACRO_SURPRISE:${macroRelease.indicator_name}`);
    }

    // 5. Finalize Category & Impact Horizon
    let category: ContextCategory;
    if (isLeaderSpeech) {
      category = 'POLICY_LEADER_SPEECH';
    } else if (categoryHint !== null) {
      category = categoryHint;
    } else if (macroRelease !== null) {
      if (/cpi|pce|ppi|inflation|inflasi/i.test(macroRelease.indicator_name)) {
        category = 'INFLATION_DATA';
      } else if (/nfp|payroll|unemployment|jobless|labor/i.test(macroRelease.indicator_name)) {
        category = 'LABOR_DATA';
      } else {
        category = 'MACRO_MONETARY';
      }
    } else if (reliability.source_tier === 'TIER_4_SOCIAL_UNVERIFIED') {
      category = 'SOCIAL_VIRAL_NARRATIVE';
    } else {
      category = 'GENERAL_MARKET_NEWS';
    }

    const impactHorizon: ImpactHorizon = isLeaderSpeech
      ? 'INTRADAY_HOURS'
      : horizonHint ??
        (category === 'SOCIAL_VIRAL_NARRATIVE' ? 'IMMEDIATE_MINUTES' : 'INTRADAY_HOURS');

    const rawSentiment =
      riskPolWeight > 0 ? round6(clamp(riskPolSum / riskPolWeight, -1, 1)) : 0;
    const hawkishScore =
      hawkishWeight > 0 ? round6(clamp(hawkishSum / hawkishWeight, -1, 1)) : 0;

    // Leader speech amplifies uncertainty & shock
    if (isLeaderSpeech) {
      uncertainty = Math.max(uncertainty, 0.55);
    }

    const emotions: EmotionProfile = {
      fear: round6(fear),
      greed: round6(greed),
      optimism: round6(optimism),
      panic: round6(panic),
      uncertainty: round6(uncertainty),
    };

    // 6. Compute Cross-Asset Directional Impacts (Macro + Geopolitical + Local IDX/US/Crypto mechanics)
    const isUsMacroEvent =
      category === 'POLICY_LEADER_SPEECH' ||
      category === 'MACRO_MONETARY' ||
      category === 'INFLATION_DATA' ||
      category === 'LABOR_DATA' ||
      category === 'GEOPOLITICAL_RISK';

    const hasGlobalLeader =
      detectedLeaders.includes('FED_CHAIR_POWELL') ||
      detectedLeaders.includes('US_PRESIDENT_WHITE_HOUSE') ||
      detectedLeaders.includes('US_TREASURY_SECRETARY') ||
      detectedLeaders.includes('ECB_PRESIDENT');

    // Avoid matching generic "bps" (basis points) on global Fed/macro headlines!
    const isIndonesiaSpecific =
      !hasGlobalLeader &&
      (detectedLeaders.includes('BI_GOVERNOR') ||
        /\b(ihsg|idx|bei|bank\s+indonesia|bi[\s-]rate|rupiah|asing\s+net|badan\s+pusat\s+statistik|bps\s+ri|bps\s+indonesia)\b/i.test(
          fullText,
        ));

    const impactsMutable: Record<ContextAssetClass, AssetImpactAssessment> = {} as Record<
      ContextAssetClass,
      AssetImpactAssessment
    >;

    for (const asset of ALL_CONTEXT_ASSET_CLASSES) {
      const explicitMention = mentionedAssets.has(asset);
      const hasOverride = overrideCounts[asset] > 0;

      // Determine relevance in [0, 1]
      let relevance = 0.15;
      if (explicitMention) {
        relevance = 1.0;
      } else if (isUsMacroEvent && !isIndonesiaSpecific) {
        // US macro / Fed / Geopolitical shocks transmit across all 5 asset classes
        relevance = asset === 'ID_EQUITIES' ? 0.80 : 0.90;
      } else if (isIndonesiaSpecific) {
        relevance = asset === 'ID_EQUITIES' ? 1.0 : asset === 'FOREX_USD' ? 0.55 : 0.10;
      }

      // Compute asset-specific directional bias
      let bias: number;
      if (hasOverride) {
        bias = overrideSums[asset] / overrideCounts[asset];
      } else if (Math.abs(hawkishScore) > 0.05) {
        // Real monetary policy transmission mechanics:
        // Hawkish (+) -> FOREX_USD UP, XAUUSD_GOLD DOWN, US_EQUITIES DOWN, ID_EQUITIES DOWN (EM outflow), CRYPTO DOWN
        switch (asset) {
          case 'FOREX_USD':
            bias = isIndonesiaSpecific ? -hawkishScore * 0.35 : hawkishScore * 0.90;
            break;
          case 'XAUUSD_GOLD':
            bias = isIndonesiaSpecific ? 0 : -hawkishScore * 0.85 + geoRiskMax * 0.65;
            break;
          case 'US_EQUITIES':
            bias = isIndonesiaSpecific ? 0 : -hawkishScore * 0.80;
            break;
          case 'ID_EQUITIES':
            bias = -hawkishScore * 0.85;
            break;
          case 'CRYPTO':
            bias = isIndonesiaSpecific ? 0 : -hawkishScore * 0.80;
            break;
        }
      } else {
        bias = rawSentiment;
        // Safe-haven Gold override on un-overridden geopolitical risk
        if (asset === 'XAUUSD_GOLD' && geoRiskMax >= 0.5) {
          bias = Math.max(bias, geoRiskMax * 0.75);
        }
      }

      const baseShock = Math.max(
        Math.abs(bias) * 0.75,
        geoRiskMax * 0.85,
        emotions.panic * 0.90,
      );
      const leaderBoost = isLeaderSpeech && relevance >= 0.75 ? 0.25 : 0;
      const shockIntensity = round6(clamp((baseShock + leaderBoost) * relevance, 0, 1));

      impactsMutable[asset] = {
        relevance: round6(relevance),
        directional_bias: round6(clamp(bias, -1, 1)),
        shock_intensity: shockIntensity,
      };
    }

    const assetImpacts: CrossAssetImpactMap = impactsMutable;
    const detectedSymbols = [...symbolSet].sort(compareIdentifier);
    matchedRules.sort(compareIdentifier);

    const contentHash = sha256Hex(
      canonicalSerialize({
        title_norm: title.toLowerCase().replace(/\s+/g, ' '),
        body_norm: body.toLowerCase().replace(/\s+/g, ' '),
      }),
    );

    const contextEventId = sha256Hex(
      canonicalSerialize({
        source: reliability.normalized_source_id,
        external_id: raw.external_id ?? null,
        published_timestamp_us: raw.published_timestamp_us,
        available_timestamp_us: raw.available_timestamp_us,
        content_hash: contentHash,
      }),
    );

    return deepFreeze({
      context_event_id: contextEventId,
      content_hash: contentHash,
      external_id: raw.external_id ?? null,
      source: reliability.normalized_source_id,
      source_reliability: reliability,

      published_timestamp_us: raw.published_timestamp_us,
      available_timestamp_us: raw.available_timestamp_us,

      title,
      body,
      normalized_tokens: tokens,
      detected_symbols: detectedSymbols,

      category,
      impact_horizon: impactHorizon,
      is_policy_leader_speech: isLeaderSpeech,
      detected_leaders: detectedLeaders,

      raw_sentiment: rawSentiment,
      emotions,
      geopolitical_risk_score: round6(geoRiskMax),
      macro_release: macroRelease,

      asset_impacts: assetImpacts,
      matched_rules: matchedRules,
    });
  }
}
