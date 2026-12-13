import { Wifi } from "lucide-react"
import { TICKER_STRIP } from "@/data/mockTerminalData"
import { cn } from "@/lib/utils"

export function BottomStatusBar() {
  const doubled = [...TICKER_STRIP, ...TICKER_STRIP]

  return (
    <footer className="flex h-7 w-full items-center justify-between border-t border-bn-line bg-[#14161b] px-3 text-[10.5px] text-bn-sub select-none">
      {/* Left: Connection Status */}
      <div className="flex shrink-0 items-center gap-1.5 pr-3 text-bn-green">
        <Wifi className="h-3 w-3" />
        <span className="font-medium">Stable connection</span>
        <span className="hidden text-bn-sub sm:inline">(Local Paper)</span>
      </div>

      {/* Center: Scrolling Ticker Strip */}
      <div className="relative mx-2 hidden flex-1 overflow-hidden md:block">
        <div className="bn-marquee flex w-max items-center gap-6 whitespace-nowrap">
          {doubled.map((item, idx) => {
            const isUp = item.changePct >= 0
            return (
              <span key={`${item.symbol}-${idx}`} className="tnum inline-flex items-center gap-1.5">
                <span className="font-medium text-bn-text">{item.symbol}</span>
                <span className={cn(isUp ? "text-bn-green" : "text-bn-red")}>
                  {isUp ? "+" : ""}
                  {item.changePct.toFixed(2)}%
                </span>
                <span className="text-bn-sub">{item.price}</span>
              </span>
            )
          })}
        </div>
      </div>

      {/* Right: QuantForge Research Guardrails */}
      <div className="flex shrink-0 items-center gap-3 pl-3">
        <span className="hidden hover:text-bn-text lg:inline">466/466 Tests</span>
        <span className="hidden text-bn-yellow sm:inline">Hold-out LOCKED</span>
        <span className="text-bn-text">Paper Only</span>
      </div>
    </footer>
  )
}
