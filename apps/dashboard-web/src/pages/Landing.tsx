import * as React from "react"
import AsteroidBeltPlanet from "@/components/ui/asteroid-belt-planet"
import { PremiumCta } from "@/components/ui/premium-cta"
import { QuantForgeLogo } from "@/components/ui/quantforge-logo"
import { useFxTerminal } from "@/context/FxTerminalContext"
import { navigate } from "@/App"
import { cn } from "@/lib/utils"

const QUICK_PROFILES = [
  { key: "standard_10k", label: "Standard $10,000", sub: "1:100 · FX Major" },
  { key: "pro_50k", label: "Pro ECN $50,000", sub: "1:200 · Multi-Pair" },
  { key: "conservative_10k", label: "Conservative $10,000", sub: "1:30 · Stress Spread" },
]

export default function Landing() {
  const { gatewayConnected, applyDemoProfile } = useFxTerminal()
  const [selectedProfile, setSelectedProfile] = React.useState("standard_10k")
  const [entering, setEntering] = React.useState(false)

  const handleEnter = async () => {
    setEntering(true)
    if (gatewayConnected) {
      await applyDemoProfile({ profile_key: selectedProfile })
    }
    setEntering(false)
    navigate("/terminal")
  }

  return (
    <main className="relative min-h-screen w-full overflow-hidden bg-black text-[#f2f0ea]">
      <AsteroidBeltPlanet
        height="100svh"
        interactive
        shatter
        aria-label="QuantForge 3D asteroid belt planet hero"
      >
        <div className="pointer-events-none flex h-full w-full flex-col justify-between p-6 sm:p-10 lg:p-14">
          {/* Minimal Top Brand Bar */}
          <header className="pointer-events-auto flex items-center justify-between">
            <QuantForgeLogo size="md" />

            <div className="hidden items-center gap-3 font-mono text-[11px] tracking-[0.14em] text-[#f2f0ea]/60 uppercase sm:flex">
              <span>Paper Only</span>
              <span className="h-1 w-1 rounded-full bg-[#f2f0ea]/35" />
              <span>Offline-Capable</span>
              <span className="h-1 w-1 rounded-full bg-[#f2f0ea]/35" />
              <span className={gatewayConnected ? "text-[#0ecb81]" : "text-[#fcd535]"}>
                {gatewayConnected ? "Gateway Ready" : "Local Mode"}
              </span>
            </div>
          </header>

          {/* Main Hero Left Copy + Demo Profile Selector + Decisive CTA */}
          <section className="my-auto max-w-xl">
            <p
              data-shatter
              className="mb-4 font-mono text-[11px] tracking-[0.26em] text-[#f2f0ea]/60 uppercase"
            >
              Forex Paper Terminal · Quantitative Research Lab
            </p>

            <h1
              data-shatter
              className="text-4xl font-semibold tracking-[-0.03em] text-[#f2f0ea] sm:text-6xl lg:text-[64px] lg:leading-[1.03]"
            >
              QuantForge.
              <br />
              <span className="text-[#f2f0ea]/65">Test edges, not luck.</span>
            </h1>

            <p
              data-shatter
              className="mt-5 max-w-md text-sm leading-relaxed text-[#f2f0ea]/70 sm:text-[15px]"
            >
              Terminal trading Forex & riset kuantitatif 100% lokal: 19 indikator kausal,
              Bid/Ask & Lot Size realistis, Drag-and-Drop TP/SL, Context Shock Guard, dan
              eksekusi kertas deterministik tanpa risiko uang nyata.
            </p>

            {/* Quick Virtual Demo Profile Selector (No Login) */}
            <div className="pointer-events-auto mt-7">
              <div className="mb-2 font-mono text-[10px] tracking-[0.2em] text-[#f2f0ea]/50 uppercase">
                Select Virtual Demo Profile (No Login Required)
              </div>
              <div className="flex flex-wrap gap-2">
                {QUICK_PROFILES.map((p) => {
                  const active = selectedProfile === p.key
                  return (
                    <button
                      key={p.key}
                      type="button"
                      onClick={() => setSelectedProfile(p.key)}
                      className={cn(
                        "rounded border px-3 py-1.5 text-left transition-colors backdrop-blur-xs",
                        active
                          ? "border-[#fcd535] bg-[#fcd535]/15 text-[#f2f0ea]"
                          : "border-[#f2f0ea]/20 bg-black/50 text-[#f2f0ea]/70 hover:border-[#f2f0ea]/45",
                      )}
                    >
                      <div className="text-[12px] font-semibold">{p.label}</div>
                      <div className="font-mono text-[10px] text-[#f2f0ea]/55">{p.sub}</div>
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="pointer-events-auto mt-6 flex flex-wrap items-center gap-4">
              <PremiumCta onClick={() => void handleEnter()}>
                {entering ? "Loading Terminal..." : "Enter Forex Terminal"}
              </PremiumCta>
              <span className="font-mono text-[11px] tracking-[0.12em] text-[#f2f0ea]/45 uppercase">
                No login · Drag rocks to play
              </span>
            </div>
          </section>

          {/* Subtle Bottom Bar */}
          <footer className="flex items-center justify-between font-mono text-[11px] tracking-[0.16em] text-[#f2f0ea]/45 uppercase">
            <span>Phase 1 – 10 · 473+ Automated Tests</span>
            <span className="hidden sm:inline">Hold-out PREREG-001 · LOCKED</span>
          </footer>
        </div>
      </AsteroidBeltPlanet>
    </main>
  )
}
