import * as React from "react"
import { Info } from "lucide-react"
import { formatNum, type MarketPair } from "@/data/mockTerminalData"
import { cn } from "@/lib/utils"

export type MarginTab = "Spot" | "Cross 5x" | "Isolated"
export type OrderTypeTab = "Limit" | "Market" | "Stop-limit"

interface SpotOrderPanelProps {
  pair: MarketPair
  quoteBalance: number
  baseBalance: number
  selectedPrice: number | null
  onSubmitPaperOrder: (order: {
    side: "buy" | "sell"
    orderType: OrderTypeTab
    marginMode: MarginTab
    price: number
    amount: number
    tpSl: boolean
  }) => void
  onResetFaucet: () => void
}

const PERCENT_STEPS = [0, 25, 50, 75, 100]

export function SpotOrderPanel({
  pair,
  quoteBalance,
  baseBalance,
  selectedPrice,
  onSubmitPaperOrder,
  onResetFaucet,
}: SpotOrderPanelProps) {
  const [marginMode, setMarginMode] = React.useState<MarginTab>("Spot")
  const [orderType, setOrderType] = React.useState<OrderTypeTab>("Limit")

  const [buyPrice, setBuyPrice] = React.useState(pair.price.toFixed(pair.priceDecimals))
  const [buyAmount, setBuyAmount] = React.useState("")
  const [buyPct, setBuyPct] = React.useState(0)
  const [buyTpSl, setBuyTpSl] = React.useState(false)

  const [sellPrice, setSellPrice] = React.useState(pair.price.toFixed(pair.priceDecimals))
  const [sellAmount, setSellAmount] = React.useState("")
  const [sellPct, setSellPct] = React.useState(0)
  const [sellTpSl, setSellTpSl] = React.useState(false)

  // Sync default prices when pair changes
  React.useEffect(() => {
    const p = pair.price.toFixed(pair.priceDecimals)
    setBuyPrice(p)
    setSellPrice(p)
    setBuyAmount("")
    setSellAmount("")
    setBuyPct(0)
    setSellPct(0)
  }, [pair.id, pair.price, pair.priceDecimals])

  // Sync when user clicks an Order Book price
  React.useEffect(() => {
    if (selectedPrice !== null) {
      const formatted = selectedPrice.toFixed(pair.priceDecimals)
      setBuyPrice(formatted)
      setSellPrice(formatted)
    }
  }, [selectedPrice, pair.priceDecimals])

  const parsedBuyPrice = orderType === "Market" ? pair.price : Math.max(0, Number(buyPrice) || 0)
  const parsedSellPrice = orderType === "Market" ? pair.price : Math.max(0, Number(sellPrice) || 0)
  const parsedBuyAmt = Math.max(0, Number(buyAmount) || 0)
  const parsedSellAmt = Math.max(0, Number(sellAmount) || 0)

  const handleBuyPercent = (pct: number) => {
    setBuyPct(pct)
    if (parsedBuyPrice <= 0) return
    const maxBase = (quoteBalance * (pct / 100)) / parsedBuyPrice
    setBuyAmount(maxBase > 0 ? maxBase.toFixed(Math.max(2, pair.amountDecimals)) : "")
  }

  const handleSellPercent = (pct: number) => {
    setSellPct(pct)
    const amt = baseBalance * (pct / 100)
    setSellAmount(amt > 0 ? amt.toFixed(Math.max(2, pair.amountDecimals)) : "")
  }

  const submitBuy = (e: React.FormEvent) => {
    e.preventDefault()
    if (parsedBuyAmt <= 0 || parsedBuyPrice <= 0) return
    onSubmitPaperOrder({
      side: "buy",
      orderType,
      marginMode,
      price: parsedBuyPrice,
      amount: parsedBuyAmt,
      tpSl: buyTpSl,
    })
    setBuyAmount("")
    setBuyPct(0)
  }

  const submitSell = (e: React.FormEvent) => {
    e.preventDefault()
    if (parsedSellAmt <= 0 || parsedSellPrice <= 0) return
    onSubmitPaperOrder({
      side: "sell",
      orderType,
      marginMode,
      price: parsedSellPrice,
      amount: parsedSellAmt,
      tpSl: sellTpSl,
    })
    setSellAmount("")
    setSellPct(0)
  }

  return (
    <section
      aria-label="Paper Order Entry"
      className="flex flex-1 flex-col bg-bn-bg text-[11px]"
    >
      {/* Top Mode Strip: Spot | Cross 5x | Isolated + Fee Level */}
      <div className="flex h-9 items-center justify-between border-b border-bn-line px-3 select-none">
        <div className="flex items-center gap-5">
          {(["Spot", "Cross 5x", "Isolated"] as MarginTab[]).map((tab) => {
            const active = marginMode === tab
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setMarginMode(tab)}
                className={cn(
                  "relative h-9 text-[12px] font-semibold transition-colors",
                  active ? "text-bn-text" : "text-bn-sub hover:text-bn-text",
                )}
              >
                {tab}
                {active && (
                  <span className="absolute inset-x-0 top-0 h-[2px] bg-bn-yellow" />
                )}
              </button>
            )
          })}
        </div>

        <span className="text-[11px] text-bn-sub underline decoration-dotted underline-offset-2">
          Fee Level ({pair.feeBps} bps · Paper)
        </span>
      </div>

      {/* Order Type Strip: Limit | Market | Stop-limit + Quick Links */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 pb-2 select-none">
        <div className="flex items-center gap-4">
          {(["Limit", "Market", "Stop-limit"] as OrderTypeTab[]).map((t) => {
            const active = orderType === t
            return (
              <button
                key={t}
                type="button"
                onClick={() => setOrderType(t)}
                className={cn(
                  "text-[12px] font-semibold transition-colors",
                  active ? "text-bn-yellow" : "text-bn-sub hover:text-bn-text",
                )}
              >
                {t}
              </button>
            )
          })}
          <span title="Simulated deterministic paper order — no real funds">
            <Info className="h-3.5 w-3.5 text-bn-sub" />
          </span>
        </div>

        <div className="flex items-center gap-3 text-[11px] text-bn-sub">
          <button
            type="button"
            onClick={onResetFaucet}
            className="hover:text-bn-yellow"
          >
            Paper Faucet
          </button>
          <span className="text-bn-line">|</span>
          <span className="text-bn-sub">Preset: {pair.presetName}</span>
        </div>
      </div>

      {/* Dual Side-by-Side Buy & Sell Forms */}
      <div className="grid grid-cols-1 gap-4 px-4 pb-4 pt-1 sm:grid-cols-2">
        {/* BUY COLUMN */}
        <form onSubmit={submitBuy} className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-bn-sub">Avbl</span>
            <span className="tnum font-medium text-bn-text">
              {formatNum(quoteBalance, pair.quote === "IDR" ? 0 : 4)} {pair.quote}
            </span>
          </div>

          <OrderInput
            label="Price"
            unit={pair.quote}
            value={orderType === "Market" ? "Market Price" : buyPrice}
            disabled={orderType === "Market"}
            onChange={setBuyPrice}
          />

          <OrderInput
            label="Amount"
            unit={pair.base}
            value={buyAmount}
            placeholder="0.00"
            onChange={(v) => {
              setBuyAmount(v)
              setBuyPct(0)
            }}
          />

          <PercentSlider value={buyPct} onChange={handleBuyPercent} tone="green" />

          <div className="flex items-center justify-between text-[11px] text-bn-sub">
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={buyTpSl}
                onChange={(e) => setBuyTpSl(e.target.checked)}
                className="accent-bn-yellow"
              />
              <span>TP/SL (Paper)</span>
            </label>
            <span className="tnum">
              Total:{" "}
              <strong className="text-bn-text">
                {formatNum(parsedBuyAmt * parsedBuyPrice, pair.quote === "IDR" ? 0 : 2)} {pair.quote}
              </strong>
            </span>
          </div>

          <button
            type="submit"
            disabled={parsedBuyAmt <= 0}
            className="mt-1 h-9 w-full rounded bg-bn-green text-[13px] font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
          >
            Buy {pair.base} (Paper)
          </button>
        </form>

        {/* SELL COLUMN */}
        <form onSubmit={submitSell} className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-bn-sub">Avbl</span>
            <span className="tnum font-medium text-bn-text">
              {formatNum(baseBalance, Math.max(2, pair.amountDecimals))} {pair.base}
            </span>
          </div>

          <OrderInput
            label="Price"
            unit={pair.quote}
            value={orderType === "Market" ? "Market Price" : sellPrice}
            disabled={orderType === "Market"}
            onChange={setSellPrice}
          />

          <OrderInput
            label="Amount"
            unit={pair.base}
            value={sellAmount}
            placeholder="0.00"
            onChange={(v) => {
              setSellAmount(v)
              setSellPct(0)
            }}
          />

          <PercentSlider value={sellPct} onChange={handleSellPercent} tone="red" />

          <div className="flex items-center justify-between text-[11px] text-bn-sub">
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={sellTpSl}
                onChange={(e) => setSellTpSl(e.target.checked)}
                className="accent-bn-yellow"
              />
              <span>TP/SL (Paper)</span>
            </label>
            <span className="tnum">
              Total:{" "}
              <strong className="text-bn-text">
                {formatNum(parsedSellAmt * parsedSellPrice, pair.quote === "IDR" ? 0 : 2)} {pair.quote}
              </strong>
            </span>
          </div>

          <button
            type="submit"
            disabled={parsedSellAmt <= 0}
            className="mt-1 h-9 w-full rounded bg-bn-red text-[13px] font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
          >
            Sell {pair.base} (Paper)
          </button>
        </form>
      </div>
    </section>
  )
}

function OrderInput({
  label,
  unit,
  value,
  placeholder,
  disabled,
  onChange,
}: {
  label: string
  unit: string
  value: string
  placeholder?: string
  disabled?: boolean
  onChange: (val: string) => void
}) {
  return (
    <label className="flex h-9 items-center justify-between rounded bg-bn-card2/75 px-3 transition-colors focus-within:ring-1 focus-within:ring-bn-yellow/80">
      <span className="shrink-0 text-[12px] text-bn-sub">{label}</span>
      <input
        type="text"
        inputMode="decimal"
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="tnum mx-2 w-full bg-transparent text-right text-[12.5px] font-medium text-bn-text placeholder:text-bn-sub/60 focus:outline-none disabled:text-bn-sub"
      />
      <span className="shrink-0 text-[12px] font-medium text-bn-text">{unit}</span>
    </label>
  )
}

function PercentSlider({
  value,
  onChange,
  tone,
}: {
  value: number
  onChange: (pct: number) => void
  tone: "green" | "red"
}) {
  return (
    <div className="flex items-center justify-between gap-1.5 py-0.5">
      {PERCENT_STEPS.map((pct) => {
        const active = value >= pct && pct > 0
        return (
          <button
            key={pct}
            type="button"
            onClick={() => onChange(pct)}
            className={cn(
              "tnum flex-1 rounded py-1 text-[10px] font-medium transition-colors",
              active
                ? tone === "green"
                  ? "bg-bn-green/25 text-bn-green"
                  : "bg-bn-red/25 text-bn-red"
                : "bg-bn-card text-bn-sub hover:bg-bn-card2 hover:text-bn-text",
            )}
          >
            {pct}%
          </button>
        )
      })}
    </div>
  )
}
