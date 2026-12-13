import * as React from "react"
import { Check, Search, X } from "lucide-react"
import type { FxInstrumentMeta, FxQuote } from "@/lib/fxTypes"
import { cn } from "@/lib/utils"

interface SymbolSearchModalProps {
  open: boolean
  onClose: () => void
  instruments: FxInstrumentMeta[]
  quotes: Record<string, FxQuote>
  activeSymbol: string
  onSelectSymbol: (symbol: string) => void
}

type FilterCat = "ALL" | "FOREX" | "GOLD" | "CRYPTO" | "IDX"

/**
 * TradingView-style clean Symbol Search Modal (matching reference Image 5).
 */
export function SymbolSearchModal({
  open,
  onClose,
  instruments,
  quotes,
  activeSymbol,
  onSelectSymbol,
}: SymbolSearchModalProps) {
  const [query, setQuery] = React.useState("")
  const [cat, setCat] = React.useState<FilterCat>("ALL")

  React.useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, onClose])

  if (!open) return null

  const filtered = instruments.filter((inst) => {
    if (cat === "FOREX" && inst.asset_class !== "FOREX_MAJOR" && inst.asset_class !== "FOREX_CROSS") return false
    if (cat === "GOLD" && inst.asset_class !== "XAUUSD_GOLD") return false
    if (cat === "CRYPTO" && inst.asset_class !== "CRYPTO_SPOT") return false
    if (cat === "IDX" && inst.asset_class !== "ID_EQUITIES_IDX") return false
    const q = query.trim().toLowerCase()
    if (!q) return true
    return (
      inst.symbol.toLowerCase().includes(q) ||
      inst.display_name.toLowerCase().includes(q) ||
      inst.base_currency.toLowerCase().includes(q) ||
      inst.quote_currency.toLowerCase().includes(q)
    )
  })

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Symbol Search"
        onClick={(e) => e.stopPropagation()}
        className="flex w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-bn-line bg-bn-bg text-bn-text shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-bn-line bg-[#14161b] px-4 py-3">
          <h2 className="text-[14px] font-bold">Select / Search Symbol</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-bn-sub hover:bg-bn-card hover:text-bn-text"
            aria-label="Close symbol search"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 border-b border-bn-line px-4 py-3">
          <div className="flex h-9 items-center gap-2 rounded border border-bn-line bg-bn-card px-3 focus-within:border-bn-yellow">
            <Search className="h-4 w-4 text-bn-sub" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari pair: EURUSD, XAUUSD, USDJPY, GBPJPY, BTCUSDT, BBCA..."
              className="w-full bg-transparent text-[13px] text-bn-text placeholder:text-bn-sub focus:outline-none"
              autoFocus
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(["ALL", "FOREX", "GOLD", "CRYPTO", "IDX"] as FilterCat[]).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCat(c)}
                className={cn(
                  "rounded-full px-3 py-1 text-[11px] font-semibold transition-colors",
                  cat === c
                    ? "bg-bn-text text-[#181a20]"
                    : "bg-bn-card text-bn-sub hover:bg-bn-card2 hover:text-bn-text",
                )}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        <div className="bn-scroll max-h-[360px] divide-y divide-bn-line/40 overflow-y-auto">
          {filtered.map((inst) => {
            const q = quotes[inst.symbol]
            const active = inst.symbol === activeSymbol
            const isUp = (q?.change_pct_24h ?? 0) >= 0
            return (
              <button
                key={inst.symbol}
                type="button"
                onClick={() => {
                  onSelectSymbol(inst.symbol)
                  onClose()
                }}
                className={cn(
                  "flex w-full items-center justify-between px-4 py-3 text-left transition-colors",
                  active ? "bg-bn-card" : "hover:bg-bn-card/60",
                )}
              >
                <div className="flex items-center gap-3">
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-bn-card2 font-mono text-[11px] font-bold text-bn-yellow">
                    {inst.base_currency.slice(0, 3)}
                  </span>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-bold text-bn-text">{inst.display_name}</span>
                      <span className="rounded bg-bn-card2 px-1.5 py-0.5 text-[9.5px] font-semibold text-bn-sub">
                        {inst.asset_class.replace("_", " ")}
                      </span>
                    </div>
                    <div className="text-[11px] text-bn-sub">
                      Contract: {inst.contract_size.toLocaleString("en-US")} · Pip: {inst.pip_size} · Spread: {q ? `${q.spread_pips.toFixed(1)}p` : "--"}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-4">
                  <div className="tnum text-right">
                    <div className="font-mono text-[12.5px] font-bold text-bn-text">
                      {q ? q.bid.toFixed(inst.price_precision) : "--"}
                    </div>
                    <div className={cn("text-[10.5px] font-semibold", isUp ? "text-bn-green" : "text-bn-red")}>
                      {isUp ? "+" : ""}
                      {(q?.change_pct_24h ?? 0).toFixed(2)}%
                    </div>
                  </div>
                  {active && <Check className="h-4 w-4 text-bn-yellow" />}
                </div>
              </button>
            )
          })}
        </div>

        <div className="flex items-center justify-between border-t border-bn-line bg-[#14161b] px-4 py-2 text-[10.5px] text-bn-sub">
          <span>Klik simbol untuk langsung membuka chart real-time</span>
          <span>Esc untuk menutup</span>
        </div>
      </div>
    </div>
  )
}
