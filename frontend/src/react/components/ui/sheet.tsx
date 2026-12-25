import * as Dialog from "@radix-ui/react-dialog";
import type { ComponentProps, ReactElement } from "react";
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

// 全窗口抽屉由 Dialog 管理焦点和 Escape，分区内的停靠面板仍留在原容器。
export function Sheet({ open, onClose, label, closeLabel, children }: {
  open: boolean;
  onClose: () => void;
  label: string;
  closeLabel: string;
  children: ReactElement;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <Dialog.Portal forceMount>
        <SheetLayer className="react-popup fixed inset-0 z-40 flex justify-end">
          <Dialog.Overlay forceMount asChild>
            <SheetOverlay data-open={open} aria-label={closeLabel} onClick={onClose} />
          </Dialog.Overlay>
          <Dialog.Content forceMount asChild aria-describedby={undefined}>
            <div className="contents">
              <Dialog.Title className="sr-only">{label}</Dialog.Title>
              {children}
            </div>
          </Dialog.Content>
        </SheetLayer>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
