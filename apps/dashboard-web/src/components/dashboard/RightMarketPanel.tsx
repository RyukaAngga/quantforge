import * as React from "react"
import { Search, Star } from "lucide-react"
import {
  formatNum,
  type MarketPair,
  type MarketTrade,
  type PaperTrade,
  type QuoteCategory,
} from "@/data/mockTerminalData"
import { cn } from "@/lib/utils"

interface RightMarketPanelProps {
  pairs: MarketPair[]
  activePair: MarketPair
  favorites: Set<string>
  onToggleFavorite: (pairId: string) => void
  onSelectPair: (pairId: string) => void
  marketTrades: MarketTrade[]
  paperTrades: PaperTrade[]
  searchInputRef?: React.RefObject<HTMLInputElement>
}

const QUOTE_TABS: QuoteCategory[] = ["USDT", "BTC", "GOLD", "IDX", "ALL"]

export function RightMarketPanel({
  pairs,
  activePair,
  favorites,
  onToggleFavorite,
  onSelectPair,
  marketTrades,
  paperTrades,
  searchInputRef,
}: RightMarketPanelProps) {
  const [query, setQuery] = React.useState("")
  const [category, setCategory] = React.useState<QuoteCategory>("ALL")
  const [tradeTab, setTradeTab] = React.useState<"market" | "mine">("market")
  const [sortBy, setSortBy] = React.useState<"pair" | "price" | "change">("pair")
  const [sortAsc, setSortAsc] = React.useState(true)

  const filteredPairs = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = pairs.filter((p) => {
      if (category !== "ALL" && p.category !== category) return false
      if (!q) return true
      return (
        p.label.toLowerCase().includes(q) ||
        p.subtitle.toLowerCase().includes(q) ||
        p.base.toLowerCase().includes(q)
      )
    })
    return [...list].sort((a, b) => {
      const dir = sortAsc ? 1 : -1
      if (sortBy === "price") return (a.price - b.price) * dir
      if (sortBy === "change") return (a.changePct - b.changePct) * dir
      return a.label.localeCompare(b.label) * dir
    })
  }, [pairs, query, category, sortBy, sortAsc])

  const handleSort = (col: "pair" | "price" | "change") => {
    if (sortBy === col) setSortAsc((v) => !v)
    else {
      setSortBy(col)
      setSortAsc(col === "pair")
    }
  }

  return (
    <aside
      aria-label="Markets and Trades"
      className="flex h-full flex-col border-l border-bn-line bg-bn-bg text-[11px] select-none"
    >
      {/* TOP HALF: Search + Pair Watchlist */}
      <div className="flex flex-col border-b border-bn-line">
        {/* Search Input */}
        <div className="p-2.5 pb-2">
          <div className="flex h-7 items-center gap-1.5 rounded bg-bn-card px-2 focus-within:ring-1 focus-within:ring-bn-yellow/70">
            <Search className="h-3.5 w-3.5 shrink-0 text-bn-sub" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search pair (BTC, XAU, BBCA...)"
              className="w-full bg-transparent text-[11px] text-bn-text placeholder:text-bn-sub focus:outline-none"
            />
          </div>
        </div>

        {/* Quote Category Tabs */}
        <div className="flex items-center gap-3 border-b border-bn-line px-3 pb-1.5 text-[11px]">
          {QUOTE_TABS.map((tab) => {
            const active = category === tab
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setCategory(tab)}
                className={cn(
                  "relative pb-1 font-medium transition-colors",
                  active ? "text-bn-text" : "text-bn-sub hover:text-bn-text",
                )}
              >
                {tab}
                {active && (
                  <span className="absolute inset-x-0 -bottom-[7px] h-[2px] bg-bn-yellow" />
                )}
              </button>
            )
          })}
        </div>

        {/* Table Header */}
        <div className="grid grid-cols-[1.25fr_1fr_0.75fr] px-3 py-1.5 text-[11px] text-bn-sub">
          <button
            type="button"
            onClick={() => handleSort("pair")}
            className="text-left hover:text-bn-text"
          >
            Pair {sortBy === "pair" ? (sortAsc ? "▴" : "▾") : ""}
          </button>
          <button
            type="button"
            onClick={() => handleSort("price")}
            className="text-right hover:text-bn-text"
          >
            Price {sortBy === "price" ? (sortAsc ? "▴" : "▾") : ""}
          </button>
          <button
            type="button"
            onClick={() => handleSort("change")}
            className="text-right hover:text-bn-text"
          >
            Change {sortBy === "change" ? (sortAsc ? "▴" : "▾") : ""}
          </button>
        </div>

        {/* Scrollable Pair Rows */}
        <div className="bn-scroll max-h-[272px] overflow-y-auto pb-1">
          {filteredPairs.map((pair) => {
            const isSelected = pair.id === activePair.id
            const isFav = favorites.has(pair.id)
            const isUp = pair.changePct >= 0
            return (
              <div
                key={pair.id}
                onClick={() => onSelectPair(pair.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault()
                    onSelectPair(pair.id)
                  }
                }}
                className={cn(
                  "grid cursor-pointer grid-cols-[1.25fr_1fr_0.75fr] items-center px-3 py-[5px] transition-colors",
                  isSelected ? "bg-bn-card" : "hover:bg-bn-card/60",
                )}
              >
                <div className="flex items-center gap-1.5 truncate">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      onToggleFavorite(pair.id)
                    }}
                    className={cn(
                      "shrink-0",
                      isFav ? "text-bn-yellow" : "text-bn-sub/50 hover:text-bn-sub",
                    )}
                    aria-label={`Favorite ${pair.label}`}
                  >
                    <Star className={cn("h-3 w-3", isFav && "fill-bn-yellow")} />
                  </button>
                  <span className="truncate font-medium text-bn-text">
                    {pair.base}
                    <span className="text-bn-sub">/{pair.quote}</span>
                  </span>
                  {pair.leverageBadge && (
                    <span className="rounded bg-bn-card2 px-1 py-[1px] text-[9px] font-medium text-bn-yellow">
                      {pair.leverageBadge}
                    </span>
                  )}
                </div>

                <span
                  className={cn(
                    "tnum text-right font-medium",
                    isUp ? "text-bn-green" : "text-bn-red",
                  )}
                >
                  {formatNum(pair.price, Math.min(pair.priceDecimals, 6))}
                </span>

                <span
                  className={cn(
                    "tnum text-right font-medium",
                    isUp ? "text-bn-green" : "text-bn-red",
                  )}
                >
                  {isUp ? "+" : ""}
                  {pair.changePct.toFixed(2)}%
                </span>
              </div>
            )
          })}
          {filteredPairs.length === 0 && (
            <div className="px-3 py-6 text-center text-bn-sub">No matching pairs</div>
          )}
        </div>
      </div>

      {/* BOTTOM HALF: Market Trades | My Trades */}
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-4 border-b border-bn-line px-3 pt-2 pb-1.5 text-[12px]">
          <button
            type="button"
            onClick={() => setTradeTab("market")}
            className={cn(
              "relative pb-1 font-semibold transition-colors",
              tradeTab === "market" ? "text-bn-text" : "text-bn-sub hover:text-bn-text",
            )}
          >
            Market Trades
            {tradeTab === "market" && (
              <span className="absolute inset-x-0 -bottom-[7px] h-[2px] bg-bn-yellow" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setTradeTab("mine")}
            className={cn(
              "relative pb-1 font-semibold transition-colors",
              tradeTab === "mine" ? "text-bn-text" : "text-bn-sub hover:text-bn-text",
            )}
          >
            My Trades
            {paperTrades.length > 0 && (
              <span className="ml-1 rounded bg-bn-yellow/20 px-1 text-[10px] text-bn-yellow">
                {paperTrades.length}
              </span>
            )}
            {tradeTab === "mine" && (
              <span className="absolute inset-x-0 -bottom-[7px] h-[2px] bg-bn-yellow" />
            )}
          </button>
        </div>

        <div className="grid grid-cols-3 px-3 py-1.5 text-[11px] text-bn-sub">
          <span className="text-left">Price({activePair.quote})</span>
          <span className="text-right">Amount({activePair.base})</span>
          <span className="text-right">Time</span>
        </div>

        <div className="bn-scroll flex-1 overflow-y-auto pb-2">
          {tradeTab === "market" ? (
            marketTrades.map((t) => (
              <div
                key={t.id}
                className="grid grid-cols-3 items-center px-3 py-[3px] hover:bg-bn-card/50"
              >
                <span
                  className={cn(
                    "tnum text-left font-medium",
                    t.side === "buy" ? "text-bn-green" : "text-bn-red",
                  )}
                >
                  {formatNum(t.price, activePair.priceDecimals)}
                </span>
                <span className="tnum text-right text-bn-text">
                  {formatNum(t.amount, activePair.amountDecimals)}
                </span>
                <span className="tnum text-right text-bn-sub">{t.time}</span>
              </div>
            ))
          ) : paperTrades.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-4 py-8 text-center text-bn-sub">
              <p className="text-[12px] text-bn-text">Belum ada paper trade</p>
              <p className="mt-1 text-[11px]">
                Gunakan form Buy / Sell di panel bawah untuk simulasi order kertas.
              </p>
            </div>
          ) : (
            paperTrades.map((t) => (
              <div
                key={t.id}
                className="grid grid-cols-3 items-center px-3 py-[4px] hover:bg-bn-card/50"
              >
                <span
                  className={cn(
                    "tnum text-left font-medium",
                    t.side === "buy" ? "text-bn-green" : "text-bn-red",
                  )}
                >
                  {formatNum(t.price, activePair.priceDecimals)}
                </span>
                <span className="tnum text-right text-bn-text">
                  {formatNum(t.amount, activePair.amountDecimals)}
                </span>
                <span className="tnum text-right text-bn-sub">{t.time}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </aside>
  )
}
