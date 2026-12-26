import { Minus, Plus } from "lucide-react";
import { useEffect, useState, type ComponentProps, type KeyboardEvent } from "react";
import { Button } from "./button";
import { Input } from "./input";
import { cn } from "@/react/lib/utils";

/**
 * 数字输入框：[-] 数值 [+]。
 *
 * - 外框沿用 `.motion-field`；中间是普通文本框（inputMode=numeric），没有系统上下箭头。
 * - 输入时只接受数字；失焦 / Enter / 点 +- / ↑↓ 键时按 min、max 夹住并通过 onCommit 提交。
 * - 表单用 onChange 接收实时值，保留空值与越界输入给表单校验，Enter 交由表单处理。
 */
export function InputNumber({
  value,
  onCommit,
  onChange,
  onBlur,
  min = Number.MIN_SAFE_INTEGER,
  max = Number.MAX_SAFE_INTEGER,
  step = 1,
  disabled = false,
  className,
  ...inputProps
}: Pick<ComponentProps<"input">, "id" | "name" | "ref" | "onBlur" | "aria-label" | "aria-invalid" | "aria-describedby"> & {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  className?: string;
} & (
  | { onCommit: (value: number) => void; onChange?: never }
  | { onChange: (value: number) => void; onCommit?: never }
)) {
  const [text, setText] = useState(Number.isFinite(value) ? String(value) : "");

  // 外部值变了（如保存后回写）同步到输入框
  useEffect(() => {
    if (Number.isFinite(value)) setText(String(value));
  }, [value]);

  const draft = /^-?\d+$/.test(text) ? Number(text) : NaN;
  const base = Number.isFinite(draft) ? draft : value;

  function commit(next: number) {
    const clamped = Math.min(Math.max(next, min), max);
    setText(String(clamped));
    if (clamped !== value) (onCommit ?? onChange)(clamped);
  }

  function commitText() {
    if (!Number.isFinite(draft)) {
      setText(String(value));
      return;
    }
    commit(draft);
  }

  function increment(direction: number) {
    commit(Number.isFinite(base) ? Math.trunc(base) + direction * step : min);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && onCommit) {
      event.preventDefault();
      commitText();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      increment(1);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      increment(-1);
    }
  }

  return (
    <div
      data-slot="input-number"
      className={cn(
        "motion-field inline-flex h-8 w-32 items-stretch overflow-hidden rounded-control text-sm",
        disabled && "opacity-50",
        className,
      )}
    >
      <Button
        variant="stepper"
        tabIndex={-1}
        aria-label="减少"
        disabled={disabled || base <= min}
        onMouseDown={event => event.preventDefault()}
        onClick={() => increment(-1)}
      >
        <Minus className="size-4" strokeWidth={1.5} />
      </Button>
      <Input
        {...inputProps}
        variant="inline"
        type="text"
        inputMode="numeric"
        role="spinbutton"
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Number.isFinite(draft) ? draft : undefined}
        disabled={disabled}
        value={text}
        onChange={(event) => {
          const raw = event.target.value;
          if (onChange) {
            setText(raw);
            onChange(/^-?\d+$/.test(raw) ? Number(raw) : NaN);
          } else {
            setText(raw.replace(/[^\d-]/g, ""));
          }
        }}
        onBlur={onCommit ? commitText : onBlur}
        onKeyDown={onKeyDown}
        className="text-center tabular-nums"
      />
      <Button
        variant="stepper"
        tabIndex={-1}
        aria-label="增加"
        disabled={disabled || base >= max}
        onMouseDown={event => event.preventDefault()}
        onClick={() => increment(1)}
      >
        <Plus className="size-4" strokeWidth={1.5} />
      </Button>
    </div>
  );
}
