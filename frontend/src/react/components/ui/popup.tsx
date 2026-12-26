import * as Popover from "@radix-ui/react-popover";
import type { ComponentProps, ReactNode, RefObject } from "react";
import { cn } from "@/react/lib/utils";

export function Popup({
  open, anchorRef, onClose, className, prefer = "bottom", gap = 4, children,
  onOpenAutoFocus = (event) => event.preventDefault(), ...contentProps
}: Pick<ComponentProps<typeof Popover.Content>, "id" | "aria-label" | "onOpenAutoFocus" | "onKeyDown"> & {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  className?: string;
  prefer?: "bottom" | "top" | "left" | "right";
  gap?: number;
  children: ReactNode;
}) {
  return (
    <Popover.Root open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <Popover.Anchor virtualRef={anchorRef} />
      <Popover.Portal>
        <Popover.Content
          {...contentProps}
          inert={!open}
          data-slot="popover-content"
          side={prefer}
          align={prefer === "left" || prefer === "right" ? "center" : "start"}
          sideOffset={gap}
          collisionPadding={8}
          className={cn("react-popup motion-popup pointer-events-auto z-50 box-border rounded-panel border border-border bg-popover text-sm text-popover-foreground outline-none", className)}
          onOpenAutoFocus={onOpenAutoFocus}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onEscapeKeyDown={() => anchorRef.current?.focus()}
          onInteractOutside={(event) => {
            if (anchorRef.current?.contains(event.target as Node)) event.preventDefault();
          }}
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
