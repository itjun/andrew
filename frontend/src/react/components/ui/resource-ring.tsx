import type { ReactNode } from "react";
import { usageTone, type UsageTone } from "@/react/lib/usage-tone";
import { cn } from "@/react/lib/utils";

/** 概览连续圆环：与 Meter 共用占比阈值；未知或过期读数不显示有效弧。 */
export function ResourceRing({ value, label, valueText, children, tone, className, max = 100 }: {
  className?: string;
  value?: number;
  max?: number;
  label: string;
  valueText: string;
  children: ReactNode;
  tone?: UsageTone;
}) {
  const isKnown = typeof value === "number" && Number.isFinite(value) && value >= 0;
  const reading = isKnown ? Math.min(max, value) : 0;
  const percent = reading / max * 100;
  const color = `var(--meter-${tone || usageTone(percent)})`;
  return (
    <div data-slot="resource-ring" className={cn("resource-ring relative size-[144px] shrink-0", className)} role={isKnown ? "meter" : undefined}
      aria-label={label} aria-valuemin={isKnown ? 0 : undefined}
      aria-valuemax={isKnown ? max : undefined} aria-valuenow={isKnown ? reading : undefined}
      aria-valuetext={isKnown ? valueText : undefined}>
      <svg className="block size-full" viewBox="0 0 128 128" aria-hidden="true">
        <circle cx="64" cy="64" r="52" fill="none" strokeWidth="7" strokeOpacity="0.65" className="[html.malt_&]:[stroke-opacity:1]" style={{ stroke: "var(--meter-off)" }} />
        {isKnown && percent > 0 ? (
          <circle cx="64" cy="64" r="52" fill="none" strokeWidth="7" strokeLinecap="round"
            pathLength="100" strokeDasharray={`${percent} 100`} transform="rotate(-90 64 64)"
            style={{ stroke: color }} />
        ) : null}
      </svg>
      <div
        data-slot="resource-ring-center"
        className={cn(
          "resource-ring-center absolute inset-0 flex flex-col items-center justify-center gap-1",
          "[&_strong]:text-[32px] [&_strong]:leading-10 [&_strong]:font-semibold [&_strong]:tabular-nums",
          "[&_.resource-ring-unit]:ml-0.5 [&_.resource-ring-unit]:text-[12px] [&_.resource-ring-unit]:font-normal",
          "[&>span]:text-[14px] [&>span]:text-muted-foreground",
        )}
      >
        {children}
      </div>
    </div>
  );
}
