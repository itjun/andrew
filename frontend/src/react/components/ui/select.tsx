import { cva } from "class-variance-authority";
import { Check, ChevronDown } from "lucide-react";
import * as Primitive from "@radix-ui/react-select";
import { Command } from "cmdk";
import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Button } from "./button";
import { Input } from "./input";
import { Popup } from "@/react/components/ui/popup";
import { cn } from "@/react/lib/utils";

export type SelectOption<T extends string | number = string> = {
  value: T;
  label: ReactNode;
  disabled?: boolean;
  /** filterable 时参与匹配的额外文字（如主机的 IP）；label 为字符串时自动参与 */
  keywords?: string;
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

export function SelectTrigger({ open, size, className, ...props }: TriggerProps) {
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

export function SelectValue({ children, placeholder }: { children: ReactNode; placeholder?: string }) {
  return (
    <span data-slot="select-value" className={cn("min-w-0 flex-1 truncate", placeholder !== undefined && "text-muted-foreground")}>
      {placeholder ?? children}
    </span>
  );
}

const itemClass = "flex h-8 cursor-pointer items-center gap-2 rounded-control px-2 text-sm text-foreground outline-none motion-colors data-highlighted:bg-item-hover aria-selected:bg-item-hover data-[state=checked]:bg-item-selected data-[state=checked]:text-item-selected-text aria-disabled:cursor-not-allowed aria-disabled:text-disabled";
const panelClass = "max-h-70 overflow-y-auto p-1";

export function Select<T extends string | number = string>({
  value,
  onChange,
  options,
  placeholder = "请选择",
  disabled = false,
  size = "default",
  className,
  panelClassName,
  filterable = false,
  "aria-label": ariaLabel,
}: {
  value: T;
  onChange: (value: T) => void;
  options: SelectOption<T>[];
  placeholder?: string;
  disabled?: boolean;
  /** default 32px / sm 28px / lg 36px（表单里跟输入框对齐用） */
  size?: "default" | "sm" | "lg";
  className?: string;
  panelClassName?: string;
  /** 可输入关键字过滤选项 */
  filterable?: boolean;
  "aria-label"?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const triggerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const selected = options.find((item) => item.value === value);
  // Radix 保留空字符串给占位符，业务值可能是空串、数字或同名字符串。
  const keyOf = (id: T) => typeof id + ":" + id;
  const check = <Check aria-hidden className="size-4 shrink-0" strokeWidth={1.5} />;
  const current = <SelectValue placeholder={selected ? undefined : placeholder}>{selected?.label}</SelectValue>;
  const chevron = (
    <ChevronDown
      aria-hidden
      className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-(--duration-moderate) ease-standard motion-reduce:transition-none", open && "rotate-180")}
      strokeWidth={1.5}
    />
  );

  if (!filterable) {
    return (
      <Primitive.Root open={open} onOpenChange={setOpen} value={keyOf(value)} disabled={disabled}
        onValueChange={(key) => {
          const item = options.find((option) => keyOf(option.value) === key);
          if (item) onChange(item.value);
        }}>
        <Primitive.Trigger asChild aria-label={ariaLabel}>
          <SelectTrigger open={open} size={size} className={className}>{current}{chevron}</SelectTrigger>
        </Primitive.Trigger>
        <Primitive.Portal>
          <Primitive.Content position="popper" sideOffset={4} collisionPadding={8}
            className={cn("react-popup motion-popup z-50 min-w-(--radix-select-trigger-width) rounded-panel border border-border bg-popover text-popover-foreground", panelClass, panelClassName)}>
            <Primitive.Viewport style={{ maxHeight: "min(17rem, var(--radix-select-content-available-height))" }}>
              {options.map((item) => (
                <Primitive.Item key={keyOf(item.value)} value={keyOf(item.value)} disabled={item.disabled} className={itemClass} data-slot="select-item">
                  <span className="min-w-0 flex-1 truncate"><Primitive.ItemText>{item.label}</Primitive.ItemText></span>
                  <Primitive.ItemIndicator>{check}</Primitive.ItemIndicator>
                </Primitive.Item>
              ))}
            </Primitive.Viewport>
          </Primitive.Content>
        </Primitive.Portal>
      </Primitive.Root>
    );
  }

  const keyword = query.trim().toLowerCase();
  const visible = keyword ? options.filter((item) => matches(item, keyword)) : options;
  function close() {
    setOpen(false);
    setQuery("");
  }

  return (
    <Command className="contents" shouldFilter={false} label={ariaLabel ?? placeholder} defaultValue={keyOf(value)}
      onKeyDown={(event) => {
        if (disabled || event.nativeEvent.isComposing) return;
        if (event.key === "Tab") close();
        if (!open && ["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) {
          event.preventDefault();
          setOpen(true);
        }
      }}>
      <SelectTrigger asChild open={open} size={size} className={cn(className, disabled ? "cursor-not-allowed text-disabled" : "cursor-text")}>
        <div ref={triggerRef} tabIndex={-1} aria-disabled={disabled || undefined}
          onMouseDown={(event) => {
            if (disabled || (event.target === inputRef.current && open)) return;
            event.preventDefault();
            if (open) close();
            else setOpen(true);
            inputRef.current?.focus();
          }}>
          <span className="relative flex min-w-0 flex-1 items-center">
            <Command.Input asChild value={query} onValueChange={(text) => { setQuery(text); setOpen(true); }}>
              <Input ref={inputRef} variant="inline" disabled={disabled} aria-label={ariaLabel} aria-expanded={open}
                placeholder={open ? (typeof selected?.label === "string" ? selected.label : "输入关键字搜索") : ""}
                className="placeholder:text-placeholder disabled:cursor-not-allowed" />
            </Command.Input>
            {!open && <span className="pointer-events-none absolute inset-0 flex items-center truncate">{current}</span>}
          </span>
          {chevron}
        </div>
      </SelectTrigger>
      <Popup open={open} anchorRef={triggerRef} onClose={close} matchAnchorWidth className={cn(panelClass, panelClassName)}>
        <Command.List onMouseDown={(event) => event.preventDefault()}>
          {!visible.length && <div className="flex h-8 items-center px-2 text-sm text-muted-foreground">无匹配项</div>}
          {visible.map((item) => (
            <Command.Item key={keyOf(item.value)} value={keyOf(item.value)} disabled={item.disabled}
              className={itemClass} data-slot="select-item" data-state={item.value === value ? "checked" : "unchecked"}
              onSelect={() => { onChange(item.value); close(); }}>
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {item.value === value && check}
            </Command.Item>
          ))}
        </Command.List>
      </Popup>
    </Command>
  );
}

function matches<T extends string | number>(item: SelectOption<T>, keyword: string): boolean {
  const text = [String(item.value), typeof item.label === "string" ? item.label : "", item.keywords || ""]
    .join("\n")
    .toLowerCase();
  return text.includes(keyword);
}
