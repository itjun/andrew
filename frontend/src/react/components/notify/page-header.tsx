import type { ReactNode } from "react";
import { cn } from "@/react/lib/utils";

export function NotifyPageHeader({ title, isInset = false }: { title: string; isInset?: boolean }) {
  return (
    <header className={cn(
      "notify-page-header flex shrink-0 flex-wrap items-start justify-between gap-4 border-b border-line pb-4",
      !isInset && "px-6 pt-5 @max-[641px]/notify-content:px-4 @max-[641px]/notify-content:pt-4",
    )}>
      <div className="min-w-0">
        <h1 className="text-xl font-semibold text-ink">{title}</h1>
      </div>
    </header>
  );
}

/** 订阅抽屉以内容区为定位边界，消息和规则页也以这块区域的实际宽度换行。 */
export function NotifyWorkspace({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="@container/notify-content relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <NotifyPageHeader title={title} />
      {children}
    </div>
  );
}
