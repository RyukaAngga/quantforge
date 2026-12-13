import { ArrowRight } from "lucide-react"
import { cn } from "@/lib/utils"

type Props = {
  children: React.ReactNode
  onClick?: () => void
  href?: string
  className?: string
}

/**
 * The one decisive call-to-action of the landing page: a solid light pill with a
 * hairline ring, a slow sheen sweep, and an arrow capsule that slides on hover.
 */
export function PremiumCta({ children, onClick, href, className }: Props) {
  const body = (
    <>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden rounded-full"
      >
        <span className="cta-sheen absolute inset-y-0 -left-1/3 w-1/3 bg-gradient-to-r from-transparent via-white/70 to-transparent" />
      </span>
      <span className="relative z-10 text-[13px] font-semibold uppercase tracking-[0.18em] text-black">{children}</span>
      <span className="relative z-10 grid size-9 place-items-center rounded-full bg-black text-[#f2f0ea] transition-transform duration-300 group-hover:translate-x-1">
        <ArrowRight className="size-4" strokeWidth={2.4} />
      </span>
    </>
  )
  const cls = cn(
    "group pointer-events-auto relative inline-flex items-center gap-4 rounded-full bg-[#f2f0ea] py-2 pl-7 pr-2",
    "shadow-[0_0_0_1px_rgba(255,255,255,0.55),0_18px_50px_-12px_rgba(242,240,234,0.55),0_2px_0_0_rgba(255,255,255,0.9)_inset]",
    "transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_0_0_1px_rgba(255,255,255,0.9),0_24px_64px_-12px_rgba(242,240,234,0.75),0_2px_0_0_#fff_inset]",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black",
    "active:translate-y-0 active:scale-[0.99]",
    className,
  )
  return href ? (
    <a href={href} onClick={onClick} className={cls}>
      {body}
    </a>
  ) : (
    <button type="button" onClick={onClick} className={cls}>
      {body}
    </button>
  )
}
