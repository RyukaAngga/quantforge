import { cn } from "@/lib/utils"

interface QuantForgeLogoProps {
  className?: string
  showWordmark?: boolean
  size?: "sm" | "md"
}

/**
 * Original geometric QuantForge emblem:
 * Precision octagonal aperture with an angular 'Q' vector slash and forged pulse bar.
 * Distinct, copyright-safe brand identity (no resemblance to third-party exchange marks).
 */
export function QuantForgeLogo({
  className,
  showWordmark = true,
  size = "md",
}: QuantForgeLogoProps) {
  const iconCls = size === "sm" ? "h-5 w-5" : "h-6 w-6"
  return (
    <span className={cn("inline-flex items-center gap-2 select-none", className)}>
      <svg
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={iconCls}
        aria-hidden="true"
      >
        {/* Outer precision octagon frame */}
        <path
          d="M9.5 2.5H18.5L25.5 9.5V18.5L18.5 25.5H9.5L2.5 18.5V9.5L9.5 2.5Z"
          stroke="#FCD535"
          strokeWidth="2.1"
          strokeLinejoin="miter"
        />
        {/* Inner structural quant pulse bars */}
        <path
          d="M8.5 16.5V13M12.5 16.5V9.5M16.5 14V11.2"
          stroke="#EAECEF"
          strokeWidth="2.1"
          strokeLinecap="square"
        />
        {/* Signature Q forge diagonal vector */}
        <path
          d="M15.8 15.8L22.2 22.2"
          stroke="#FCD535"
          strokeWidth="2.4"
          strokeLinecap="square"
        />
        {/* Forge apex dot */}
        <rect x="18.3" y="8.2" width="2.5" height="2.5" fill="#0ECB81" />
      </svg>

      {showWordmark && (
        <span className="flex items-baseline gap-1.5">
          <span
            className={cn(
              "font-bold tracking-[0.07em] text-bn-text",
              size === "sm" ? "text-[13.5px]" : "text-[15px]",
            )}
          >
            QUANT<span className="text-bn-yellow">FORGE</span>
          </span>
          <span className="hidden rounded bg-bn-card2 px-1.5 py-[1px] font-mono text-[9.5px] font-semibold tracking-wider text-bn-yellow sm:inline">
            FX LAB
          </span>
        </span>
      )}
    </span>
  )
}
