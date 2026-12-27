import { cva } from "class-variance-authority";
import { Check, ChevronDown } from "lucide-react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { useCallback, useRef, useState, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { Button } from "./button";
import { menuNavigation } from "./action-menu";
import { cn } from "@/react/lib/utils";

type SelectOption<T extends string | number = string> = {
  value: T;
  label: ReactNode;
  disabled?: boolean;
};

const triggerVariants = cva("inline-flex items-center justify-between gap-2 pl-3 pr-2 disabled:text-disabled", {
  variants: {
    size: { default: "h-8", sm: "h-7 text-xs", lg: "h-9" },
    open: { true: "motion-field-active" },
  },
  defaultVariants: { size: "default" },
});

type TriggerProps = Omit<ComponentProps<typeof Button>, "size" | "variant"> & {
  size?: "default" | "sm" | "lg";
  open: boolean;
};

function SelectTrigger({ open, size, className, ...props }: TriggerProps) {
  return (
    <Button
      variant="field"
      data-slot="select-trigger"
      data-state={open ? "open" : "closed"}
      className={cn(triggerVariants({ size, open }), className)}
      {...props}
    />
  );
}

function SelectValue({ children, placeholder }: { children: ReactNode; placeholder?: string }) {
  return (
    <span data-slot="select-value" className={cn("min-w-0 flex-1 truncate", placeholder !== undefined && "text-muted-foreground")}>
      {placeholder ?? children}
    </span>
  );
}

const itemClass = "flex h-8 cursor-pointer items-center gap-2 rounded-control px-2 text-sm text-foreground outline-none motion-colors data-highlighted:bg-item-hover aria-selected:bg-item-hover data-[state=checked]:bg-item-selected data-[state=checked]:text-item-selected-text aria-disabled:cursor-not-allowed aria-disabled:text-disabled";

export function Select<T extends string | number = string>({
  value,
  onChange,
  onReselect,
  options,
  placeholder = "请选择",
  disabled = false,
  size = "default",
  className,
  trigger,
  "aria-label": ariaLabel,
}: {
  value: T;
  onChange: (value: T) => void;
  onReselect?: (value: T) => void;
  options: SelectOption<T>[];
  placeholder?: string;
  disabled?: boolean;
  /** default 32px / sm 28px / lg 36px（表单里跟输入框对齐用） */
  size?: "default" | "sm" | "lg";
  className?: string;
  /** 普通选择器可以直接使用页面现有的按钮作为触发器。 */
  trigger?: ReactElement;
  "aria-label"?: string;
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const focusSelection = useCallback((list: HTMLDivElement | null) => {
    if (!open || !list) return;
    const item = list.querySelector<HTMLElement>('[aria-selected="true"]:not([data-disabled])')
      ?? list.querySelector<HTMLElement>('[role="option"]:not([data-disabled])');
    (item ?? list).focus({ preventScroll: true });
    item?.scrollIntoView({ block: "nearest" });
  }, [open]);
  const selected = options.find((item) => item.value === value);
  // 区分空串、数字和同名字符串。
  const keyOf = (id: T) => typeof id + ":" + id;
  const check = <Check aria-hidden className="size-4 shrink-0" strokeWidth={1.5} />;
  const current = <SelectValue placeholder={selected ? undefined : placeholder}>{selected?.label}</SelectValue>;
  const chevron = (
    <ChevronDown
      aria-hidden
      className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-(--duration-base) ease-standard motion-reduce:transition-none", open && "rotate-180")}
      strokeWidth={1.5}
    />
  );

  // 非模态菜单允许一次点击切到旁边的控件。方向键、高亮和字符定位由 Radix 管理。
  return (
    <Menu.Root modal={false} open={open} onOpenChange={setOpen}>
      <Menu.Trigger ref={buttonRef} asChild role="combobox" aria-haspopup="listbox" aria-label={ariaLabel}
        disabled={disabled} onKeyDown={event => {
          if (event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
        }}>
        {trigger ?? <SelectTrigger open={open} size={size} className={className}>{current}{chevron}</SelectTrigger>}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content role="listbox" align="start" sideOffset={4} collisionPadding={8} inert={!open}
          ref={focusSelection} {...menuNavigation(buttonRef, setOpen)}
          onCloseAutoFocus={event => {
            // 退场期间用户可能已经按 Tab 或点进别的控件。
            if (document.activeElement && document.activeElement !== document.body) event.preventDefault();
          }}
          className="react-popup motion-popup z-50 max-h-[min(17.5rem,var(--radix-dropdown-menu-content-available-height))] min-w-(--radix-dropdown-menu-trigger-width) overflow-y-auto rounded-panel border border-border bg-popover p-1 text-popover-foreground">
          {options.map(item => (
            <Menu.Item key={keyOf(item.value)} role="option" aria-selected={item.value === value}
              disabled={item.disabled} data-slot="select-item" data-state={item.value === value ? "checked" : "unchecked"}
              className={itemClass} onSelect={() => {
                buttonRef.current?.focus({ preventScroll: true });
                if (item.value === value) onReselect?.(item.value);
                else onChange(item.value);
              }}>
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {item.value === value && check}
            </Menu.Item>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
