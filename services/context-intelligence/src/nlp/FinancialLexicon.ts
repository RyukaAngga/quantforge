/**
 * QuantForge Phase 7 (Bagian 1) — Bilingual (EN + ID) Financial & Macro Lexicon.
 *
 * Pure local deterministic rule tables covering:
 *  - Policy Leader Speeches (Fed Chair Powell / FOMC / Jackson Hole, US President / Trump,
 *    US Treasury, Bank Indonesia Governor)
 *  - Macro Monetary, Inflation, Labor, Geopolitics, Trade/Tariffs, Crypto Regulatory & Security
 *  - US Equities (S&P 500, Nasdaq, Wall Street) & Indonesian Equities (IHSG, IDX, BI-Rate, Rupiah, Foreign Flow)
 *  - 5-axis Market Emotions (fear, greed, optimism, panic, uncertainty)
 *  - Negation & Intensifier modifiers
 */

import type { ContextAssetClass, ContextCategory, ImpactHorizon } from '../types.js';

export interface PhraseRule {
  readonly id: string;
  readonly phrase: string;
  /** Polarity in [-1, +1] for general risk-on (+1) vs risk-off (-1). */
  readonly risk_polarity: number;
  /** Hawkish (+) vs Dovish (-) monetary stance signal in [-1, +1]. */
  readonly hawkish_bias?: number;
  /** Geopolitical risk contribution in [0, 1]. */
  readonly geo_risk?: number;
  /** Direct emotion boosts. */
  readonly emotions?: {
    readonly fear?: number;
    readonly greed?: number;
    readonly optimism?: number;
    readonly panic?: number;
    readonly uncertainty?: number;
  };
  /** Optional explicit asset-specific bias overrides (e.g. safe-haven Gold, pro-crypto policy, IDX local). */
  readonly asset_overrides?: Partial<Record<ContextAssetClass, number>>;
  readonly category_hint?: ContextCategory;
  readonly horizon_hint?: ImpactHorizon;
}

export const NEGATION_TOKENS: ReadonlySet<string> = new Set([
  'not',
  'no',
  'never',
  'neither',
  'nor',
  'without',
  'denies',
  'denied',
  'deny',
  'rejects',
  'rejected',
  'unlikely',
  'avoids',
  'avoided',
  'halts',
  'halted',
  'pauses',
  'paused',
  'tidak',
  'bukan',
  'bantah',
  'membantah',
  'menolak',
  'batal',
  'ditunda',
]);

export const NEGATION_BIGRAMS: readonly string[] = Object.freeze([
  'rules out',
  'ruled out',
  'fails to',
  'failed to',
  'walks back',
  'backs off',
  'mengesampingkan',
  'gagal menembus',
]);

export const INTENSIFIER_TOKENS: Readonly<Record<string, number>> = Object.freeze({
  emergency: 1.45,
  unexpected: 1.35,
  unexpectedly: 1.35,
  surprise: 1.30,
  surprisingly: 1.30,
  massive: 1.35,
  sharp: 1.25,
  sharply: 1.25,
  drastic: 1.35,
  drastically: 1.35,
  aggressive: 1.30,
  historic: 1.30,
  extreme: 1.35,
  major: 1.20,
  darurat: 1.45,
  mendadak: 1.35,
  drastis: 1.35,
  tajam: 1.25,
  agresif: 1.30,
  mild: 0.70,
  modest: 0.75,
  slightly: 0.70,
  slight: 0.70,
  terbatas: 0.75,
  tipis: 0.70,
});

export interface LeaderPattern {
  readonly leader_id: string;
  readonly regex: RegExp;
  readonly primary_assets: readonly ContextAssetClass[];
}

/**
 * High-impact policy leaders whose speeches & statements move global and Indonesian markets sharply.
 */
export const POLICY_LEADER_PATTERNS: readonly LeaderPattern[] = Object.freeze([
  {
    leader_id: 'FED_CHAIR_POWELL',
    regex: /\b(jerome\s+powell|fed\s+chair|powell|fomc\s+press\s+conference|jackson\s+hole|pidato\s+powell|ketua\s+the\s+fed)\b/i,
    primary_assets: ['XAUUSD_GOLD', 'FOREX_USD', 'US_EQUITIES', 'ID_EQUITIES', 'CRYPTO'],
  },
  {
    leader_id: 'US_PRESIDENT_WHITE_HOUSE',
    regex: /\b(donald\s+trump|president\s+trump|trump|us\s+president|white\s+house|presiden\s+as|gedung\s+putih|tarif\s+trump)\b/i,
    primary_assets: ['XAUUSD_GOLD', 'FOREX_USD', 'US_EQUITIES', 'ID_EQUITIES', 'CRYPTO'],
  },
  {
    leader_id: 'US_TREASURY_SECRETARY',
    regex: /\b(treasury\s+secretary|scott\s+bessent|janet\s+yellen|us\s+treasury|menteri\s+keuangan\s+as)\b/i,
    primary_assets: ['XAUUSD_GOLD', 'FOREX_USD', 'US_EQUITIES', 'ID_EQUITIES'],
  },
  {
    leader_id: 'BI_GOVERNOR',
    regex: /\b(perry\s+warjiyo|gubernur\s+bi|gubernur\s+bank\s+indonesia|bank\s+indonesia\s+governor|rdg\s+bi)\b/i,
    primary_assets: ['ID_EQUITIES', 'FOREX_USD'],
  },
  {
    leader_id: 'ECB_PRESIDENT',
    regex: /\b(christine\s+lagarde|ecb\s+president|lagarde)\b/i,
    primary_assets: ['FOREX_USD', 'XAUUSD_GOLD', 'US_EQUITIES'],
  },
]);

export const SPEECH_VERB_REGEX =
  /\b(speech|speaks|spoke|remarks|testimony|testifies|press\s+conference|announces|announced|warns|warned|signals|signaled|says|said|vows|threatens|threatened|statement|pidato|berpidato|menyatakan|mengumumkan|memperingatkan|sinyal)\b/i;

/**
 * Non-market / non-macro idiom exclusions masked before financial phrase matching to prevent
 * domain-drift false positives (e.g., domestic utility/toll tariffs, software/car crashes, power cuts).
 */
export const NON_MARKET_EXCLUSION_PATTERNS: readonly RegExp[] = Object.freeze([
  /\btarif\s+(tol|listrik|parkir|ojek|kereta|bus|tiket|air|pln|pdam|krl|mrt)\b/gi,
  /\b(toll|electricity|parking|transit|bus|train|utility)\s+tariff(s)?\b/gi,
  /\b(hair\s*cut|power\s+cut|water\s+cut|tax\s+cut\s+for\s+parking|director'?s\s+cut)\b/gi,
  /\b(car|plane|aircraft|train|bus|software|app|server|system|game|browser)\s+crash(es|ed)?\b/gi,
  /\b(video\s+game|box\s+office|movie|concert|football|soccer)\s+rall(y|ies)\b/gi,
]);

export const PHRASE_RULES: readonly PhraseRule[] = Object.freeze([
  // --- Monetary Policy & Central Bank Stance (Fed / BI / ECB) ---
  {
    id: 'RATE_CUT',
    phrase: 'rate cut',
    risk_polarity: 0.70,
    hawkish_bias: -0.85,
    emotions: { optimism: 0.65, greed: 0.35 },
    category_hint: 'MACRO_MONETARY',
    horizon_hint: 'MULTI_DAY_SWING',
  },
  {
    id: 'CUT_RATES',
    phrase: 'cut rates',
    risk_polarity: 0.70,
    hawkish_bias: -0.85,
    emotions: { optimism: 0.65, greed: 0.30 },
    category_hint: 'MACRO_MONETARY',
    horizon_hint: 'MULTI_DAY_SWING',
  },
  {
    id: 'DOVISH',
    phrase: 'dovish',
    risk_polarity: 0.55,
    hawkish_bias: -0.75,
    emotions: { optimism: 0.55 },
    category_hint: 'MACRO_MONETARY',
    horizon_hint: 'INTRADAY_HOURS',
  },
  {
    id: 'RATE_HIKE',
    phrase: 'rate hike',
    risk_polarity: -0.70,
    hawkish_bias: 0.85,
    emotions: { fear: 0.55, uncertainty: 0.45 },
    category_hint: 'MACRO_MONETARY',
    horizon_hint: 'MULTI_DAY_SWING',
  },
  {
    id: 'HIGHER_FOR_LONGER',
    phrase: 'higher for longer',
    risk_polarity: -0.60,
    hawkish_bias: 0.80,
    emotions: { fear: 0.45, uncertainty: 0.55 },
    category_hint: 'MACRO_MONETARY',
    horizon_hint: 'MULTI_DAY_SWING',
  },
  {
    id: 'HAWKISH',
    phrase: 'hawkish',
    risk_polarity: -0.55,
    hawkish_bias: 0.75,
    emotions: { fear: 0.45, uncertainty: 0.40 },
    category_hint: 'MACRO_MONETARY',
    horizon_hint: 'INTRADAY_HOURS',
  },
  {
    id: 'QUANTITATIVE_EASING',
    phrase: 'quantitative easing',
    risk_polarity: 0.75,
    hawkish_bias: -0.90,
    emotions: { optimism: 0.70, greed: 0.50 },
    category_hint: 'MACRO_MONETARY',
    horizon_hint: 'STRUCTURAL_REGIME',
  },
  {
    id: 'BI_RATE_CUT_ID',
    phrase: 'pangkas suku bunga',
    risk_polarity: 0.65,
    hawkish_bias: -0.80,
    emotions: { optimism: 0.65 },
    asset_overrides: { ID_EQUITIES: 0.80 },
    category_hint: 'MACRO_MONETARY',
    horizon_hint: 'MULTI_DAY_SWING',
  },
  {
    id: 'BI_RATE_HIKE_ID',
    phrase: 'naikkan suku bunga',
    risk_polarity: -0.60,
    hawkish_bias: 0.80,
    emotions: { fear: 0.50, uncertainty: 0.45 },
    asset_overrides: { ID_EQUITIES: -0.75 },
    category_hint: 'MACRO_MONETARY',
    horizon_hint: 'MULTI_DAY_SWING',
  },

  // --- Inflation & Labor Data ---
  {
    id: 'HOTTER_INFLATION',
    phrase: 'hotter than expected',
    risk_polarity: -0.65,
    hawkish_bias: 0.80,
    emotions: { fear: 0.55, uncertainty: 0.50 },
    category_hint: 'INFLATION_DATA',
    horizon_hint: 'INTRADAY_HOURS',
  },
  {
    id: 'INFLATION_SURGE',
    phrase: 'inflation surges',
    risk_polarity: -0.65,
    hawkish_bias: 0.75,
    emotions: { fear: 0.60, uncertainty: 0.50 },
    category_hint: 'INFLATION_DATA',
    horizon_hint: 'INTRADAY_HOURS',
  },
  {
    id: 'COOLER_INFLATION',
    phrase: 'cooler than expected',
    risk_polarity: 0.65,
    hawkish_bias: -0.80,
    emotions: { optimism: 0.65 },
    category_hint: 'INFLATION_DATA',
    horizon_hint: 'INTRADAY_HOURS',
  },
  {
    id: 'INFLATION_COOLS',
    phrase: 'inflation cools',
    risk_polarity: 0.60,
    hawkish_bias: -0.70,
    emotions: { optimism: 0.60 },
    category_hint: 'INFLATION_DATA',
    horizon_hint: 'INTRADAY_HOURS',
  },
  {
    id: 'PAYROLLS_BEAT',
    phrase: 'payrolls beat',
    risk_polarity: 0.15,
    hawkish_bias: 0.55,
    emotions: { optimism: 0.30, uncertainty: 0.35 },
    category_hint: 'LABOR_DATA',
    horizon_hint: 'INTRADAY_HOURS',
  },
  {
    id: 'RECESSION_FEAR',
    phrase: 'recession',
    risk_polarity: -0.75,
    hawkish_bias: -0.45,
    emotions: { fear: 0.75, panic: 0.45, uncertainty: 0.65 },
    asset_overrides: { XAUUSD_GOLD: 0.45, US_EQUITIES: -0.80, ID_EQUITIES: -0.75, CRYPTO: -0.65 },
    category_hint: 'MACRO_MONETARY',
    horizon_hint: 'STRUCTURAL_REGIME',
  },
  {
    id: 'RESESI_ID',
    phrase: 'resesi',
    risk_polarity: -0.75,
    hawkish_bias: -0.40,
    emotions: { fear: 0.75, panic: 0.45, uncertainty: 0.65 },
    asset_overrides: { XAUUSD_GOLD: 0.45, ID_EQUITIES: -0.80, US_EQUITIES: -0.75 },
    category_hint: 'MACRO_MONETARY',
    horizon_hint: 'STRUCTURAL_REGIME',
  },

  // --- Trade War / Tariffs (US President Speeches) ---
  {
    id: 'NEW_TARIFFS',
    phrase: 'imposes tariffs',
    risk_polarity: -0.70,
    hawkish_bias: 0.35,
    geo_risk: 0.75,
    emotions: { fear: 0.65, uncertainty: 0.75 },
    asset_overrides: { XAUUSD_GOLD: 0.60, FOREX_USD: 0.45, US_EQUITIES: -0.75, ID_EQUITIES: -0.70, CRYPTO: -0.55 },
    category_hint: 'GEOPOLITICAL_RISK',
    horizon_hint: 'MULTI_DAY_SWING',
  },
  {
    id: 'TARIFF_ESCALATION',
    phrase: 'tariff',
    risk_polarity: -0.55,
    hawkish_bias: 0.25,
    geo_risk: 0.60,
    emotions: { fear: 0.50, uncertainty: 0.65 },
    asset_overrides: { XAUUSD_GOLD: 0.50, FOREX_USD: 0.35, US_EQUITIES: -0.60, ID_EQUITIES: -0.60, CRYPTO: -0.45 },
    category_hint: 'GEOPOLITICAL_RISK',
    horizon_hint: 'MULTI_DAY_SWING',
  },
  {
    id: 'TRADE_WAR',
    phrase: 'trade war',
    risk_polarity: -0.75,
    geo_risk: 0.80,
    emotions: { fear: 0.70, panic: 0.35, uncertainty: 0.80 },
    asset_overrides: { XAUUSD_GOLD: 0.65, FOREX_USD: 0.35, US_EQUITIES: -0.80, ID_EQUITIES: -0.75, CRYPTO: -0.60 },
    category_hint: 'GEOPOLITICAL_RISK',
    horizon_hint: 'STRUCTURAL_REGIME',
  },
  {
    id: 'PERANG_DAGANG_ID',
    phrase: 'perang dagang',
    risk_polarity: -0.75,
    geo_risk: 0.80,
    emotions: { fear: 0.70, uncertainty: 0.80 },
    asset_overrides: { XAUUSD_GOLD: 0.65, ID_EQUITIES: -0.75, US_EQUITIES: -0.75 },
    category_hint: 'GEOPOLITICAL_RISK',
    horizon_hint: 'STRUCTURAL_REGIME',
  },
  {
    id: 'TRADE_DEAL',
    phrase: 'trade deal',
    risk_polarity: 0.70,
    geo_risk: 0.10,
    emotions: { optimism: 0.70, greed: 0.30 },
    asset_overrides: { XAUUSD_GOLD: -0.25, US_EQUITIES: 0.75, ID_EQUITIES: 0.70, CRYPTO: 0.55 },
    category_hint: 'GEOPOLITICAL_RISK',
    horizon_hint: 'MULTI_DAY_SWING',
  },

  // --- Geopolitical Conflict & Safe-Haven Gold ---
  {
    id: 'WAR_ESCALATION',
    phrase: 'war escalates',
    risk_polarity: -0.85,
    geo_risk: 0.95,
    emotions: { fear: 0.90, panic: 0.85, uncertainty: 0.85 },
    asset_overrides: { XAUUSD_GOLD: 0.85, FOREX_USD: 0.45, US_EQUITIES: -0.80, ID_EQUITIES: -0.80, CRYPTO: -0.75 },
    category_hint: 'GEOPOLITICAL_RISK',
    horizon_hint: 'MULTI_DAY_SWING',
  },
  {
    id: 'MISSILE_STRIKE',
    phrase: 'missile strike',
    risk_polarity: -0.85,
    geo_risk: 0.95,
    emotions: { fear: 0.90, panic: 0.85, uncertainty: 0.80 },
    asset_overrides: { XAUUSD_GOLD: 0.85, FOREX_USD: 0.40, US_EQUITIES: -0.75, ID_EQUITIES: -0.75, CRYPTO: -0.75 },
    category_hint: 'GEOPOLITICAL_RISK',
    horizon_hint: 'IMMEDIATE_MINUTES',
  },
  {
    id: 'SANCTIONS',
    phrase: 'sanctions',
    risk_polarity: -0.50,
    geo_risk: 0.65,
    emotions: { fear: 0.45, uncertainty: 0.60 },
    asset_overrides: { XAUUSD_GOLD: 0.45, US_EQUITIES: -0.45, ID_EQUITIES: -0.40 },
    category_hint: 'GEOPOLITICAL_RISK',
    horizon_hint: 'MULTI_DAY_SWING',
  },
  {
    id: 'CEASEFIRE',
    phrase: 'ceasefire',
    risk_polarity: 0.70,
    geo_risk: 0.15,
    emotions: { optimism: 0.75 },
    asset_overrides: { XAUUSD_GOLD: -0.55, US_EQUITIES: 0.70, ID_EQUITIES: 0.65, CRYPTO: 0.60 },
    category_hint: 'GEOPOLITICAL_RISK',
    horizon_hint: 'INTRADAY_HOURS',
  },
  {
    id: 'GENCATAN_SENJATA_ID',
    phrase: 'gencatan senjata',
    risk_polarity: 0.70,
    geo_risk: 0.15,
    emotions: { optimism: 0.75 },
    asset_overrides: { XAUUSD_GOLD: -0.55, ID_EQUITIES: 0.65, US_EQUITIES: 0.65 },
    category_hint: 'GEOPOLITICAL_RISK',
    horizon_hint: 'INTRADAY_HOURS',
  },

  // --- Crypto Regulatory & Security ---
  {
    id: 'ETF_APPROVED',
    phrase: 'etf approved',
    risk_polarity: 0.80,
    emotions: { optimism: 0.80, greed: 0.75 },
    asset_overrides: { CRYPTO: 0.90 },
    category_hint: 'CRYPTO_REGULATORY',
    horizon_hint: 'MULTI_DAY_SWING',
  },
  {
    id: 'STRATEGIC_BITCOIN_RESERVE',
    phrase: 'strategic bitcoin reserve',
    risk_polarity: 0.75,
    emotions: { optimism: 0.80, greed: 0.80 },
    asset_overrides: { CRYPTO: 0.95 },
    category_hint: 'CRYPTO_REGULATORY',
    horizon_hint: 'STRUCTURAL_REGIME',
  },
  {
    id: 'PRO_CRYPTO_POLICY',
    phrase: 'pro-crypto',
    risk_polarity: 0.60,
    emotions: { optimism: 0.70, greed: 0.55 },
    asset_overrides: { CRYPTO: 0.80 },
    category_hint: 'CRYPTO_REGULATORY',
    horizon_hint: 'MULTI_DAY_SWING',
  },
  {
    id: 'SEC_LAWSUIT',
    phrase: 'sec sues',
    risk_polarity: -0.70,
    emotions: { fear: 0.70, uncertainty: 0.65 },
    asset_overrides: { CRYPTO: -0.85 },
    category_hint: 'CRYPTO_REGULATORY',
    horizon_hint: 'INTRADAY_HOURS',
  },
  {
    id: 'EXCHANGE_HACK',
    phrase: 'hacked',
    risk_polarity: -0.85,
    emotions: { fear: 0.85, panic: 0.85, uncertainty: 0.65 },
    asset_overrides: { CRYPTO: -0.90 },
    category_hint: 'CRYPTO_SECURITY_HACK',
    horizon_hint: 'IMMEDIATE_MINUTES',
  },
  {
    id: 'STABLECOIN_DEPEG',
    phrase: 'depeg',
    risk_polarity: -0.85,
    emotions: { fear: 0.90, panic: 0.90, uncertainty: 0.70 },
    asset_overrides: { CRYPTO: -0.95 },
    category_hint: 'CRYPTO_SECURITY_HACK',
    horizon_hint: 'IMMEDIATE_MINUTES',
  },

  // --- Equities (US & Indonesia IHSG) & Market Structure ---
  {
    id: 'EARNINGS_BEAT',
    phrase: 'beats estimates',
    risk_polarity: 0.65,
    emotions: { optimism: 0.65, greed: 0.35 },
    category_hint: 'CORPORATE_EARNINGS',
    horizon_hint: 'INTRADAY_HOURS',
  },
  {
    id: 'EARNINGS_MISS',
    phrase: 'misses estimates',
    risk_polarity: -0.65,
    emotions: { fear: 0.55, uncertainty: 0.45 },
    category_hint: 'CORPORATE_EARNINGS',
    horizon_hint: 'INTRADAY_HOURS',
  },
  {
    id: 'FOREIGN_NET_BUY_ID',
    phrase: 'asing net buy',
    risk_polarity: 0.65,
    emotions: { optimism: 0.65, greed: 0.35 },
    asset_overrides: { ID_EQUITIES: 0.80 },
    category_hint: 'MARKET_STRUCTURE_LIQUIDITY',
    horizon_hint: 'INTRADAY_HOURS',
  },
  {
    id: 'FOREIGN_NET_SELL_ID',
    phrase: 'asing net sell',
    risk_polarity: -0.65,
    emotions: { fear: 0.60, uncertainty: 0.50 },
    asset_overrides: { ID_EQUITIES: -0.80 },
    category_hint: 'MARKET_STRUCTURE_LIQUIDITY',
    horizon_hint: 'INTRADAY_HOURS',
  },
  {
    id: 'RUPIAH_WEAKENS_ID',
    phrase: 'rupiah melemah',
    risk_polarity: -0.55,
    emotions: { fear: 0.50, uncertainty: 0.55 },
    asset_overrides: { ID_EQUITIES: -0.70, FOREX_USD: 0.45 },
    category_hint: 'MACRO_MONETARY',
    horizon_hint: 'INTRADAY_HOURS',
  },
  {
    id: 'RUPIAH_STRENGTHENS_ID',
    phrase: 'rupiah menguat',
    risk_polarity: 0.55,
    emotions: { optimism: 0.55 },
    asset_overrides: { ID_EQUITIES: 0.70, FOREX_USD: -0.40 },
    category_hint: 'MACRO_MONETARY',
    horizon_hint: 'INTRADAY_HOURS',
  },
  {
    id: 'LABA_NAIK_ID',
    phrase: 'laba bersih naik',
    risk_polarity: 0.65,
    emotions: { optimism: 0.65 },
    asset_overrides: { ID_EQUITIES: 0.75 },
    category_hint: 'CORPORATE_EARNINGS',
    horizon_hint: 'INTRADAY_HOURS',
  },
  {
    id: 'LIQUIDATION_CASCADE',
    phrase: 'liquidation cascade',
    risk_polarity: -0.80,
    emotions: { fear: 0.85, panic: 0.85 },
    category_hint: 'MARKET_STRUCTURE_LIQUIDITY',
    horizon_hint: 'IMMEDIATE_MINUTES',
  },
  {
    id: 'BANK_RUN_CRISIS',
    phrase: 'banking crisis',
    risk_polarity: -0.85,
    geo_risk: 0.45,
    emotions: { fear: 0.90, panic: 0.85, uncertainty: 0.80 },
    asset_overrides: { XAUUSD_GOLD: 0.75, US_EQUITIES: -0.85, ID_EQUITIES: -0.75 },
    category_hint: 'MARKET_STRUCTURE_LIQUIDITY',
    horizon_hint: 'MULTI_DAY_SWING',
  },
  {
    id: 'RALLY_SURGE',
    phrase: 'rallies',
    risk_polarity: 0.50,
    emotions: { optimism: 0.55, greed: 0.40 },
  },
  {
    id: 'ALL_TIME_HIGH',
    phrase: 'all-time high',
    risk_polarity: 0.60,
    emotions: { optimism: 0.65, greed: 0.70 },
  },
  {
    id: 'MARKET_CRASH',
    phrase: 'crashes',
    risk_polarity: -0.80,
    emotions: { fear: 0.85, panic: 0.85 },
  },
  {
    id: 'ANJLOK_ID',
    phrase: 'anjlok',
    risk_polarity: -0.70,
    emotions: { fear: 0.75, panic: 0.65 },
  },
  {
    id: 'MELESAT_ID',
    phrase: 'melesat',
    risk_polarity: 0.60,
    emotions: { optimism: 0.65, greed: 0.45 },
  },
]);

export interface AssetKeywordGroup {
  readonly asset: ContextAssetClass;
  readonly regex: RegExp;
  readonly symbol_patterns: readonly { readonly symbol: string; readonly regex: RegExp }[];
}

export const ASSET_KEYWORD_GROUPS: readonly AssetKeywordGroup[] = Object.freeze([
  {
    asset: 'CRYPTO',
    regex: /\b(bitcoin|btc|ethereum|eth|solana|sol|crypto|kripto|blockchain|defi|stablecoin|usdt|binance|coinbase|altcoin)\b/i,
    symbol_patterns: [
      { symbol: 'BTC', regex: /\b(bitcoin|btc|btcusdt)\b/i },
      { symbol: 'ETH', regex: /\b(ethereum|eth|ethusdt)\b/i },
      { symbol: 'SOL', regex: /\b(solana|sol|solusdt)\b/i },
    ],
  },
  {
    asset: 'XAUUSD_GOLD',
    regex: /\b(xauusd|xau|gold|bullion|emas|antam|safe[\s-]haven|precious\s+metal)\b/i,
    symbol_patterns: [{ symbol: 'XAUUSD', regex: /\b(xauusd|xau|gold|emas|bullion)\b/i }],
  },
  {
    asset: 'FOREX_USD',
    regex: /\b(dxy|dollar|usd|eurusd|usdjpy|gbpusd|usdidr|forex|rupiah|yen|euro|currency|valas)\b/i,
    symbol_patterns: [
      { symbol: 'DXY', regex: /\b(dxy|dollar\s+index|us\s+dollar)\b/i },
      { symbol: 'EURUSD', regex: /\b(eurusd|eur\/usd)\b/i },
      { symbol: 'USDJPY', regex: /\b(usdjpy|usd\/jpy)\b/i },
      { symbol: 'USDIDR', regex: /\b(usdidr|usd\/idr|rupiah)\b/i },
    ],
  },
  {
    asset: 'US_EQUITIES',
    regex: /\b(s&p\s*500|sp500|spx|spy|nasdaq|qqq|dow\s+jones|wall\s+street|us\s+stocks|saham\s+as|saham\s+amerika|nvidia|nvda|apple|aapl|microsoft|msft|tesla|tsla)\b/i,
    symbol_patterns: [
      { symbol: 'SPY', regex: /\b(s&p\s*500|sp500|spx|spy)\b/i },
      { symbol: 'QQQ', regex: /\b(nasdaq|qqq|ndx)\b/i },
      { symbol: 'NVDA', regex: /\b(nvidia|nvda)\b/i },
      { symbol: 'AAPL', regex: /\b(apple|aapl)\b/i },
      { symbol: 'TSLA', regex: /\b(tesla|tsla)\b/i },
    ],
  },
  {
    asset: 'ID_EQUITIES',
    regex: /\b(ihsg|idx|bei|lq45|saham\s+indo|saham\s+indonesia|bursa\s+efek\s+indonesia|bank\s+indonesia|bi[\s-]rate|bbca|bbri|bmri|bbni|tlkm|asii|goto|bren|asing\s+net)\b/i,
    symbol_patterns: [
      { symbol: 'IHSG', regex: /\b(ihsg|idx|lq45|bursa\s+efek\s+indonesia)\b/i },
      { symbol: 'BBCA', regex: /\b(bbca|bank\s+bca)\b/i },
      { symbol: 'BBRI', regex: /\b(bbri|bank\s+bri)\b/i },
      { symbol: 'BMRI', regex: /\b(bmri|bank\s+mandiri)\b/i },
      { symbol: 'BBNI', regex: /\b(bbni|bank\s+bni)\b/i },
      { symbol: 'TLKM', regex: /\b(tlkm|telkom)\b/i },
    ],
  },
]);
