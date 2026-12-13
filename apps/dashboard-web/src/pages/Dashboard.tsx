import * as React from "react"
import { CheckCircle2, AlertCircle } from "lucide-react"
import {
  MARKET_PAIRS,
  formatNum,
  generateCandles,
  generateMarketTrades,
  generateMoneyFlow,
  generateOrderBook,
  type PaperTrade,
} from "@/data/mockTerminalData"
import { TopNavAndPairBar } from "@/components/dashboard/TopNavAndPairBar"
import { OrderBookPanel } from "@/components/dashboard/OrderBookPanel"
import {
  CenterAnalyticsPanel,
  type CenterTab,
} from "@/components/dashboard/CenterAnalyticsPanel"
import {
  SpotOrderPanel,
  type MarginTab,
  type OrderTypeTab,
} from "@/components/dashboard/SpotOrderPanel"
import { RightMarketPanel } from "@/components/dashboard/RightMarketPanel"
import { BottomStatusBar } from "@/components/dashboard/BottomStatusBar"
import { cn } from "@/lib/utils"

type MobilePane = "trade" | "analytics" | "book" | "markets"

const INITIAL_PAPER_BALANCES: Record<string, number> = {
  USDT: 25_000,
  DAI: 10_000,
  USD: 25_000,
  IDR: 150_000_000,
  BTC: 0.45,
  ETH: 4.2,
  SOL: 65,
  BNB: 18,
  PAXG: 3.5,
  XAU: 3.5,
  BBCA: 2_500,
  BBRI: 5_000,
  "1INCH": 15_000,
  AAVE: 12,
  ADA: 12_000,
  AEVO: 8_000,
  AGLD: 4_000,
  ALGO: 20_000,
}

interface ToastState {
  id: number
  kind: "ok" | "err"
  message: string
}

export default function Dashboard() {
  const [activePairId, setActivePairId] = React.useState<string>("BTC/USDT")
  const [activeNav, setActiveNav] = React.useState<string>("trade")
  const [centerTab, setCenterTab] = React.useState<CenterTab>("trading-data")
  const [mfTimeframe, setMfTimeframe] = React.useState<"15m" | "1h" | "4h" | "1D">("15m")
  const [mobilePane, setMobilePane] = React.useState<MobilePane>("analytics")

  const [favorites, setFavorites] = React.useState<Set<string>>(
    () => new Set(MARKET_PAIRS.filter((p) => p.favorite).map((p) => p.id)),
  )
  const [balances, setBalances] = React.useState<Record<string, number>>(() => ({
    ...INITIAL_PAPER_BALANCES,
  }))
  const [paperTrades, setPaperTrades] = React.useState<PaperTrade[]>([])
  const [selectedPrice, setSelectedPrice] = React.useState<number | null>(null)
  const [toast, setToast] = React.useState<ToastState | null>(null)

  const searchInputRef = React.useRef<HTMLInputElement>(null)
  const tradeSeqRef = React.useRef(1)

  const activePair = React.useMemo(
    () => MARKET_PAIRS.find((p) => p.id === activePairId) ?? MARKET_PAIRS[0],
    [activePairId],
  )

  const [tickSize, setTickSize] = React.useState<number>(activePair.tickOptions[0] ?? 0.01)

  React.useEffect(() => {
    setTickSize(activePair.tickOptions[0] ?? 0.01)
    setSelectedPrice(null)
  }, [activePair.id, activePair.tickOptions])

  const orderBook = React.useMemo(
    () => generateOrderBook(activePair, tickSize),
    [activePair, tickSize],
  )
  const moneyFlow = React.useMemo(
    () => generateMoneyFlow(activePair, mfTimeframe),
    [activePair, mfTimeframe],
  )
  const marketTrades = React.useMemo(
    () => generateMarketTrades(activePair),
    [activePair],
  )
  const candles = React.useMemo(() => generateCandles(activePair, 64), [activePair])

  const showToast = React.useCallback((kind: "ok" | "err", message: string) => {
    const id = tradeSeqRef.current + 1000
    setToast({ id, kind, message })
  }, [])

  React.useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 3600)
    return () => window.clearTimeout(timer)
  }, [toast])

  const handleToggleFavorite = (pairId: string) => {
    setFavorites((prev) => {
      const next = new Set(prev)
      if (next.has(pairId)) next.delete(pairId)
      else next.add(pairId)
      return next
    })
  }

  const handleResetPaperFaucet = () => {
    setBalances({ ...INITIAL_PAPER_BALANCES })
    showToast("ok", "Paper Faucet reset: saldo simulasi dipulihkan ke nilai awal.")
  }

  const handleSelectNav = (nav: string) => {
    setActiveNav(nav)
    if (nav === "context") setCenterTab("context")
    else if (nav === "strategy" || nav === "ablation") setCenterTab("trading-analysis")
    else if (nav === "trade") setCenterTab("trading-data")
    else if (nav === "markets") {
      setMobilePane("markets")
      searchInputRef.current?.focus()
    }
  }

  const handleSubmitPaperOrder = (order: {
    side: "buy" | "sell"
    orderType: OrderTypeTab
    marginMode: MarginTab
    price: number
    amount: number
    tpSl: boolean
  }) => {
    const notional = order.price * order.amount
    const feeQuote = notional * (activePair.feeBps / 10_000)
    const curQuote = balances[activePair.quote] ?? 0
    const curBase = balances[activePair.base] ?? 0

    if (order.side === "buy") {
      const required = notional + feeQuote
      if (required > curQuote) {
        showToast(
          "err",
          `Saldo paper ${activePair.quote} tidak cukup (butuh ${formatNum(required, 2)} ${activePair.quote}).`,
        )
        return
      }
      setBalances((prev) => ({
        ...prev,
        [activePair.quote]: Math.max(0, (prev[activePair.quote] ?? 0) - required),
        [activePair.base]: (prev[activePair.base] ?? 0) + order.amount,
      }))
    } else {
      if (order.amount > curBase) {
        showToast(
          "err",
          `Saldo paper ${activePair.base} tidak cukup (tersedia ${formatNum(curBase, 4)} ${activePair.base}).`,
        )
        return
      }
      setBalances((prev) => ({
        ...prev,
        [activePair.base]: Math.max(0, (prev[activePair.base] ?? 0) - order.amount),
        [activePair.quote]: (prev[activePair.quote] ?? 0) + Math.max(0, notional - feeQuote),
      }))
    }

    const seq = tradeSeqRef.current++
    const sec = 15 * 3600 + 42 * 60 + (seq % 60)
    const timeStr = `${String(Math.floor(sec / 3600) % 24).padStart(2, "0")}:${String(
      Math.floor((sec % 3600) / 60),
    ).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`

    const newTrade: PaperTrade = {
      id: `paper-${seq}`,
      pairId: activePair.id,
      side: order.side,
      price: order.price,
      amount: order.amount,
      time: timeStr,
      orderType: order.orderType,
      marginMode: order.marginMode,
      feeQuote,
      status: "FILLED",
    }

    setPaperTrades((prev) => [newTrade, ...prev])
    showToast(
      "ok",
      `[PAPER ${order.orderType.toUpperCase()}] ${order.side === "buy" ? "BUY" : "SELL"} ${formatNum(
        order.amount,
        Math.max(2, activePair.amountDecimals),
      )} ${activePair.base} @ ${formatNum(order.price, activePair.priceDecimals)} ${
        activePair.quote
      } (Fee ${formatNum(feeQuote, 4)} ${activePair.quote})`,
    )
  }

  const pairPaperTrades = React.useMemo(
    () => paperTrades.filter((t) => t.pairId === activePair.id),
    [paperTrades, activePair.id],
  )

  return (
    <div className="flex min-h-screen flex-col bg-bn-bg text-bn-text">
      {/* Top Navigation + Announcement + Pair Stats */}
      <TopNavAndPairBar
        activePair={activePair}
        isFavorite={favorites.has(activePair.id)}
        onToggleFavorite={() => handleToggleFavorite(activePair.id)}
        onResetPaperFaucet={handleResetPaperFaucet}
        onFocusSearch={() => {
          setMobilePane("markets")
          searchInputRef.current?.focus()
        }}
        activeNav={activeNav}
        onSelectNav={handleSelectNav}
      />

      {/* Mobile View Switcher (< lg) */}
      <div className="grid grid-cols-4 border-b border-bn-line bg-[#14161b] text-[12px] font-medium lg:hidden">
        {(
          [
            { id: "analytics", label: "Data & Chart" },
            { id: "trade", label: "Paper Trade" },
            { id: "book", label: "Order Book" },
            { id: "markets", label: "Markets" },
          ] as { id: MobilePane; label: string }[]
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setMobilePane(tab.id)}
            className={cn(
              "relative py-2.5 text-center transition-colors",
              mobilePane === tab.id ? "text-bn-yellow" : "text-bn-sub",
            )}
          >
            {tab.label}
            {mobilePane === tab.id && (
              <span className="absolute inset-x-3 bottom-0 h-[2px] bg-bn-yellow" />
            )}
          </button>
        ))}
      </div>

      {/* Main 3-Column Dense Pro Grid (Binance Spot Matched) */}
      <main className="grid flex-1 grid-cols-1 lg:grid-cols-[265px_minmax(0,1fr)_280px] xl:grid-cols-[280px_minmax(0,1fr)_305px]">
        {/* LEFT COLUMN: Order Book */}
        <div className={cn(mobilePane === "book" ? "block" : "hidden lg:block")}>
          <OrderBookPanel
            pair={activePair}
            asks={orderBook.asks}
            bids={orderBook.bids}
            tickSize={tickSize}
            onChangeTickSize={setTickSize}
            onSelectPrice={(p) => {
              setSelectedPrice(p)
              if (window.innerWidth < 1024) setMobilePane("trade")
            }}
          />
        </div>

        {/* CENTER COLUMN: Top Analytics/Chart + Bottom Paper Order Entry */}
        <div className="flex min-w-0 flex-col">
          <div className={cn(mobilePane === "analytics" ? "block" : "hidden lg:block")}>
            <CenterAnalyticsPanel
              pair={activePair}
              activeTab={centerTab}
              onTabChange={setCenterTab}
              moneyFlow={moneyFlow}
              mfTimeframe={mfTimeframe}
              onChangeMfTimeframe={setMfTimeframe}
              candles={candles}
            />
          </div>

          <div
            className={cn(
              "flex flex-1 flex-col",
              mobilePane === "trade" ? "flex" : "hidden lg:flex",
            )}
          >
            <SpotOrderPanel
              pair={activePair}
              quoteBalance={balances[activePair.quote] ?? 0}
              baseBalance={balances[activePair.base] ?? 0}
              selectedPrice={selectedPrice}
              onSubmitPaperOrder={handleSubmitPaperOrder}
              onResetFaucet={handleResetPaperFaucet}
            />
          </div>
        </div>

        {/* RIGHT COLUMN: Market Pairs + Market/My Trades */}
        <div className={cn(mobilePane === "markets" ? "block" : "hidden lg:block")}>
          <RightMarketPanel
            pairs={MARKET_PAIRS}
            activePair={activePair}
            favorites={favorites}
            onToggleFavorite={handleToggleFavorite}
            onSelectPair={(id) => {
              setActivePairId(id)
              if (window.innerWidth < 1024) setMobilePane("analytics")
            }}
            marketTrades={marketTrades}
            paperTrades={pairPaperTrades}
            searchInputRef={searchInputRef}
          />
        </div>
      </main>

      {/* Bottom Ticker & Status Bar */}
      <BottomStatusBar />

      {/* Paper Order Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            "fixed right-4 bottom-10 z-50 flex max-w-md items-center gap-2 rounded-md border px-3.5 py-2.5 text-[12px] shadow-2xl",
            toast.kind === "ok"
              ? "border-bn-green/40 bg-[#1e2329] text-bn-text"
              : "border-bn-red/40 bg-[#1e2329] text-bn-text",
          )}
        >
          {toast.kind === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-bn-green" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 text-bn-red" />
          )}
          <span className="leading-snug">{toast.message}</span>
        </div>
      )}
    </div>
  )
}
