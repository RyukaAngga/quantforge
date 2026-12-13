import * as React from "react"
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Briefcase,
  CalendarClock,
  CandlestickChart,
  CheckCircle2,
  FlaskConical,
  HelpCircle,
  Radio,
  RotateCcw,
  Settings,
  ShieldCheck,
  WifiOff,
} from "lucide-react"
import { QuantForgeLogo } from "@/components/ui/quantforge-logo"
import { QuickGuideModal } from "@/components/forex/QuickGuideModal"
import { useFxTerminal } from "@/context/FxTerminalContext"
import { navigate } from "@/App"
import { cn } from "@/lib/utils"

interface AppShellProps {
  currentPath: string
  children: React.ReactNode
}

const NAV_ITEMS = [
  { path: "/terminal", label: "Chart", icon: CandlestickChart },
  { path: "/positions", label: "Positions", icon: Briefcase },
  { path: "/context", label: "Calendar", icon: CalendarClock },
  { path: "/strategy-lab", label: "Strategy Lab", icon: FlaskConical },
  { path: "/journal", label: "Journal", icon: BookOpen },
  { path: "/settings", label: "Settings", icon: Settings },
]

function formatSessionLabel(primary?: string) {
  if (primary === "OVERLAP_LDN_NY") return "LDN–NY OVERLAP"
  if (primary === "NEW_YORK") return "NEW YORK"
  if (primary === "LONDON") return "LONDON"
  if (primary === "TOKYO") return "TOKYO"
  if (primary === "SYDNEY") return "SYDNEY"
  return "OFF-HOURS"
}

export function AppShell({ currentPath, children }: AppShellProps) {
  const {
    session,
    gatewayConnected,
    toast,
    switchFeedMode,
    applyDemoProfile,
  } = useFxTerminal()

  const [guideOpen, setGuideOpen] = React.useState(false)

  const acct = session?.account
  const clock = session?.session_clock
  const openCount = session?.open_positions.length ?? 0
  const isLive = session?.mode === "LIVE_PUBLIC"
  const activeRoute = currentPath.startsWith("/dashboard") ? "/terminal" : currentPath
  const isTerminal = activeRoute === "/terminal" || activeRoute.startsWith("/terminal/")
  const isPositionsPage = activeRoute.startsWith("/positions")

  return (
    <div
      className={cn(
        "flex flex-col bg-bn-bg text-bn-text",
        isTerminal ? "h-[100dvh] overflow-hidden" : "min-h-[100dvh]",
      )}
    >
      {/* Row 1: Unified Compact Pro Dark Header */}
      <header className="sticky top-0 z-30 shrink-0 border-b border-bn-line bg-bn-bg select-none">
        <div className="flex h-11 items-center justify-between px-3 lg:px-4">
          <div className="flex items-center gap-3 lg:gap-5">
            <button
              type="button"
              onClick={() => navigate("/")}
              className="focus-visible:outline-none"
              title="Kembali ke Landing Page QuantForge"
            >
              <QuantForgeLogo size="sm" />
            </button>

            <nav className="hidden items-center gap-0.5 md:flex" aria-label="Workspace">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon
                const active = activeRoute.startsWith(item.path)
                const showPosBadge = item.path === "/positions" && openCount > 0
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => navigate(item.path)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-[12px] font-medium transition-colors",
                      active
                        ? "bg-bn-card text-bn-yellow"
                        : "text-bn-sub hover:bg-bn-card/60 hover:text-bn-text",
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{item.label}</span>
                    {showPosBadge && (
                      <span className="tnum rounded-full bg-[#2962ff] px-1.5 py-0 text-[10px] font-bold text-white">
                        {openCount}
                      </span>
                    )}
                  </button>
                )
              })}
            </nav>
          </div>

          {/* Right Controls: Panduan, Session Badge, Feed Mode Toggle, Paper Faucet */}
          <div className="flex items-center gap-1.5 lg:gap-2">
            {/* In-App Usage Guide Button */}
            <button
              type="button"
              onClick={() => setGuideOpen(true)}
              className="inline-flex h-7 items-center gap-1 rounded border border-bn-line bg-bn-card px-2 text-[11px] font-semibold text-bn-text hover:border-bn-yellow/60 hover:text-bn-yellow"
              title="Panduan Cara Menggunakan QuantForge & Penjelasan Hold-Out"
            >
              <HelpCircle className="h-3.5 w-3.5 text-bn-yellow" />
              <span className="hidden sm:inline">Panduan</span>
            </button>

            {/* Active Forex Market Session */}
            {clock && (
              <div
                className={cn(
                  "hidden items-center gap-1.5 rounded border px-2 py-1 text-[10.5px] font-semibold xl:inline-flex",
                  clock.is_london_ny_overlap
                    ? "border-bn-yellow/40 bg-bn-yellow/10 text-bn-yellow"
                    : "border-bn-line bg-bn-card text-bn-text",
                )}
                title={`Active UTC sessions: ${clock.active_sessions.join(", ") || "None"}`}
              >
                <Activity className="h-3 w-3" />
                <span>{formatSessionLabel(clock.primary_session)}</span>
                <span className="tnum text-bn-sub">
                  {String(clock.utc_hour).padStart(2, "0")}:{String(clock.utc_minute).padStart(2, "0")} UTC
                </span>
              </div>
            )}

            {/* Feed Mode Toggle (LIVE PUBLIC Read-Only vs OFFLINE REPLAY) */}
            <button
              type="button"
              onClick={() => void switchFeedMode(isLive ? "OFFLINE_REPLAY" : "LIVE_PUBLIC")}
              disabled={!gatewayConnected}
              className={cn(
                "inline-flex h-7 items-center gap-1.5 rounded border px-2.5 text-[11px] font-semibold transition-colors",
                !gatewayConnected
                  ? "border-bn-red/40 bg-bn-red/10 text-bn-red"
                  : isLive
                    ? "border-bn-green/40 bg-bn-green/10 text-bn-green hover:bg-bn-green/15"
                    : "border-bn-line bg-bn-card text-bn-text hover:bg-bn-card2",
              )}
              title="Klik untuk beralih antara LIVE PUBLIC (Binance WS + FX) dan OFFLINE SIM REALTIME"
            >
              {gatewayConnected ? (
                <Radio className={cn("h-3 w-3", isLive && "animate-pulse")} />
              ) : (
                <WifiOff className="h-3 w-3" />
              )}
              <span>
                {!gatewayConnected
                  ? "Offline"
                  : isLive
                    ? "LIVE WS"
                    : "SIM LOCAL"}
              </span>
            </button>

            {/* Quick Demo Reset / Paper Faucet */}
            <button
              type="button"
              onClick={() =>
                void applyDemoProfile({
                  profile_key: "standard_10k",
                })
              }
              disabled={!gatewayConnected}
              className="inline-flex h-7 items-center gap-1 rounded bg-bn-yellow px-2.5 text-[11px] font-semibold text-[#181a20] transition-opacity hover:opacity-90 disabled:opacity-45"
              title="Reset akun demo virtual ke $10,000 (1:100)"
            >
              <RotateCcw className="h-3 w-3" />
              <span className="hidden sm:inline">Reset $10k</span>
            </button>

            <span className="hidden items-center gap-1 rounded bg-bn-card px-2 py-1 text-[10.5px] font-medium text-bn-green 2xl:inline-flex">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Paper Only</span>
            </span>
          </div>
        </div>

        {/* Row 2: Ultra-Slim Account Telemetry Strip (hidden on /positions where full MT5 card lives) */}
        {!isPositionsPage && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-bn-line bg-[#14161b] px-3 py-1 text-[10.5px] lg:px-4">
            {acct ? (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 tnum">
                <TelemetryCell
                  label="Balance"
                  value={`$${acct.balance_usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                />
                <TelemetryCell
                  label="Equity"
                  value={`$${acct.equity_usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                  tone={acct.floating_pnl_usd >= 0 ? "green" : "red"}
                />
                <TelemetryCell
                  label="Floating"
                  value={`${acct.floating_pnl_usd >= 0 ? "+" : "-"}$${Math.abs(acct.floating_pnl_usd).toFixed(2)}`}
                  tone={acct.floating_pnl_usd > 0 ? "green" : acct.floating_pnl_usd < 0 ? "red" : "default"}
                />
                <TelemetryCell
                  label="Free Margin"
                  value={`$${acct.free_margin_usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                />
                <TelemetryCell
                  label="Margin Lvl"
                  value={acct.margin_level_pct === null ? "∞" : `${acct.margin_level_pct.toFixed(1)}%`}
                  tone={
                    acct.margin_call_active
                      ? "red"
                      : acct.margin_level_pct !== null && acct.margin_level_pct < 200
                        ? "yellow"
                        : "green"
                  }
                />
              </div>
            ) : (
              <div className="flex items-center gap-2 text-bn-yellow">
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>
                  FX Gateway lokal (<code>127.0.0.1:4010</code>) belum berjalan — jalankan{" "}
                  <code className="rounded bg-bn-card px-1.5 py-0.5 font-mono text-[10px] text-bn-text">
                    npm --prefix apps\fx-gateway run dev
                  </code>
                </span>
              </div>
            )}

            <div className="hidden items-center gap-2.5 text-[10px] text-bn-sub xl:flex">
              <span>1:{acct?.leverage ?? 100}</span>
              <span>·</span>
              <span className="text-bn-yellow">
                Hold-out: {session?.holdout_lock.status ?? "LOCKED"}
              </span>
            </div>
          </div>
        )}
      </header>

      {/* Main Page Content */}
      <div
        className={cn(
          "flex flex-1 flex-col pb-14 md:pb-0",
          isTerminal && "min-h-0 overflow-hidden",
        )}
      >
        {children}
      </div>

      {/* Mobile Bottom Navigation (< md) */}
      <nav
        aria-label="Mobile Navigation"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-6 border-t border-bn-line bg-[#14161b] py-1 md:hidden"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon
          const active = activeRoute.startsWith(item.path)
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => navigate(item.path)}
              className={cn(
                "relative flex flex-col items-center justify-center gap-0.5 py-1 text-[9.5px]",
                active ? "text-bn-yellow" : "text-bn-sub",
              )}
            >
              <Icon className="h-4 w-4" />
              <span className="truncate">{item.label.split(" ")[0]}</span>
              {item.path === "/positions" && openCount > 0 && (
                <span className="tnum absolute top-0.5 right-2 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[#2962ff] px-1 text-[8px] font-bold text-white">
                  {openCount}
                </span>
              )}
            </button>
          )
        })}
      </nav>

      {/* Quick Guide & Hold-Out Explanation Modal */}
      <QuickGuideModal open={guideOpen} onClose={() => setGuideOpen(false)} />

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            "fixed right-4 bottom-16 z-50 flex max-w-md items-center gap-2 rounded border px-3.5 py-2.5 text-[12px] shadow-2xl md:bottom-5",
            toast.kind === "ok"
              ? "border-bn-green/40 bg-bn-card text-bn-text"
              : toast.kind === "warn"
                ? "border-bn-yellow/50 bg-bn-card text-bn-yellow"
                : "border-bn-red/40 bg-bn-card text-bn-text",
          )}
        >
          {toast.kind === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-bn-green" />
          ) : (
            <AlertTriangle
              className={cn(
                "h-4 w-4 shrink-0",
                toast.kind === "warn" ? "text-bn-yellow" : "text-bn-red",
              )}
            />
          )}
          <span className="leading-snug">{toast.message}</span>
        </div>
      )}
    </div>
  )
}

function TelemetryCell({
  label,
  value,
  tone = "default",
}: {
  label: string
  value: string
  tone?: "default" | "green" | "red" | "yellow" | "muted"
}) {
  return (
    <span className="inline-flex items-baseline gap-1">
      <span className="text-bn-sub">{label}:</span>
      <span
        className={cn(
          "font-semibold",
          tone === "green"
            ? "text-bn-green"
            : tone === "red"
              ? "text-bn-red"
              : tone === "yellow"
                ? "text-bn-yellow"
                : tone === "muted"
                  ? "text-bn-text/90"
                  : "text-bn-text",
        )}
      >
        {value}
      </span>
    </span>
  )
}
