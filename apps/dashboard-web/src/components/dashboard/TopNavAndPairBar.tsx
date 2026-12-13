import * as React from "react"
import {
  Bell,
  ChevronDown,
  Download,
  Globe,
  HelpCircle,
  Search,
  Settings,
  ShieldCheck,
  Star,
  Wallet,
  X,
  BookOpen,
  Sparkles,
} from "lucide-react"
import { ANNOUNCEMENTS, formatNum, type MarketPair } from "@/data/mockTerminalData"
import { navigate } from "@/App"
import { QuantForgeLogo } from "@/components/ui/quantforge-logo"
import { cn } from "@/lib/utils"

interface TopNavAndPairBarProps {
  activePair: MarketPair
  isFavorite: boolean
  onToggleFavorite: () => void
  onResetPaperFaucet: () => void
  onFocusSearch: () => void
  activeNav: string
  onSelectNav: (nav: string) => void
}

const NAV_ITEMS = [
  { id: "markets", label: "Markets" },
  { id: "trade", label: "Paper Trade", hasCaret: true },
  { id: "strategy", label: "Strategy Lab", hasCaret: true },
  { id: "context", label: "Context" },
  { id: "ablation", label: "Ablation P9" },
  { id: "more", label: "More", hasCaret: true },
]

export function TopNavAndPairBar({
  activePair,
  isFavorite,
  onToggleFavorite,
  onResetPaperFaucet,
  onFocusSearch,
  activeNav,
  onSelectNav,
}: TopNavAndPairBarProps) {
  const [showAnnouncement, setShowAnnouncement] = React.useState(true)
  const isUp = activePair.changePct >= 0

  return (
    <header className="w-full bg-bn-bg text-bn-text select-none">
      {/* Row 1: Top Navigation Bar (Binance-matched density) */}
      <div className="flex h-12 items-center justify-between border-b border-bn-line px-3 lg:px-4">
        <div className="flex items-center gap-4 lg:gap-5">
          {/* Brand Logo -> navigates back to Landing Hero ("/") */}
          <button
            type="button"
            onClick={() => navigate("/")}
            className="group flex items-center gap-2 text-left focus-visible:outline-none"
            title="Back to QuantForge Landing"
          >
            <QuantForgeLogo size="sm" />
          </button>

          {/* Desktop Navigation Links */}
          <nav className="hidden items-center gap-4 md:flex" aria-label="Primary">
            {NAV_ITEMS.map((item) => {
              const active = activeNav === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectNav(item.id)}
                  className={cn(
                    "inline-flex items-center gap-0.5 text-[13px] font-medium transition-colors",
                    active ? "text-bn-yellow" : "text-bn-text hover:text-bn-yellow",
                  )}
                >
                  <span>{item.label}</span>
                  {item.hasCaret && <ChevronDown className="h-3.5 w-3.5 opacity-60" />}
                </button>
              )
            })}
          </nav>
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-2.5 lg:gap-3">
          <button
            type="button"
            onClick={onFocusSearch}
            className="hidden h-7 w-7 items-center justify-center rounded text-bn-sub hover:bg-bn-card hover:text-bn-text sm:inline-flex"
            title="Search market pair"
          >
            <Search className="h-4 w-4" />
          </button>

          {/* Yellow Primary Action Button (Paper Faucet — strictly paper-only) */}
          <button
            type="button"
            onClick={onResetPaperFaucet}
            className="inline-flex h-7 items-center gap-1.5 rounded bg-bn-yellow px-3 text-[12px] font-semibold text-[#181a20] transition-opacity hover:opacity-90 active:scale-[0.98]"
            title="Top up / reset local paper balance (no real money)"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Paper Faucet</span>
          </button>

          <div className="hidden items-center gap-2 text-bn-sub sm:flex">
            <span className="inline-flex items-center gap-1 rounded bg-bn-card px-2 py-0.5 text-[11px] font-medium text-bn-green">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Paper Only</span>
            </span>
            <button
              type="button"
              className="rounded p-1 hover:bg-bn-card hover:text-bn-text"
              title="Paper Wallet Summary"
            >
              <Wallet className="h-4 w-4" />
            </button>
            <button
              type="button"
              className="relative rounded p-1 hover:bg-bn-card hover:text-bn-text"
              title="Research Alerts"
            >
              <Bell className="h-4 w-4" />
              <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-bn-yellow" />
            </button>
            <button
              type="button"
              className="hidden rounded p-1 hover:bg-bn-card hover:text-bn-text lg:inline-flex"
              title="Locale: EN / ID"
            >
              <Globe className="h-4 w-4" />
            </button>
            <button
              type="button"
              className="hidden rounded p-1 hover:bg-bn-card hover:text-bn-text lg:inline-flex"
              title="Paper Trading Guide"
            >
              <HelpCircle className="h-4 w-4" />
            </button>
            <button
              type="button"
              className="rounded p-1 hover:bg-bn-card hover:text-bn-text"
              title="Terminal Preferences"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Row 2: Subtle Announcement Ticker Strip */}
      {showAnnouncement && (
        <div className="hidden h-7 items-center justify-between border-b border-bn-line bg-[#14161b] px-4 text-[11px] text-bn-sub md:flex">
          <div className="flex min-w-0 flex-1 items-center gap-6 overflow-hidden">
            {ANNOUNCEMENTS.map((msg, i) => (
              <span key={i} className="truncate hover:text-bn-text">
                {msg}
              </span>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setShowAnnouncement(false)}
            className="ml-3 shrink-0 rounded p-0.5 text-bn-sub hover:text-bn-text"
            aria-label="Dismiss announcement"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Row 3: Pair Stats Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-bn-line bg-bn-bg px-3 py-2 lg:px-4">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
          {/* Star + Pair Name */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleFavorite}
              className={cn(
                "rounded p-0.5 transition-colors",
                isFavorite ? "text-bn-yellow" : "text-bn-sub hover:text-bn-text",
              )}
              aria-label="Toggle favorite pair"
            >
              <Star className={cn("h-4 w-4", isFavorite && "fill-bn-yellow")} />
            </button>
            <div className="flex items-baseline gap-2">
              <h1 className="text-[17px] font-bold tracking-tight text-bn-text">
                {activePair.label}
              </h1>
              <span className="hidden text-[11px] text-bn-sub underline decoration-dotted underline-offset-2 sm:inline">
                {activePair.subtitle}
              </span>
            </div>
          </div>

          {/* Live/Mark Price */}
          <div className="flex flex-col leading-tight">
            <span
              className={cn(
                "tnum text-[17px] font-semibold",
                isUp ? "text-bn-green" : "text-bn-red",
              )}
            >
              {formatNum(activePair.price, activePair.priceDecimals)}
            </span>
            <span className="tnum text-[11px] text-bn-sub">
              {activePair.quote === "IDR"
                ? `Rp ${formatNum(activePair.price, 0)}`
                : `$${formatNum(activePair.price, Math.min(activePair.priceDecimals, 4))}`}
            </span>
          </div>

          {/* 24h Stats */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px]">
            <div className="flex flex-col">
              <span className="text-bn-sub">24h Change</span>
              <span className={cn("tnum font-medium", isUp ? "text-bn-green" : "text-bn-red")}>
                {isUp ? "+" : ""}
                {formatNum(activePair.changeAbs, Math.min(activePair.priceDecimals, 4))}{" "}
                {isUp ? "+" : ""}
                {activePair.changePct.toFixed(2)}%
              </span>
            </div>
            <div className="flex flex-col">
              <span className="text-bn-sub">24h High</span>
              <span className="tnum font-medium text-bn-text">
                {formatNum(activePair.high24h, activePair.priceDecimals)}
              </span>
            </div>
            <div className="flex flex-col">
              <span className="text-bn-sub">24h Low</span>
              <span className="tnum font-medium text-bn-text">
                {formatNum(activePair.low24h, activePair.priceDecimals)}
              </span>
            </div>
            <div className="hidden flex-col sm:flex">
              <span className="text-bn-sub">24h Volume({activePair.base})</span>
              <span className="tnum font-medium text-bn-text">
                {formatNum(activePair.volBase24h, 2)}
              </span>
            </div>
            <div className="hidden flex-col xl:flex">
              <span className="text-bn-sub">24h Volume({activePair.quote})</span>
              <span className="tnum font-medium text-bn-text">
                {formatNum(activePair.volQuote24h, 2)}
              </span>
            </div>
          </div>
        </div>

        {/* Right Side: Paper Guide & Preset */}
        <div className="hidden items-center gap-4 text-[11px] text-bn-sub xl:flex">
          <span className="inline-flex items-center gap-1.5 hover:text-bn-text">
            <BookOpen className="h-3.5 w-3.5 text-bn-sub" />
            <span>Preset: {activePair.presetName}</span>
          </span>
          <span className="inline-flex items-center gap-1.5 hover:text-bn-text">
            <Sparkles className="h-3.5 w-3.5 text-bn-yellow" />
            <span>Offline Deterministic</span>
          </span>
        </div>
      </div>
    </header>
  )
}
