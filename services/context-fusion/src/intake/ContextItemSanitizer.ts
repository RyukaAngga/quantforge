/**
 * QuantForge Phase 8 (Bagian 1) — ContextItemSanitizer & Headline-vs-Body Signal Weighter.
 *
 * Directly addresses the Phase 7.5 Test #3 empirical finding on live RSS feeds:
 *  1. Multi-topic liveblogs / daily roundups (e.g., "Live updates: ...") frequently bundle
 *     unrelated macro snippets inside `body`, causing false lexical triggers.
 *     Depending on `liveblog_policy` (default: 'HEADLINE_ONLY'), mixed-topic liveblog bodies
 *     are stripped cleanly (or dropped) before classification.
 *  2. For regular articles, headline and body are classified separately and combined via
 *     explicit `headline_weight` (default 0.80) vs `body_weight` (default 0.20) so a tangent
 *     in the body cannot hijack a neutral headline's category or overwhelm headline signal.
 */

import { deepFreeze } from '@quantforge/signal-engine';
import {
  ALL_CONTEXT_ASSET_CLASSES,
  DeterministicContextClassifier,
} from '@quantforge/context-intelligence';
import type {
  AssetImpactAssessment,
  CanonicalContextEvent,
  ContextAssetClass,
  CrossAssetImpactMap,
  EmotionProfile,
  RawContextItem,
} from '@quantforge/context-intelligence';
import type {
  ContextFusionConfig,
  ContextSanitizationStats,
} from '../types.js';

const LIVEBLOG_TITLE_REGEX =
  /\b(live\s+updates?|live\s+blog|markets?\s+live|morning\s+brief|daily\s+roundup|weekly\s+roundup|market\s+wrap[\s-]?up|what\s+to\s+watch|recap|rangkuman\s+berita|sorotan\s+pasar)\b/i;

function clamp(v: number, lo: number, hi: number): number {
  const c = Math.max(lo, Math.min(hi, v));
  return Object.is(c, -0) ? 0 : c;
}

function round6(v: number): number {
  const r = Math.round(v * 1_000_000) / 1_000_000;
  return Object.is(r, -0) ? 0 : r;
}

/**
 * Deterministically detects multi-topic liveblogs or multi-bullet news roundups.
 */
export function isMultiTopicLiveblog(item: RawContextItem): boolean {
  if (LIVEBLOG_TITLE_REGEX.test(item.title)) {
    return true;
  }
  const body = item.body ?? '';
  if (body.length > 0) {
    // Multiple pipe/bullet/semicolon separators indicate bundled multi-topic summary snippets
    const separatorMatches = body.match(/(\s\|\s|\s•\s|\s?;\s)/g);
    if (separatorMatches !== null && separatorMatches.length >= 2) {
      return true;
    }
  }
  return false;
}

export interface SanitizedClassificationBatch {
  readonly events: readonly Readonly<CanonicalContextEvent>[];
  readonly stats: Readonly<ContextSanitizationStats>;
}

/**
 * Classifies a single RawContextItem using separated headline vs body weighting.
 * When the headline carries no matched financial/macro rules and no leader speech,
 * body-only triggers are scaled strictly by `config.body_weight` (e.g., 0.20) and do NOT
 * override the headline's neutral category unless `body_weight >= 0.50`.
 */
export function classifyWithHeadlineBodyWeighting(
  item: RawContextItem,
  classifier: DeterministicContextClassifier,
  config: Readonly<ContextFusionConfig>,
): { readonly event: Readonly<CanonicalContextEvent>; readonly body_only_dampened: boolean } {
  const trimmedBody = (item.body ?? '').trim();

  // If no body or body_weight === 0, classify headline strictly alone
  if (trimmedBody.length === 0 || config.body_weight === 0) {
    const headlineOnly = classifier.classify({ ...item, body: '' });
    return { event: headlineOnly, body_only_dampened: false };
  }

  // If headline_weight === 0, score body strictly alone (zero headline cross-boundary leakage)
  if (config.headline_weight === 0) {
    const identityEv = classifier.classify(item);
    const bodyOnly = classifier.classify({ ...item, title: trimmedBody, body: '' });
    return {
      event: deepFreeze({
        ...bodyOnly,
        context_event_id: identityEv.context_event_id,
        content_hash: identityEv.content_hash,
        title: item.title,
      }),
      body_only_dampened: false,
    };
  }

  // Classify headline and body independently to prevent cross-boundary negation & first-match shadowing
  const identityEv = classifier.classify(item);
  const headEv = classifier.classify({ ...item, body: '' });
  const bodyEv = classifier.classify({ ...item, title: trimmedBody, body: '' });

  const hw = config.headline_weight;
  const bw = config.body_weight;

  // Check if headline itself had zero lexical triggers while body injected triggers
  const headlineNeutral =
    headEv.matched_rules.length === 0 &&
    !headEv.is_policy_leader_speech &&
    headEv.macro_release === null;
  const bodyHasTrigger =
    bodyEv.matched_rules.length > 0 || bodyEv.is_policy_leader_speech;
  const bodyOnlyDampened = headlineNeutral && bodyHasTrigger;

  const blendedRawSentiment = round6(
    clamp(hw * headEv.raw_sentiment + bw * bodyEv.raw_sentiment, -1, 1),
  );
  const blendedGeoRisk = round6(
    clamp(hw * headEv.geopolitical_risk_score + bw * bodyEv.geopolitical_risk_score, 0, 1),
  );

  const blendedEmotions: EmotionProfile = {
    fear: round6(clamp(hw * headEv.emotions.fear + bw * bodyEv.emotions.fear, 0, 1)),
    greed: round6(clamp(hw * headEv.emotions.greed + bw * bodyEv.emotions.greed, 0, 1)),
    optimism: round6(clamp(hw * headEv.emotions.optimism + bw * bodyEv.emotions.optimism, 0, 1)),
    panic: round6(clamp(hw * headEv.emotions.panic + bw * bodyEv.emotions.panic, 0, 1)),
    uncertainty: round6(
      clamp(hw * headEv.emotions.uncertainty + bw * bodyEv.emotions.uncertainty, 0, 1),
    ),
  };

  const blendedImpactsMutable: Record<ContextAssetClass, AssetImpactAssessment> = {} as Record<
    ContextAssetClass,
    AssetImpactAssessment
  >;
  for (const asset of ALL_CONTEXT_ASSET_CLASSES) {
    const hImp = headEv.asset_impacts[asset];
    const bImp = bodyEv.asset_impacts[asset];
    blendedImpactsMutable[asset] = {
      relevance: round6(clamp(hw * hImp.relevance + bw * bImp.relevance, 0, 1)),
      directional_bias: round6(
        clamp(hw * hImp.directional_bias + bw * bImp.directional_bias, -1, 1),
      ),
      shock_intensity: round6(
        clamp(hw * hImp.shock_intensity + bw * bImp.shock_intensity, 0, 1),
      ),
    };
  }
  const blendedImpacts: CrossAssetImpactMap = blendedImpactsMutable;

  // Whenever headline carries majority weight (bw < 0.50), body tangents CANNOT hijack
  // category, policy-leader flags, detected leaders, or impact horizon (for both neutral & non-neutral headlines).
  const keepHeadlineDominance = bw < 0.50;
  const mergedRules = keepHeadlineDominance
    ? headEv.matched_rules
    : [...new Set([...headEv.matched_rules, ...bodyEv.matched_rules])];

  const merged: CanonicalContextEvent = {
    ...identityEv,
    category: keepHeadlineDominance ? headEv.category : bodyEv.category,
    impact_horizon: keepHeadlineDominance ? headEv.impact_horizon : bodyEv.impact_horizon,
    is_policy_leader_speech: keepHeadlineDominance
      ? headEv.is_policy_leader_speech
      : headEv.is_policy_leader_speech || bodyEv.is_policy_leader_speech,
    detected_leaders: keepHeadlineDominance
      ? headEv.detected_leaders
      : [...new Set([...headEv.detected_leaders, ...bodyEv.detected_leaders])],
    matched_rules: mergedRules,
    raw_sentiment: blendedRawSentiment,
    emotions: blendedEmotions,
    geopolitical_risk_score: blendedGeoRisk,
    asset_impacts: blendedImpacts,
  };

  return {
    event: deepFreeze(merged),
    body_only_dampened: bodyOnlyDampened,
  };
}

/**
 * Sanitizes and classifies a batch of RawContextItems enforcing both multi-topic liveblog
 * policy and headline-vs-body weighting.
 */
export function sanitizeAndClassifyContextBatch(
  items: readonly RawContextItem[],
  classifier: DeterministicContextClassifier,
  config: Readonly<ContextFusionConfig>,
): Readonly<SanitizedClassificationBatch> {
  const events: Readonly<CanonicalContextEvent>[] = [];
  let liveblogsDetected = 0;
  let bodiesStripped = 0;
  let liveblogsDropped = 0;
  let bodyOnlyDampenedCount = 0;

  for (const item of items) {
    const liveblog = isMultiTopicLiveblog(item);
    let effectiveItem = item;

    if (liveblog) {
      liveblogsDetected++;
      if (config.liveblog_policy === 'DROP') {
        liveblogsDropped++;
        continue;
      }
      if (config.liveblog_policy === 'HEADLINE_ONLY') {
        if ((item.body ?? '').trim().length > 0) {
          bodiesStripped++;
        }
        effectiveItem = { ...item, body: '' };
      }
    }

    const { event, body_only_dampened } = classifyWithHeadlineBodyWeighting(
      effectiveItem,
      classifier,
      config,
    );
    if (body_only_dampened) {
      bodyOnlyDampenedCount++;
    }
    events.push(event);
  }

  return deepFreeze({
    events,
    stats: {
      input_items: items.length,
      output_items: events.length,
      liveblogs_detected: liveblogsDetected,
      liveblog_bodies_stripped: bodiesStripped,
      liveblogs_dropped: liveblogsDropped,
      body_only_dampened_count: bodyOnlyDampenedCount,
    },
  });
}
