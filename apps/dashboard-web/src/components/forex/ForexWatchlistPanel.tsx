import * as React from "react"
import { Search, Star } from "lucide-react"
import type { FxInstrumentMeta, FxQuote } from "@/lib/fxTypes"
import { cn } from "@/lib/utils"

interface ForexWatchlistPanelProps {
  instruments: FxInstrumentMeta[]
  quotes: Record<string, FxQuote>
  activeSymbol: string
  onSelectSymbol: (symbol: string) => void
}

type CategoryTab = "ALL" | "FX" | "GOLD" | "CRYPTO" | "IDX"

export function ForexWatchlistPanel({
  instruments,
  quotes,
  activeSymbol,
  onSelectSymbol,
}: ForexWatchlistPanelProps) {
  const [query, setQuery] = React.useState("")
  const [tab, setTab] = React.useState<CategoryTab>("ALL")
  const [favorites, setFavorites] = React.useState<Set<string>>(
    () => new Set(["EURUSD", "GBPUSD", "USDJPY", "XAUUSD"]),
  )

  const toggleFav = (sym: string) => {
    setFavorites((prev) => {
      const next = new Set(prev)
      if (next.has(sym)) next.delete(sym)
      else next.add(sym)
      return next
    })
  }

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    return instruments.filter((inst) => {
      if (tab === "FX" && inst.asset_class !== "FOREX_MAJOR" && inst.asset_class !== "FOREX_CROSS") {
        return false
      }
      if (tab === "GOLD" && inst.asset_class !== "XAUUSD_GOLD") return false
      if (tab === "CRYPTO" && inst.asset_class !== "CRYPTO_SPOT") return false
      if (tab === "IDX" && inst.asset_class !== "ID_EQUITIES_IDX") return false
      if (!q) return true
      return (
        inst.symbol.toLowerCase().includes(q) ||
        inst.display_name.toLowerCase().includes(q) ||
        inst.base_currency.toLowerCase().includes(q)
      )
    })
  }, [instruments, query, tab])

  return (
    <aside
      aria-label="Forex Watchlist"
      className="flex h-full flex-col border-r border-bn-line bg-bn-bg text-[11px] select-none"
    >
      {/* Header */}
      <div className="flex h-9 items-center justify-between border-b border-bn-line px-3">
        <span className="text-[12.5px] font-semibold text-bn-text">Market Watch</span>
        <span className="text-[10px] text-bn-sub">Bid / Ask · Pips</span>
      </div>

      {/* Search */}
      <div className="p-2.5 pb-2">
        <div className="flex h-7 items-center gap-1.5 rounded bg-bn-card px-2 focus-within:ring-1 focus-within:ring-bn-yellow/70">
          <Search className="h-3.5 w-3.5 text-bn-sub" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="EURUSD, XAUUSD, GBPJPY..."
            className="w-full bg-transparent text-[11px] text-bn-text placeholder:text-bn-sub focus:outline-none"
          />
        </div>
      </div>

      {/* Asset Filter Tabs */}
      <div className="flex items-center gap-2.5 border-b border-bn-line px-3 pb-1.5 text-[10.5px]">
        {(["ALL", "FX", "GOLD", "CRYPTO", "IDX"] as CategoryTab[]).map((t) => {
          const active = tab === t
          return (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={cn(
                "relative pb-1 font-semibold transition-colors",
                active ? "text-bn-yellow" : "text-bn-sub hover:text-bn-text",
              )}
            >
              {t}
              {active && <span className="absolute inset-x-0 -bottom-[7px] h-[2px] bg-bn-yellow" />}
            </button>
          )
        })}
      </div>

      {/* Column Headers */}
      <div className="grid grid-cols-[1.2fr_1fr_0.65fr] px-3 py-1.5 text-[10.5px] text-bn-sub">
        <span>Symbol</span>
        <span className="text-right">Bid / Ask</span>
        <span className="text-right">Spread</span>
      </div>

      {/* Pair Rows */}
      <div className="bn-scroll flex-1 overflow-y-auto pb-2">
        {filtered.map((inst) => {
          const q = quotes[inst.symbol]
          const isSelected = inst.symbol === activeSymbol
          const isFav = favorites.has(inst.symbol)
          const isUp = (q?.change_pct_24h ?? 0) >= 0

          return (
            <div
              key={inst.symbol}
              onClick={() => onSelectSymbol(inst.symbol)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  onSelectSymbol(inst.symbol)
                }
              }}
              className={cn(
                "grid cursor-pointer grid-cols-[1.2fr_1fr_0.65fr] items-center border-l-2 px-2.5 py-2 transition-colors",
                isSelected
                  ? "border-l-bn-yellow bg-bn-card"
                  : "border-l-transparent hover:bg-bn-card/60",
              )}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      toggleFav(inst.symbol)
                    }}
                    className={cn(
                      "shrink-0",
                      isFav ? "text-bn-yellow" : "text-bn-sub/40 hover:text-bn-sub",
                    )}
                    aria-label={`Star ${inst.display_name}`}
                  >
                    <Star className={cn("h-3 w-3", isFav && "fill-bn-yellow")} />
                  </button>
                  <span className="truncate font-semibold text-bn-text">{inst.display_name}</span>
                </div>
                <div className="mt-0.5 pl-4 text-[10px]">
                  <span className={cn("tnum font-medium", isUp ? "text-bn-green" : "text-bn-red")}>
                    {isUp ? "+" : ""}
                    {(q?.change_pct_24h ?? 0).toFixed(2)}%
                  </span>
                  <span className="ml-1.5 text-[9.5px] text-bn-sub">
                    {inst.asset_class === "FOREX_MAJOR"
                      ? "FX"
                      : inst.asset_class === "FOREX_CROSS"
                        ? "CROSS"
                        : inst.asset_class === "XAUUSD_GOLD"
                          ? "GOLD"
                          : inst.asset_class === "ID_EQUITIES_IDX"
                            ? "IDX"
                            : "SPOT"}
                  </span>
                </div>
              </div>

              <div className="tnum text-right leading-tight">
                <div className="font-semibold text-bn-red">
                  {q ? q.bid.toFixed(inst.price_precision) : "--"}
                </div>
                <div className="text-[10px] text-bn-green">
                  {q ? q.ask.toFixed(inst.price_precision) : "--"}
                </div>
              </div>

              <div className="tnum text-right">
                <span className="rounded bg-bn-card2 px-1.5 py-0.5 text-[10px] font-medium text-bn-text">
                  {q ? `${q.spread_pips.toFixed(1)}p` : "--"}
                </span>
              </div>
            </div>
          )
        })}
      </div>
    </aside>
  )
}
