import * as Menu from "@radix-ui/react-dropdown-menu";
import { useRef, type ReactNode } from "react";
import { Button } from "./button";
import { cn } from "@/react/lib/utils";

// 主机、进程和消息都有独立的右键目标，按坐标或键盘所在元素锚定同一套菜单。
export function ActionMenu({ x, y, anchor, onClose, children, label, className }: {
  x?: number;
  y?: number;
  anchor?: HTMLElement;
  onClose: () => void;
  children: ReactNode;
  label?: string;
  className?: string;
}) {
  const previous = useRef(document.activeElement);
  const rect = anchor?.getBoundingClientRect();
  return (
    <Menu.Root open modal={false} onOpenChange={(open) => { if (!open) onClose(); }}>
      <Menu.Trigger aria-hidden tabIndex={-1} className="pointer-events-none fixed size-0 border-0 p-0"
        style={{ left: x ?? rect?.left, top: y ?? rect?.bottom }} />
      <Menu.Portal>
        <Menu.Content loop align="start" collisionPadding={8} aria-label={label}
          className={cn("react-popup motion-menu-panel z-[61] max-h-[calc(100vh-16px)] min-w-[180px] overflow-y-auto rounded-panel border border-line bg-surface py-1 text-sm text-ink outline-none", className)}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const target = anchor ?? previous.current;
            if (target instanceof HTMLElement && target.isConnected && document.activeElement === document.body) {
              target.focus({ preventScroll: true });
            }
          }}
          onContextMenu={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            if (event.key === "Tab") onClose();
            event.stopPropagation();
          }}>
          {children}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function MenuItem({ label, onClick, disabled, danger, className }: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  className?: string;
}) {
  return (
    <Menu.Item asChild disabled={disabled} onSelect={onClick}>
      <Button variant={danger ? "menu-danger" : "menu"} disabled={disabled}
        className={cn("data-highlighted:bg-item-hover", className)}>{label}</Button>
    </Menu.Item>
  );
}
