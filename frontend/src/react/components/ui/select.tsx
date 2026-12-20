import { cva } from "class-variance-authority";
import { Check, ChevronDown } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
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

export function SelectContent({ className, ...props }: ComponentProps<typeof Popup>) {
  return <Popup matchAnchorWidth className={cn("max-h-70 overflow-y-auto p-1", className)} {...props} />;
}

export function SelectItem({
  selected, active, disabled, className, children, ...props
}: ComponentProps<"div"> & { selected: boolean; active: boolean; disabled?: boolean }) {
  return (
    <div
      role="option"
      data-slot="select-item"
      data-highlighted={active && !selected && !disabled ? "" : undefined}
      aria-selected={selected}
      aria-disabled={disabled || undefined}
      onMouseDown={(event) => event.preventDefault()}
      className={cn(
        "flex h-8 cursor-pointer items-center gap-2 rounded-control px-2 text-sm text-foreground motion-colors",
        "aria-selected:bg-item-selected aria-selected:text-item-selected-text data-highlighted:bg-item-hover",
        "aria-disabled:cursor-not-allowed aria-disabled:text-disabled",
        className,
      )}
      {...props}
    >
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {selected && <Check aria-hidden className="size-4 shrink-0" strokeWidth={1.5} />}
    </div>
  );
}

// 支持数字、富文本和筛选。焦点留在触发器上，输入法组字时方向键和回车都交给输入法。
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
  const [active, setActive] = useState(-1);
  const [query, setQuery] = useState("");
  const triggerRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  const selected = options.find((item) => item.value === value);
  const keyword = filterable ? query.trim().toLowerCase() : "";
  const visible = useMemo(
    () => (keyword ? options.filter((item) => matches(item, keyword)) : options),
    [options, keyword],
  );
  const selectedIndex = visible.findIndex((item) => item.value === value);

  // 与过滤结果同步更新高亮，快速回车时不能再使用上一次筛选的索引。
  useLayoutEffect(() => {
    if (!open) return;
    if (keyword) setActive(firstEnabled(visible, 0, 1));
    else setActive(selectedIndex >= 0 ? selectedIndex : firstEnabled(visible, 0, 1));
  }, [open, keyword, selectedIndex, visible]);

  useEffect(() => {
    if (!open) setQuery("");
    else if (filterable) inputRef.current?.focus();
  }, [open, filterable]);

  // 高亮项滚进可视区
  useEffect(() => {
    if (!open || active < 0) return;
    const node = listRef.current?.children[active] as HTMLElement | undefined;
    node?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  function pick(index: number) {
    const item = visible[index];
    if (!item || item.disabled) return;
    onChange(item.value);
    setOpen(false);
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    // 输入法组字中的回车 / 方向键属于输入法
    if (disabled || event.nativeEvent.isComposing) return;
    if (!open) {
      if (
        event.key === "ArrowDown" ||
        event.key === "ArrowUp" ||
        event.key === "Enter" ||
        (event.key === " " && !filterable)
      ) {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((prev) => firstEnabled(visible, prev + 1, 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((prev) => firstEnabled(visible, prev - 1, -1));
    } else if (event.key === "Home" && !filterable) {
      event.preventDefault();
      setActive(firstEnabled(visible, 0, 1));
    } else if (event.key === "End" && !filterable) {
      event.preventDefault();
      setActive(firstEnabled(visible, visible.length - 1, -1));
    } else if (event.key === "Enter" || (event.key === " " && !filterable)) {
      event.preventDefault();
      pick(active);
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  }

  const combobox = {
    role: "combobox",
    "aria-haspopup": "listbox" as const,
    "aria-expanded": open,
    "aria-controls": open ? listId : undefined,
    "aria-label": ariaLabel,
    "aria-activedescendant": open && active >= 0 ? `${listId}-${active}` : undefined,
    disabled,
    onKeyDown,
  };
  const current = <SelectValue placeholder={selected ? undefined : placeholder}>{selected?.label}</SelectValue>;
  const chevron = (
    <ChevronDown
      aria-hidden
      className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-(--duration-moderate) ease-standard motion-reduce:transition-none", open && "rotate-180")}
      strokeWidth={1.5}
    />
  );

  return (
    <>
      {filterable ? (
        <SelectTrigger
          asChild
          open={open}
          size={size}
          className={cn(className, disabled ? "cursor-not-allowed text-disabled" : "cursor-text")}
        >
          <div
            ref={triggerRef as RefObject<HTMLDivElement>}
            tabIndex={-1}
            aria-disabled={disabled || undefined}
            onMouseDown={(event) => {
              if (disabled || (event.target === inputRef.current && open)) return;
              event.preventDefault();
              setOpen((prev) => !prev);
              inputRef.current?.focus();
            }}
          >
            <span className="relative flex min-w-0 flex-1 items-center">
              <Input
                {...combobox}
                ref={inputRef}
                variant="inline"
                value={open ? query : ""}
                placeholder={open ? (typeof selected?.label === "string" ? selected.label : "输入关键字搜索") : ""}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setOpen(true);
                }}
                className="placeholder:text-placeholder disabled:cursor-not-allowed"
              />
              {!open && (
                <span className={cn("pointer-events-none absolute inset-0 flex items-center truncate", !selected && "text-muted-foreground")}>
                  {current}
                </span>
              )}
            </span>
            {chevron}
          </div>
        </SelectTrigger>
      ) : (
        <SelectTrigger
          {...combobox}
          ref={triggerRef as RefObject<HTMLButtonElement>}
          open={open}
          size={size}
          onClick={(event) => {
            // macOS WebKit 点击按钮时不会自动聚焦。
            event.currentTarget.focus();
            setOpen((prev) => !prev);
          }}
          className={className}
        >
          {current}
          {chevron}
        </SelectTrigger>
      )}
      <SelectContent open={open} anchorRef={triggerRef} onClose={() => setOpen(false)} className={panelClassName}>
        <div ref={listRef} role="listbox" id={listId} aria-activedescendant={combobox["aria-activedescendant"]}>
          {visible.length === 0 && <div className="flex h-8 items-center px-2 text-sm text-muted-foreground">无匹配项</div>}
          {visible.map((item, index) => (
            <SelectItem
              key={`${index}-${String(item.value)}`}
              id={`${listId}-${index}`}
              selected={item.value === value}
              active={index === active}
              disabled={item.disabled}
              onMouseEnter={() => { if (!item.disabled) setActive(index); }}
              onClick={() => pick(index)}
            >
              {item.label}
            </SelectItem>
          ))}
        </div>
      </SelectContent>
    </>
  );
}

function matches<T extends string | number>(item: SelectOption<T>, keyword: string): boolean {
  const text = [String(item.value), typeof item.label === "string" ? item.label : "", item.keywords || ""]
    .join("\n")
    .toLowerCase();
  return text.includes(keyword);
}

/** 从 start 起按 step 方向找第一个可用项；越界则夹到边界，全都禁用返回 -1 */
function firstEnabled<T extends string | number>(
  options: SelectOption<T>[],
  start: number,
  step: 1 | -1,
): number {
  if (options.length === 0) return -1;
  let index = Math.min(Math.max(start, 0), options.length - 1);
  for (let i = 0; i < options.length; i += 1) {
    if (!options[index].disabled) return index;
    index += step;
    if (index < 0 || index >= options.length) break;
  }
  return -1;
}
