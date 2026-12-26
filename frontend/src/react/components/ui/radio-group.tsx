import * as RadioPrimitive from "@radix-ui/react-radio-group";
import { useLayoutEffect, useRef, useState, type CSSProperties, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/react/lib/utils";

export type RadioOption<T extends string> = {
  value: T;
  label: ReactNode;
  disabled?: boolean;
};

export function RadioGroupItem({ className, ...props }: ComponentProps<typeof RadioPrimitive.Item>) {
  return (
    <RadioPrimitive.Item
      data-slot="radio-group-item"
      className={cn(
        "relative z-10 inline-flex h-7 items-center rounded-tag px-3 text-sm whitespace-nowrap motion-colors",
        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-focus disabled:cursor-not-allowed",
        "data-[state=checked]:font-semibold data-[state=checked]:text-item-selected-text",
        "data-[state=unchecked]:text-ink data-[state=unchecked]:enabled:hover:bg-item-hover",
        className,
      )}
      {...props}
    />
  );
}

// 分段单选的底块随所选项宽度和位置移动。
export function RadioGroup<T extends string>({
  value, onChange, options, disabled = false, className, variant = "segmented", itemClassName, ...groupProps
}: {
  value: T;
  onChange: (value: T) => void;
  options: RadioOption<T>[];
  disabled?: boolean;
  className?: string;
  variant?: "segmented" | "plain";
  itemClassName?: string;
  name?: string;
  "aria-label"?: string;
}) {
  const isSegmented = variant === "segmented";
  const Item = isSegmented ? RadioGroupItem : RadioPrimitive.Item;
  const root = useRef<HTMLDivElement>(null);
  const selectedIndex = options.findIndex((item) => item.value === value);
  const stepping = useRef(false);
  const [indicator, setIndicator] = useState<CSSProperties>({ opacity: 0 });

  useLayoutEffect(() => {
    if (!isSegmented) return;
    const el = root.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]');
    if (!el) {
      setIndicator({ opacity: 0 });
      return;
    }
    function measure() {
      if (el) setIndicator({ left: el.offsetLeft, width: el.offsetWidth, opacity: 1 });
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [isSegmented, value, options]);

  // Radix 默认在下一帧移动焦点。快速按下又松开方向键时，可能只聚焦而没有选中。
  // 桌面分段控件在同一次按键中移动并选择，仍由原语统一派发值和表单事件。
  function move(event: KeyboardEvent<HTMLButtonElement>) {
    if (!isSegmented && event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.click();
      return;
    }
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1
      : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step || !root.current || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    const items = Array.from(root.current.querySelectorAll<HTMLButtonElement>('button[role="radio"]:enabled'));
    if (!items.length) return;
    const next = items[(items.indexOf(event.currentTarget) + step + items.length) % items.length];
    stepping.current = true;
    next.focus();
    stepping.current = false;
    next.click();
  }

  return (
    <RadioPrimitive.Root
      ref={root}
      data-slot="radio-group"
      value={value}
      onValueChange={(next) => onChange(next as T)}
      disabled={disabled}
      tabIndex={-1}
      aria-disabled={disabled || undefined}
      {...groupProps}
      className={cn(isSegmented && "relative inline-flex rounded-control bg-raised p-0.5", disabled && "opacity-50", className)}
    >
      {isSegmented && <span
        aria-hidden
        style={indicator}
        className="absolute inset-y-0.5 rounded-tag bg-item-selected transition-[left,width] duration-(--duration-moderate) ease-standard motion-reduce:transition-none"
      />}
      {options.map((item, index) => (
        <Item
          key={item.value}
          value={item.value}
          disabled={item.disabled}
          tabIndex={index === Math.max(0, selectedIndex) ? 0 : -1}
          onKeyDown={move}
          onFocus={(event) => { if (stepping.current) event.preventDefault(); }}
          onClick={index === selectedIndex ? () => onChange(item.value) : undefined}
          className={cn(itemClassName, item.disabled && "disabled:data-[state=checked]:text-muted disabled:data-[state=unchecked]:text-muted")}
        >
          {item.label}
        </Item>
      ))}
    </RadioPrimitive.Root>
  );
}
