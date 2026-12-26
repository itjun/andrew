import * as DialogPrimitive from "@radix-ui/react-dialog";
import type { ComponentProps } from "react";
import { cn } from "@/react/lib/utils";

export const Dialog = DialogPrimitive.Root;
export const DialogPortal = DialogPrimitive.Portal;

export const dialogClasses = {
  layer: "pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4",
  overlay: "motion-dialog-overlay pointer-events-auto absolute inset-0 bg-scrim",
  content: "motion-dialog-content pointer-events-auto relative z-10 max-h-[calc(100vh-64px)] w-[min(480px,calc(100vw-32px))] overflow-auto rounded-panel border border-border bg-popover px-8 py-6 text-popover-foreground focus:outline-none",
};

export function DialogOverlay({ className, ...props }: ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(dialogClasses.overlay, className)}
      {...props}
    />
  );
}

export function DialogContent({
  className, children, layerClassName, ...props
}: ComponentProps<typeof DialogPrimitive.Content> & { layerClassName?: string }) {
  return (
    <DialogPortal>
      <div className={cn(dialogClasses.layer, layerClassName)}>
        <DialogOverlay />
        <DialogPrimitive.Content
          data-slot="dialog-content"
          className={cn(dialogClasses.content, className)}
          {...props}
        >
          {children}
        </DialogPrimitive.Content>
      </div>
    </DialogPortal>
  );
}

export function DialogHeader({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="dialog-header" className={cn("min-w-0 flex-1", className)} {...props} />;
}

// 图表和更新窗口允许标题、说明独立指定整套排版。
export function DialogTitle({ className = "text-base font-semibold text-foreground", ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title data-slot="dialog-title" className={className} {...props} />;
}

export function DialogDescription({
  className = "mt-2 text-sm text-muted-foreground", ...props
}: ComponentProps<typeof DialogPrimitive.Description>) {
  return <DialogPrimitive.Description data-slot="dialog-description" className={className} {...props} />;
}

export function DialogFooter({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn("mt-6 flex flex-nowrap items-center justify-end gap-2 [&_button]:shrink-0", className)}
      {...props}
    />
  );
}
