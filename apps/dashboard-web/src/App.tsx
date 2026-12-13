import * as React from "react"
import { FxTerminalProvider } from "@/context/FxTerminalContext"
import { AppShell } from "@/components/layout/AppShell"
import Landing from "@/pages/Landing"
import TerminalPage from "@/pages/TerminalPage"
import PositionsPage from "@/pages/PositionsPage"
import ContextCalendarPage from "@/pages/ContextCalendarPage"
import StrategyLabPage from "@/pages/StrategyLabPage"
import JournalAnalyticsPage from "@/pages/JournalAnalyticsPage"
import SettingsPage from "@/pages/SettingsPage"

/** Clean History API router: no login gate — Landing Hero "/" -> Forex Terminal "/terminal". */
export function navigate(to: string) {
  if (window.location.pathname === to) return
  window.history.pushState({}, "", to)
  window.dispatchEvent(new PopStateEvent("popstate"))
  window.scrollTo(0, 0)
}

function usePath() {
  const [path, setPath] = React.useState(window.location.pathname)
  React.useEffect(() => {
    const on = () => setPath(window.location.pathname)
    window.addEventListener("popstate", on)
    return () => window.removeEventListener("popstate", on)
  }, [])
  return path
}

function AppRoutes() {
  const path = usePath()

  if (path === "/" || path === "") {
    return <Landing />
  }

  let page: React.ReactNode = <TerminalPage />
  if (path.startsWith("/positions")) page = <PositionsPage />
  else if (path.startsWith("/context")) page = <ContextCalendarPage />
  else if (path.startsWith("/strategy-lab")) page = <StrategyLabPage />
  else if (path.startsWith("/journal")) page = <JournalAnalyticsPage />
  else if (path.startsWith("/settings")) page = <SettingsPage />

  return <AppShell currentPath={path}>{page}</AppShell>
}

export default function App() {
  return (
    <FxTerminalProvider>
      <AppRoutes />
    </FxTerminalProvider>
  )
}
