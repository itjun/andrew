import * as Menu from "@radix-ui/react-dropdown-menu";
import { useEffectEvent, useLayoutEffect, useRef, type ComponentProps, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { Button } from "./button";
import { cn } from "@/react/lib/utils";

// 退场中的菜单仍在 DOM 内。触发器负责再次开关，Tab 则从触发器按页面顺序移焦。
export function menuNavigation(trigger: RefObject<HTMLButtonElement | null>, setOpen: (open: boolean) => void) {
  return {
    onPointerDownOutside(event) {
      if (event.target instanceof Node && trigger.current?.contains(event.target)) event.preventDefault();
    },
    onKeyDownCapture(event) {
      if (event.key !== "Tab") return;
      event.stopPropagation();
      trigger.current?.focus({ preventScroll: true });
      setOpen(false);
    },
  } satisfies ComponentProps<typeof Menu.Content>;
}

export type MenuPosition = { x?: number; y?: number; anchor?: HTMLElement };

/** 只处理当前区域的按键，弹层内的事件仍由弹层处理。 */
export function handleMenuKey(event: KeyboardEvent<HTMLElement>, open: (anchor: HTMLElement) => void, isRowAction = false) {
  const isMenuKey = event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");
  const isRowKey = isRowAction && event.target === event.currentTarget && (event.key === "Enter" || event.key === " ");
  if (event.defaultPrevented || event.repeat || !(isMenuKey || isRowKey)) return;
  if (!(event.target instanceof HTMLElement) || !event.currentTarget.contains(event.target)) return;
  event.preventDefault();
  event.stopPropagation();
  open(event.target);
}

// 已有主操作按钮的行复用按钮焦点。只有右键操作的行本身也要能从键盘进入。
export function rowMenu(
  open: (position: MenuPosition, row: HTMLTableRowElement) => void,
  trigger: "row" | "action" | "context" = "row",
) {
  return {
    tabIndex: trigger === "action" ? undefined : 0,
    "aria-haspopup": "menu",
    onContextMenu(event) {
      event.preventDefault();
      if (trigger !== "action") event.currentTarget.focus({ preventScroll: true });
      open({ x: event.clientX, y: event.clientY }, event.currentTarget);
    },
    onKeyDown(event) {
      handleMenuKey(event, (anchor) => open({ anchor }, event.currentTarget), trigger === "row");
    },
  } satisfies ComponentProps<"tr">;
}

// 主机、进程和消息都有独立的右键目标，按坐标或键盘所在元素锚定同一套菜单。
export function ActionMenu({ isOpen = true, x, y, anchor, onClose, children, label, className, dismissOn }: MenuPosition & {
  isOpen?: boolean;
  onClose: () => void;
  children: ReactNode;
  label?: string;
  className?: string;
  dismissOn?: ("scroll" | "resize")[];
}) {
  const previous = useRef<Element | null>(null);
  const isScrollDismissed = dismissOn?.includes("scroll");
  const isResizeDismissed = dismissOn?.includes("resize");
  const dismiss = useEffectEvent((event: Event) => {
    // Radix 子菜单也可能在独立的 Portal 中，内部滚动不应关闭整张菜单。
    if (event.target instanceof Element && event.target.closest('[role="menu"]')) return;
    onClose();
  });
  useLayoutEffect(() => {
    if (!isOpen) return;
    previous.current = document.activeElement;
    if (isScrollDismissed) window.addEventListener("scroll", dismiss, true);
    if (isResizeDismissed) window.addEventListener("resize", dismiss);
    return () => {
      if (isScrollDismissed) window.removeEventListener("scroll", dismiss, true);
      if (isResizeDismissed) window.removeEventListener("resize", dismiss);
    };
  }, [isOpen, isScrollDismissed, isResizeDismissed]);
  const rect = anchor?.getBoundingClientRect();
  return (
    <Menu.Root open={isOpen} modal={!anchor} onOpenChange={(open) => { if (!open) onClose(); }}>
      <Menu.Trigger aria-hidden tabIndex={-1} className="pointer-events-none fixed size-0 border-0 p-0"
        style={{ left: x ?? rect?.left, top: y ?? rect?.bottom }} />
      <Menu.Portal>
        {/* 坐标菜单沿水平方向展开，Radix 可在垂直方向平移整张长菜单。 */}
        <Menu.Content loop inert={!isOpen} side={anchor ? "bottom" : "right"} align="start" sticky="always" collisionPadding={8} aria-label={label}
          className={cn("react-popup motion-menu-panel z-[61] max-h-[calc(100vh-16px)] min-w-[180px] overflow-y-auto rounded-panel border border-line bg-surface py-1 text-sm text-ink outline-none", className)}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const target = anchor ?? previous.current;
            if (target instanceof HTMLElement && target.isConnected && document.activeElement === document.body) {
              target.focus({ preventScroll: true });
            }
          }}
          onContextMenu={(event) => event.preventDefault()}
          onPointerUpCapture={(event) => {
            // Chromium 可能在右键松开前就弹出菜单，避免 Radix 把这次松手当成选中菜单项。
            if (event.button !== 0 || event.ctrlKey) event.preventDefault();
          }}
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

export function MenuItem({ label, onClick, onFocus, autoFocus, disabled, danger, tip, className }: {
  label: string;
  onClick: () => void;
  onFocus?: () => void;
  autoFocus?: boolean;
  disabled?: boolean;
  danger?: boolean;
  tip?: string;
  className?: string;
}) {
  return (
    <Menu.Item asChild disabled={disabled} onSelect={onClick}>
      <Button data-tip={tip} autoFocus={autoFocus} onFocus={onFocus} variant={danger ? "menu-danger" : "menu"} disabled={disabled}
        className={cn("data-highlighted:bg-item-hover", className)}>{label}</Button>
    </Menu.Item>
  );
}
