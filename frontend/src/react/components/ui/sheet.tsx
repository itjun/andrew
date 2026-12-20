import type { ComponentProps } from "react";
import { cn } from "@/react/lib/utils";
import { Button } from "./button";

// 文件预览挂到 body，阈值面板只覆盖通知分区。保留调用者的挂载点与 usePresence 退出时序。
export function SheetLayer(props: ComponentProps<"div">) {
  return <div data-slot="sheet" {...props} />;
}

export function SheetOverlay(props: ComponentProps<"button">) {
  return <Button variant="overlay" data-slot="sheet-overlay" {...props} />;
}

export function SheetPanel({
  variant, className, ...props
}: ComponentProps<"aside"> & { variant?: "default" | "dock" }) {
  return (
    <aside
      data-slot="sheet-content"
      className={cn(
        "motion-drawer-panel relative z-10 flex flex-col",
        variant === "dock" && "edit-dock h-full min-h-0 w-[380px] shrink-0 overflow-hidden border-l border-line bg-surface",
        className,
      )}
      {...props}
    />
  );
}

export function SheetHeader({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="sheet-header" className={cn("flex h-10 shrink-0 items-center gap-2 px-4", className)} {...props} />;
}

export function SheetTitle({ className, ...props }: ComponentProps<"h2">) {
  return <h2 data-slot="sheet-title" className={cn("min-w-0 flex-1 truncate text-sm font-semibold text-ink", className)} {...props} />;
}
