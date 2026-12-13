export type QuoteCategory = "USDT" | "BTC" | "GOLD" | "IDX" | "ALL"

export interface MarketPair {
  id: string
  base: string
  quote: string
  label: string
  subtitle: string
  category: Exclude<QuoteCategory, "ALL">
  price: number
  priceDecimals: number
  amountDecimals: number
  tickOptions: number[]
  changeAbs: number
  changePct: number
  high24h: number
  low24h: number
  volBase24h: number
  volQuote24h: number
  leverageBadge?: string
  presetName: string
  feeBps: number
  favorite?: boolean
}

export interface OrderBookRow {
  price: number
  amount: number
  total: number
  depthPct: number
}

export interface MoneyFlowRow {
  tier: "Large" | "Medium" | "Small"
  buy: number
  sell: number
  inflow: number
}

export interface MoneyFlowSlice {
  id: string
  label: string
  side: "buy" | "sell"
  tier: "Large" | "Medium" | "Small"
  value: number
  pct: number
  color: string
}

export interface MoneyFlowSnapshot {
  timeframe: "15m" | "1h" | "4h" | "1D"
  rows: MoneyFlowRow[]
  totalBuy: number
  totalSell: number
  totalInflow: number
  slices: MoneyFlowSlice[]
  fiveDayTotal: number
  dailyBars: { label: string; value: number }[]
  cumulativeLine: { label: string; value: number }[]
}

export interface MarketTrade {
  id: string
  price: number
  amount: number
  time: string
  side: "buy" | "sell"
}

export interface PaperTrade extends MarketTrade {
  pairId: string
  orderType: "Limit" | "Market" | "Stop-limit"
  marginMode: "Spot" | "Cross 5x" | "Isolated"
  feeQuote: number
  status: "FILLED" | "OPEN"
}

export interface CandleBar {
  index: number
  timeLabel: string
  open: number
  high: number
  low: number
  close: number
  volume: number
  emaFast: number
  emaSlow: number
  vwap: number
}

export interface ContextHeadline {
  id: string
  source: string
  time: string
  title: string
  sentiment: "BULLISH" | "BEARISH" | "NEUTRAL"
  impactScore: number
  category: string
}

export interface TickerStripItem {
  symbol: string
  changePct: number
  price: string
}

/** Deterministic PRNG (mulberry32) — zero Math.random() or Date.now() in simulation/mock paths. */
function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function hashString(input: string): number {
  let h = 2166136261
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

export const ANNOUNCEMENTS: string[] = [
  "QuantForge Paper Lab v0.9.1 — 100% Lokal & Offline · 466/466 Tes Lulus · Hold-out PREREG-001 LOCKED",
  "Mode Eksekusi: Paper Simulation Only (Tanpa Uang Nyata, Tanpa API Key Exchange, Tanpa Live Order)",
  "Phase 9.1 Ablation Ready — Bandingkan Sinyal Tanpa Konteks vs Dengan Konteks Berita & Makro",
]

export const MARKET_PAIRS: MarketPair[] = [
  {
    id: "BTC/USDT",
    base: "BTC",
    quote: "USDT",
    label: "BTC/USDT",
    subtitle: "Bitcoin Price",
    category: "USDT",
    price: 89420.5,
    priceDecimals: 2,
    amountDecimals: 4,
    tickOptions: [0.01, 0.1, 1, 10],
    changeAbs: 1428.3,
    changePct: 1.62,
    high24h: 90180.0,
    low24h: 87640.0,
    volBase24h: 24812.45,
    volQuote24h: 2214890120.5,
    leverageBadge: "10x",
    presetName: "CRYPTO_SPOT",
    feeBps: 5,
    favorite: true,
  },
  {
    id: "USDT/DAI",
    base: "USDT",
    quote: "DAI",
    label: "USDT/DAI",
    subtitle: "TetherUS Price",
    category: "USDT",
    price: 1.0004,
    priceDecimals: 4,
    amountDecimals: 1,
    tickOptions: [0.0001, 0.001, 0.01],
    changeAbs: 0.0004,
    changePct: 0.04,
    high24h: 1.001,
    low24h: 0.9994,
    volBase24h: 5509644.8,
    volQuote24h: 5510222.49,
    presetName: "CRYPTO_SPOT",
    feeBps: 5,
    favorite: true,
  },
  {
    id: "ETH/USDT",
    base: "ETH",
    quote: "USDT",
    label: "ETH/USDT",
    subtitle: "Ethereum Price",
    category: "USDT",
    price: 3124.8,
    priceDecimals: 2,
    amountDecimals: 3,
    tickOptions: [0.01, 0.1, 1],
    changeAbs: -42.15,
    changePct: -1.33,
    high24h: 3210.0,
    low24h: 3088.4,
    volBase24h: 312440.2,
    volQuote24h: 976821440.0,
    leverageBadge: "10x",
    presetName: "CRYPTO_SPOT",
    feeBps: 5,
    favorite: true,
  },
  {
    id: "SOL/USDT",
    base: "SOL",
    quote: "USDT",
    label: "SOL/USDT",
    subtitle: "Solana Price",
    category: "USDT",
    price: 194.65,
    priceDecimals: 2,
    amountDecimals: 2,
    tickOptions: [0.01, 0.1, 0.5],
    changeAbs: 7.42,
    changePct: 3.96,
    high24h: 198.2,
    low24h: 185.1,
    volBase24h: 2841220.0,
    volQuote24h: 551890210.0,
    leverageBadge: "5x",
    presetName: "CRYPTO_SPOT",
    feeBps: 5,
    favorite: true,
  },
  {
    id: "BNB/USDT",
    base: "BNB",
    quote: "USDT",
    label: "BNB/USDT",
    subtitle: "BNB Price",
    category: "USDT",
    price: 642.3,
    priceDecimals: 2,
    amountDecimals: 3,
    tickOptions: [0.01, 0.1, 1],
    changeAbs: 8.9,
    changePct: 1.41,
    high24h: 649.5,
    low24h: 631.0,
    volBase24h: 412880.5,
    volQuote24h: 265194012.0,
    leverageBadge: "5x",
    presetName: "CRYPTO_SPOT",
    feeBps: 5,
  },
  {
    id: "PAXG/USDT",
    base: "PAXG",
    quote: "USDT",
    label: "PAXG/USDT",
    subtitle: "PAX Gold Spot",
    category: "GOLD",
    price: 2918.4,
    priceDecimals: 2,
    amountDecimals: 3,
    tickOptions: [0.1, 0.5, 1],
    changeAbs: 24.6,
    changePct: 0.85,
    high24h: 2926.0,
    low24h: 2889.5,
    volBase24h: 18420.2,
    volQuote24h: 53751200.0,
    leverageBadge: "3x",
    presetName: "XAUUSD_GOLD",
    feeBps: 3,
    favorite: true,
  },
  {
    id: "XAU/USD",
    base: "XAU",
    quote: "USD",
    label: "XAU/USD",
    subtitle: "Gold Spot (Paper)",
    category: "GOLD",
    price: 2921.75,
    priceDecimals: 2,
    amountDecimals: 2,
    tickOptions: [0.05, 0.25, 1],
    changeAbs: 27.15,
    changePct: 0.94,
    high24h: 2929.4,
    low24h: 2891.2,
    volBase24h: 94210.0,
    volQuote24h: 275120410.0,
    leverageBadge: "5x",
    presetName: "XAUUSD_GOLD",
    feeBps: 3,
    favorite: true,
  },
  {
    id: "BBCA/IDR",
    base: "BBCA",
    quote: "IDR",
    label: "BBCA/IDR",
    subtitle: "Bank Central Asia (IDX)",
    category: "IDX",
    price: 9650,
    priceDecimals: 0,
    amountDecimals: 0,
    tickOptions: [25, 50, 100],
    changeAbs: 125,
    changePct: 1.31,
    high24h: 9725,
    low24h: 9500,
    volBase24h: 82410000,
    volQuote24h: 795256500000,
    presetName: "ID_EQUITIES_IDX",
    feeBps: 25,
    favorite: true,
  },
  {
    id: "BBRI/IDR",
    base: "BBRI",
    quote: "IDR",
    label: "BBRI/IDR",
    subtitle: "Bank Rakyat Indonesia",
    category: "IDX",
    price: 4480,
    priceDecimals: 0,
    amountDecimals: 0,
    tickOptions: [10, 20, 50],
    changeAbs: -60,
    changePct: -1.32,
    high24h: 4560,
    low24h: 4450,
    volBase24h: 194210000,
    volQuote24h: 870060800000,
    presetName: "ID_EQUITIES_IDX",
    feeBps: 25,
  },
  {
    id: "1INCH/BTC",
    base: "1INCH",
    quote: "BTC",
    label: "1INCH/BTC",
    subtitle: "1inch Network",
    category: "BTC",
    price: 0.00000641,
    priceDecimals: 8,
    amountDecimals: 1,
    tickOptions: [0.00000001, 0.00000005],
    changeAbs: -0.00000004,
    changePct: -0.62,
    high24h: 0.00000658,
    low24h: 0.00000632,
    volBase24h: 412000,
    volQuote24h: 2.64,
    leverageBadge: "5x",
    presetName: "CRYPTO_SPOT",
    feeBps: 5,
  },
  {
    id: "AAVE/BTC",
    base: "AAVE",
    quote: "BTC",
    label: "AAVE/BTC",
    subtitle: "Aave Protocol",
    category: "BTC",
    price: 0.001491,
    priceDecimals: 6,
    amountDecimals: 2,
    tickOptions: [0.000001, 0.000005],
    changeAbs: -0.000026,
    changePct: -1.71,
    high24h: 0.00153,
    low24h: 0.00147,
    volBase24h: 14210,
    volQuote24h: 21.18,
    leverageBadge: "5x",
    presetName: "CRYPTO_SPOT",
    feeBps: 5,
  },
  {
    id: "ADA/BTC",
    base: "ADA",
    quote: "BTC",
    label: "ADA/BTC",
    subtitle: "Cardano",
    category: "BTC",
    price: 0.00000658,
    priceDecimals: 8,
    amountDecimals: 1,
    tickOptions: [0.00000001, 0.00000005],
    changeAbs: -0.00000003,
    changePct: -0.45,
    high24h: 0.00000671,
    low24h: 0.00000648,
    volBase24h: 8420000,
    volQuote24h: 55.4,
    leverageBadge: "10x",
    presetName: "CRYPTO_SPOT",
    feeBps: 5,
  },
  {
    id: "AEVO/BTC",
    base: "AEVO",
    quote: "BTC",
    label: "AEVO/BTC",
    subtitle: "Aevo",
    category: "BTC",
    price: 0.00000839,
    priceDecimals: 8,
    amountDecimals: 1,
    tickOptions: [0.00000001, 0.00000005],
    changeAbs: -0.00000004,
    changePct: -0.47,
    high24h: 0.00000855,
    low24h: 0.00000821,
    volBase24h: 1920000,
    volQuote24h: 16.1,
    presetName: "CRYPTO_SPOT",
    feeBps: 5,
  },
  {
    id: "AGLD/BTC",
    base: "AGLD",
    quote: "BTC",
    label: "AGLD/BTC",
    subtitle: "Adventure Gold",
    category: "BTC",
    price: 0.00001495,
    priceDecimals: 8,
    amountDecimals: 1,
    tickOptions: [0.00000001, 0.00000005],
    changeAbs: -0.00000058,
    changePct: -3.73,
    high24h: 0.0000158,
    low24h: 0.0000146,
    volBase24h: 640000,
    volQuote24h: 9.57,
    leverageBadge: "3x",
    presetName: "CRYPTO_SPOT",
    feeBps: 5,
  },
  {
    id: "ALGO/BTC",
    base: "ALGO",
    quote: "BTC",
    label: "ALGO/BTC",
    subtitle: "Algorand",
    category: "BTC",
    price: 0.0000024,
    priceDecimals: 8,
    amountDecimals: 1,
    tickOptions: [0.00000001, 0.00000005],
    changeAbs: 0.00000001,
    changePct: 0.42,
    high24h: 0.00000246,
    low24h: 0.00000235,
    volBase24h: 12100000,
    volQuote24h: 29.04,
    leverageBadge: "5x",
    presetName: "CRYPTO_SPOT",
    feeBps: 5,
  },
]

export const TICKER_STRIP: TickerStripItem[] = [
  { symbol: "BTCUSDT", changePct: 1.62, price: "89,420.50" },
  { symbol: "PAXGUSDT", changePct: 0.85, price: "2,918.40" },
  { symbol: "ETHUSDT", changePct: -1.33, price: "3,124.80" },
  { symbol: "SOLUSDT", changePct: 3.96, price: "194.65" },
  { symbol: "XAUUSD", changePct: 0.94, price: "2,921.75" },
  { symbol: "BBCA.JK", changePct: 1.31, price: "9,650" },
  { symbol: "BNBUSDT", changePct: 1.41, price: "642.30" },
  { symbol: "USDTDAI", changePct: 0.04, price: "1.0004" },
  { symbol: "RAYUSDT", changePct: 4.82, price: "2.4808" },
  { symbol: "INJUSDT", changePct: 3.88, price: "27.01" },
]

export function formatNum(value: number, decimals: number): string {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })
}

export function formatCompact(value: number): string {
  const abs = Math.abs(value)
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (abs >= 10_000) return value.toLocaleString("en-US", { maximumFractionDigits: 1 })
  return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export function generateOrderBook(
  pair: MarketPair,
  tickSize: number,
): { asks: OrderBookRow[]; bids: OrderBookRow[] } {
  const rand = mulberry32(hashString(`${pair.id}:ob:${tickSize}`))
  const asksRaw: Omit<OrderBookRow, "depthPct">[] = []
  const bidsRaw: Omit<OrderBookRow, "depthPct">[] = []

  const baseSizeScale =
    pair.price > 10_000 ? 0.65 : pair.price > 1_000 ? 4.5 : pair.price > 50 ? 32 : 4200

  for (let i = 1; i <= 14; i++) {
    const p = Number((pair.price + tickSize * i).toFixed(pair.priceDecimals))
    const weight = i <= 3 ? 2.4 : i <= 7 ? 1.2 : 0.7
    const amount = Number(((0.15 + rand() * 3.8) * baseSizeScale * weight).toFixed(pair.amountDecimals))
    asksRaw.push({ price: p, amount, total: p * amount })
  }

  for (let i = 1; i <= 12; i++) {
    const p = Math.max(tickSize, Number((pair.price - tickSize * i).toFixed(pair.priceDecimals)))
    const weight = i <= 3 ? 2.6 : i <= 6 ? 1.4 : 0.8
    const amount = Number(((0.2 + rand() * 3.9) * baseSizeScale * weight).toFixed(pair.amountDecimals))
    bidsRaw.push({ price: p, amount, total: p * amount })
  }

  const maxAskAmt = Math.max(...asksRaw.map((r) => r.amount), 1e-9)
  const maxBidAmt = Math.max(...bidsRaw.map((r) => r.amount), 1e-9)

  // Asks displayed highest -> lowest (closest to spread at bottom)
  const asks: OrderBookRow[] = asksRaw
    .reverse()
    .map((r) => ({ ...r, depthPct: Math.min(100, Math.round((r.amount / maxAskAmt) * 100)) }))

  const bids: OrderBookRow[] = bidsRaw.map((r) => ({
    ...r,
    depthPct: Math.min(100, Math.round((r.amount / maxBidAmt) * 100)),
  }))

  return { asks, bids }
}

export function generateMoneyFlow(
  pair: MarketPair,
  timeframe: "15m" | "1h" | "4h" | "1D",
): MoneyFlowSnapshot {
  const rand = mulberry32(hashString(`${pair.id}:mf:${timeframe}`))
  const tfMult = timeframe === "15m" ? 1 : timeframe === "1h" ? 3.8 : timeframe === "4h" ? 13.5 : 48
  const baseVol = pair.id === "USDT/DAI" ? 1 : Math.max(0.8, Math.log10(Math.max(pair.volQuote24h, 1000)) * 1.4)

  const largeBuy = Number(((24500 + rand() * 14000) * tfMult * baseVol).toFixed(2))
  const largeSell = Number(((14000 + rand() * 11500) * tfMult * baseVol).toFixed(2))
  const medBuy = Number(((9200 + rand() * 8800) * tfMult * baseVol).toFixed(2))
  const medSell = Number(((12400 + rand() * 10500) * tfMult * baseVol).toFixed(2))
  const smallBuy = Number(((10500 + rand() * 6200) * tfMult * baseVol).toFixed(2))
  const smallSell = Number(((6800 + rand() * 4800) * tfMult * baseVol).toFixed(2))

  const rows: MoneyFlowRow[] = [
    { tier: "Large", buy: largeBuy, sell: largeSell, inflow: largeBuy - largeSell },
    { tier: "Medium", buy: medBuy, sell: medSell, inflow: medBuy - medSell },
    { tier: "Small", buy: smallBuy, sell: smallSell, inflow: smallBuy - smallSell },
  ]

  const totalBuy = largeBuy + medBuy + smallBuy
  const totalSell = largeSell + medSell + smallSell
  const totalInflow = totalBuy - totalSell
  const grandTotal = Math.max(totalBuy + totalSell, 1)

  const slices: MoneyFlowSlice[] = [
    {
      id: "large-buy",
      label: "Large Buys",
      side: "buy",
      tier: "Large",
      value: largeBuy,
      pct: (largeBuy / grandTotal) * 100,
      color: "#0ecb81",
    },
    {
      id: "med-buy",
      label: "Medium Buys",
      side: "buy",
      tier: "Medium",
      value: medBuy,
      pct: (medBuy / grandTotal) * 100,
      color: "#3ddc97",
    },
    {
      id: "small-buy",
      label: "Small Buys",
      side: "buy",
      tier: "Small",
      value: smallBuy,
      pct: (smallBuy / grandTotal) * 100,
      color: "#7ae5b8",
    },
    {
      id: "large-sell",
      label: "Large Sells",
      side: "sell",
      tier: "Large",
      value: largeSell,
      pct: (largeSell / grandTotal) * 100,
      color: "#c84659",
    },
    {
      id: "med-sell",
      label: "Medium Sells",
      side: "sell",
      tier: "Medium",
      value: medSell,
      pct: (medSell / grandTotal) * 100,
      color: "#9d3c4c",
    },
    {
      id: "small-sell",
      label: "Small Sells",
      side: "sell",
      tier: "Small",
      value: smallSell,
      pct: (smallSell / grandTotal) * 100,
      color: "#6d313d",
    },
  ]

  const dailyBars = ["D-4", "D-3", "D-2", "D-1", "Today"].map((label, idx) => {
    const sign = rand() > 0.35 ? 1 : -1
    const val = Number((sign * (320_000 + rand() * 1_650_000) * (idx === 4 ? 1.15 : 1)).toFixed(2))
    return { label, value: val }
  })
  const fiveDayTotal = dailyBars.reduce((acc, b) => acc + b.value, 0)

  let cum = 0
  const cumulativeLine = Array.from({ length: 24 }, (_, i) => {
    cum += (rand() - 0.54) * 140_000
    return { label: `${String(i).padStart(2, "0")}:00`, value: Number(cum.toFixed(0)) }
  })

  return {
    timeframe,
    rows,
    totalBuy,
    totalSell,
    totalInflow,
    slices,
    fiveDayTotal,
    dailyBars,
    cumulativeLine,
  }
}

export function generateMarketTrades(pair: MarketPair): MarketTrade[] {
  const rand = mulberry32(hashString(`${pair.id}:trades`))
  const tick = pair.tickOptions[0] ?? 0.01
  const baseAmt = pair.price > 10_000 ? 0.12 : pair.price > 1_000 ? 1.4 : pair.price > 50 ? 14 : 18
  const trades: MarketTrade[] = []

  let sec = 15 * 3600 + 41 * 60 + 22
  for (let i = 0; i < 20; i++) {
    const side: "buy" | "sell" = rand() > 0.44 ? "buy" : "sell"
    const delta = (Math.floor(rand() * 5) - 2) * tick
    const price = Number(Math.max(tick, pair.price + delta).toFixed(pair.priceDecimals))
    const amount = Number(((0.2 + rand() * 4.5) * baseAmt).toFixed(pair.amountDecimals))
    const hh = String(Math.floor(sec / 3600) % 24).padStart(2, "0")
    const mm = String(Math.floor((sec % 3600) / 60)).padStart(2, "0")
    const ss = String(sec % 60).padStart(2, "0")
    trades.push({
      id: `${pair.id}-t-${i}`,
      price,
      amount,
      time: `${hh}:${mm}:${ss}`,
      side,
    })
    sec -= Math.max(1, Math.floor(rand() * 9))
  }
  return trades
}

export function generateCandles(pair: MarketPair, count = 64): CandleBar[] {
  const rand = mulberry32(hashString(`${pair.id}:candles`))
  const volStep = pair.price * 0.0028
  let prev = pair.price * (1 - 0.014)
  const raw: { open: number; high: number; low: number; close: number; volume: number }[] = []

  for (let i = 0; i < count; i++) {
    const open = prev
    const drift = (pair.price - open) * 0.045
    const shock = (rand() - 0.49) * volStep * 2.2
    const close = Math.max(pair.tickOptions[0] ?? 0.0001, open + drift + shock)
    const wickUp = rand() * volStep * 1.1
    const wickDown = rand() * volStep * 1.1
    const high = Math.max(open, close) + wickUp
    const low = Math.max(pair.tickOptions[0] ?? 0.0001, Math.min(open, close) - wickDown)
    const volume = (0.4 + rand() * 2.2) * (pair.volBase24h / 240)
    raw.push({ open, high, low, close, volume })
    prev = close
  }

  // Anchor last candle close to pair.price for visual consistency
  const last = raw[raw.length - 1]
  if (last) {
    last.close = pair.price
    last.high = Math.max(last.high, pair.price)
    last.low = Math.min(last.low, pair.price)
  }

  let emaFast = raw[0]?.close ?? pair.price
  let emaSlow = raw[0]?.close ?? pair.price
  let cumPV = 0
  let cumV = 0

  return raw.map((c, idx) => {
    emaFast = c.close * (2 / 10) + emaFast * (1 - 2 / 10)
    emaSlow = c.close * (2 / 22) + emaSlow * (1 - 2 / 22)
    const typical = (c.high + c.low + c.close) / 3
    cumPV += typical * c.volume
    cumV += c.volume
    const vwap = cumV > 0 ? cumPV / cumV : c.close
    const mins = 9 * 60 + idx * 15
    const hh = String(Math.floor(mins / 60) % 24).padStart(2, "0")
    const mm = String(mins % 60).padStart(2, "0")
    return {
      index: idx,
      timeLabel: `${hh}:${mm}`,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
      emaFast,
      emaSlow,
      vwap,
    }
  })
}

export const CONTEXT_HEADLINES: ContextHeadline[] = [
  {
    id: "ctx-1",
    source: "Federal Reserve / Policy",
    time: "14:30 UTC",
    title: "FOMC Minutes signal data-dependent rate path; yields steady near range highs",
    sentiment: "NEUTRAL",
    impactScore: 0.72,
    category: "CENTRAL_BANK",
  },
  {
    id: "ctx-2",
    source: "Macro / Trade",
    time: "13:15 UTC",
    title: "Tariff escalation headlines lift safe-haven gold demand (XAU/PAXG); equities cautious",
    sentiment: "BULLISH",
    impactScore: 0.84,
    category: "GEOPOLITICS_TARIFF",
  },
  {
    id: "ctx-3",
    source: "Bank Indonesia / IDX",
    time: "07:45 UTC",
    title: "BI maintains benchmark rate to anchor Rupiah stability; major IDX banks resilient",
    sentiment: "BULLISH",
    impactScore: 0.65,
    category: "ID_EQUITIES_MACRO",
  },
  {
    id: "ctx-4",
    source: "Crypto Market Structure",
    time: "11:20 UTC",
    title: "Spot ETF net inflows remain positive while 1m microstructure noise stays high",
    sentiment: "BULLISH",
    impactScore: 0.58,
    category: "CRYPTO_FLOW",
  },
]
