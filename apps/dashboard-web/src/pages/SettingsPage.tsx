import * as React from "react"
import { Lock, Radio, RotateCcw, ShieldCheck } from "lucide-react"
import { useFxTerminal } from "@/context/FxTerminalContext"
import { cn } from "@/lib/utils"

export default function SettingsPage() {
  const { session, switchFeedMode, applyDemoProfile } = useFxTerminal()
  const acct = session?.account

  const [balance, setBalance] = React.useState(String(acct?.initial_balance_usd ?? 10000))
  const [leverage, setLeverage] = React.useState(String(acct?.leverage ?? 100))
  const [presetKey, setPresetKey] = React.useState(acct?.friction_preset_key ?? "FOREX_MAJOR")
  const [stopOut, setStopOut] = React.useState(String(acct?.stop_out_pct ?? 50))

  const handleApplyCustom = async (e: React.FormEvent) => {
    e.preventDefault()
    await applyDemoProfile({
      label: `Custom Demo $${Number(balance).toLocaleString("en-US")} (1:${leverage})`,
      initial_balance_usd: Number(balance) || 10000,
      leverage: Number(leverage) || 100,
      friction_preset_key: presetKey,
      margin_call_pct: 100,
      stop_out_pct: Number(stopOut) || 50,
    })
  }

  return (
    <main className="mx-auto flex w-full max-w-[1160px] flex-1 flex-col gap-4 p-4 text-[12px]">
      <div className="border-b border-bn-line pb-3">
        <h1 className="text-[16px] font-bold text-bn-text">
          Simulation & Paper Account Settings
        </h1>
        <p className="text-[11.5px] text-bn-sub">
          Atur modal virtual, leverage simulasi, preset friksi/spread/swap, dan mode data pasar (LIVE PUBLIC vs OFFLINE REPLAY)
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Account Profile & Leverage */}
        <form
          onSubmit={handleApplyCustom}
          className="space-y-3 rounded-md border border-bn-line bg-bn-card/45 p-4"
        >
          <div className="text-[13px] font-bold text-bn-text">Virtual Demo Account & Leverage</div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {(session?.demo_profiles ?? []).map((p) => (
              <button
                key={p.profile_key}
                type="button"
                onClick={() => void applyDemoProfile({ profile_key: p.profile_key })}
                className="rounded border border-bn-line bg-bn-bg p-2.5 text-left hover:border-bn-yellow"
              >
                <div className="text-[11.5px] font-semibold text-bn-text">{p.label}</div>
                <div className="mt-1 text-[10px] text-bn-sub">{p.description}</div>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2">
            <label className="space-y-1">
              <span className="text-[11px] text-bn-sub">Initial Balance (USD)</span>
              <input
                type="number"
                min={500}
                step={500}
                value={balance}
                onChange={(e) => setBalance(e.target.value)}
                className="tnum h-9 w-full rounded bg-bn-card2 px-3 font-mono text-bn-text outline-none focus:ring-1 focus:ring-bn-yellow"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-bn-sub">Simulated Leverage</span>
              <select
                value={leverage}
                onChange={(e) => setLeverage(e.target.value)}
                className="h-9 w-full rounded bg-bn-card2 px-3 text-bn-text outline-none"
              >
                <option value="30">1 : 30 (Conservative / ESMA)</option>
                <option value="50">1 : 50 (US Standard)</option>
                <option value="100">1 : 100 (Standard ECN)</option>
                <option value="200">1 : 200 (Pro ECN)</option>
                <option value="500">1 : 500 (High Volatility Sim)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-bn-sub">Execution Friction Preset</span>
              <select
                value={presetKey}
                onChange={(e) => setPresetKey(e.target.value)}
                className="h-9 w-full rounded bg-bn-card2 px-3 text-bn-text outline-none"
              >
                <option value="FOREX_MAJOR">FOREX_MAJOR (ECN Liquid)</option>
                <option value="XAUUSD_GOLD">XAUUSD_GOLD (Spot Gold)</option>
                <option value="XAUUSD_GOLD_STRESS">XAUUSD_GOLD_STRESS (Macro Shock)</option>
                <option value="CRYPTO_SPOT">CRYPTO_SPOT (12 bps RT)</option>
                <option value="ID_EQUITIES_IDX">ID_EQUITIES_IDX (BEI + PPh)</option>
                <option value="ZERO_FRICTION">ZERO_FRICTION (Control)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-bn-sub">Auto Stop-Out Level (%)</span>
              <input
                type="number"
                min={10}
                max={90}
                value={stopOut}
                onChange={(e) => setStopOut(e.target.value)}
                className="tnum h-9 w-full rounded bg-bn-card2 px-3 font-mono text-bn-text outline-none"
              />
            </label>
          </div>

          <button
            type="submit"
            className="inline-flex h-9 w-full items-center justify-center gap-2 rounded bg-bn-yellow font-bold text-[#181a20] hover:opacity-90"
          >
            <RotateCcw className="h-4 w-4" />
            <span>Terapkan & Reset Akun Demo Paper</span>
          </button>
        </form>

        {/* Data Mode & Research Guardrails */}
        <div className="space-y-4">
          <section className="space-y-3 rounded-md border border-bn-line bg-bn-card/45 p-4">
            <div className="flex items-center gap-2 text-[13px] font-bold text-bn-text">
              <Radio className="h-4 w-4 text-bn-yellow" />
              <span>Market Data Source Mode</span>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => void switchFeedMode("LIVE_PUBLIC")}
                className={cn(
                  "rounded border p-3 text-left transition-colors",
                  session?.mode === "LIVE_PUBLIC"
                    ? "border-bn-green bg-bn-green/10"
                    : "border-bn-line bg-bn-bg hover:border-bn-sub",
                )}
              >
                <div className="font-bold text-bn-green">LIVE PUBLIC (Read-Only)</div>
                <p className="mt-1 text-[10.5px] text-bn-sub">
                  Mengambil quote & candle publik real-time (tanpa API key) dengan fallback otomatis jika koneksi terputus.
                </p>
              </button>

              <button
                type="button"
                onClick={() => void switchFeedMode("OFFLINE_REPLAY")}
                className={cn(
                  "rounded border p-3 text-left transition-colors",
                  session?.mode === "OFFLINE_REPLAY"
                    ? "border-bn-yellow bg-bn-yellow/10"
                    : "border-bn-line bg-bn-bg hover:border-bn-sub",
                )}
              >
                <div className="font-bold text-bn-yellow">OFFLINE REPLAY</div>
                <p className="mt-1 text-[10.5px] text-bn-sub">
                  100% lokal tanpa internet. Aktifkan Bar Replay (+1 Bar / Auto-Play) untuk latihan entry & TP/SL deterministik.
                </p>
              </button>
            </div>
          </section>

          <section className="space-y-2 rounded-md border border-bn-line bg-bn-card/45 p-4">
            <div className="flex items-center gap-2 text-[13px] font-bold text-bn-text">
              <ShieldCheck className="h-4 w-4 text-bn-green" />
              <span>Permanent Scientific & Safety Invariants</span>
            </div>
            <ul className="space-y-1.5 text-[11.5px] text-bn-sub">
              <li className="flex items-center justify-between">
                <span>Execution Mode</span>
                <strong className="text-bn-green">100% Virtual Paper Only</strong>
              </li>
              <li className="flex items-center justify-between">
                <span>External AI / LLM APIs</span>
                <strong className="text-bn-text">0 (Local Deterministic Only)</strong>
              </li>
              <li className="flex items-center justify-between">
                <span>Intra-Bar TP/SL Collision Policy</span>
                <strong className="font-mono text-bn-yellow">SL_FIRST_CONSERVATIVE</strong>
              </li>
              <li className="flex items-center justify-between">
                <span>Hold-out PREREG-001 Status</span>
                <strong className="inline-flex items-center gap-1 text-bn-yellow">
                  <Lock className="h-3 w-3" />
                  <span>{session?.holdout_lock.status ?? "LOCKED"} (unlocks: {session?.holdout_lock.unlock_count ?? 0})</span>
                </strong>
              </li>
            </ul>
          </section>
        </div>
      </div>
    </main>
  )
}
