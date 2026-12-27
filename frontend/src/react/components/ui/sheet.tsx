import * as Dialog from "@radix-ui/react-dialog";
import { AnimatePresence, motion, useIsPresent, type HTMLMotionProps } from "motion/react";
import type { ComponentProps, ReactElement } from "react";
import { useReducedMotionPreference } from "@/react/lib/card-motion";
import { MOTION_MS } from "@/react/lib/motion";
import { cn } from "@/react/lib/utils";
import { Button } from "./button";

// 退场期间保留最后一帧内容，同时停止接收点击和键盘操作。
export function SheetLayer(props: ComponentProps<"div">) {
  const isPresent = useIsPresent();
  return <div data-slot="sheet" inert={!isPresent} {...props} />;
}

export function SheetOverlay(props: HTMLMotionProps<"button">) {
  const isReduced = useReducedMotionPreference();
  return (
    <Button asChild variant="overlay">
      <motion.button type="button" data-slot="sheet-overlay" {...props}
        initial={isReduced ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        transition={{ duration: isReduced ? 0 : MOTION_MS.base / 1000, ease: "linear" }} />
    </Button>
  );
}

export function SheetPanel({
  variant, className, ...props
}: HTMLMotionProps<"aside"> & { variant?: "default" | "dock" }) {
  const isReduced = useReducedMotionPreference();
  const duration = isReduced ? 0 : MOTION_MS.slow / 1000;
  return (
    <motion.aside
      data-slot="sheet-content"
      initial={isReduced ? false : { opacity: 0, x: "100%" }}
      animate={{ opacity: 1, x: "0%", transition: { duration, ease: [0, 0, 0.15, 1] } }}
      exit={{ opacity: 0, x: "100%", transition: { duration, ease: [0.82, 0, 1, 0.9] } }}
      className={cn(
        "relative z-10 flex flex-col",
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
export function Sheet({ open, onClose, label, closeLabel, returnFocus, children }: {
  open: boolean;
  onClose: () => void;
  label: string;
  closeLabel: string;
  returnFocus?: HTMLElement | null;
  children: ReactElement;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <AnimatePresence>
        {open && (
          <Dialog.Portal forceMount>
            <SheetLayer className="react-popup fixed inset-0 z-40 flex justify-end">
              <Dialog.Overlay forceMount asChild>
                <SheetOverlay aria-label={closeLabel} onClick={onClose} />
              </Dialog.Overlay>
              <Dialog.Content forceMount asChild aria-describedby={undefined}
                onCloseAutoFocus={event => {
                  if (!returnFocus?.isConnected) return;
                  event.preventDefault();
                  returnFocus.focus({ preventScroll: true });
                }}>
                <div className="contents">
                  <Dialog.Title className="sr-only">{label}</Dialog.Title>
                  {children}
                </div>
              </Dialog.Content>
            </SheetLayer>
          </Dialog.Portal>
        )}
      </AnimatePresence>
    </Dialog.Root>
  );
}
