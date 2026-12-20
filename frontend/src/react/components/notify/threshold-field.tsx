import type { ReactNode } from "react";

/** 规则页的单位和说明可换行，单机抽屉则固定输入栏与单位栏的宽度。 */
export function ThresholdField({ label, unit, layout = "rules", children }: {
  label: string;
  unit?: ReactNode;
  layout?: "rules" | "dock";
  children: ReactNode;
}) {
  const isDock = layout === "dock";
  return (
    <>
      <span className={isDock ? "text-xs leading-5 text-muted" : undefined}>{label}</span>
      <div className={isDock
        ? "grid grid-cols-[7rem_1.5rem] items-center justify-self-end gap-x-2"
        : "flex flex-wrap items-center gap-3"}
      >
        {children}
        {unit ? <span className={isDock ? "text-xs leading-5 text-muted" : "text-[12px] text-muted"}>{unit}</span> : null}
      </div>
    </>
  );
}
