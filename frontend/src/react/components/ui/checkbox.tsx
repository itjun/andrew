import { cva, type VariantProps } from "class-variance-authority";
import { Check, Minus } from "lucide-react";
import { useLayoutEffect, useRef, type ComponentProps } from "react";
import { cn } from "@/react/lib/utils";
import { Input } from "./input";
import { Label } from "./label";

const checkboxVariants = cva("group relative", {
  variants: {
    variant: {
      default: "",
      matrix: [
        "flex min-h-12 w-full justify-center transition-[background-color] duration-(--duration-base) ease-standard motion-reduce:transition-none",
        "not-has-[:disabled]:not-has-[:checked]:hover:bg-item-hover has-checked:bg-info-track",
        "has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-ring",
      ],
    },
  },
});

type ChangeHandler = (checked: boolean) => void;
export type CheckboxProps = Omit<ComponentProps<"input">, "type" | "defaultChecked" | "onChange" | "ref"> &
  VariantProps<typeof checkboxVariants> & {
    checked: boolean;
    indeterminate?: boolean;
    "data-tip"?: string;
  } & ({ onChange: ChangeHandler; onCheckedChange?: never } | { onCheckedChange: ChangeHandler; onChange?: never });

// 保留原生表单值、空格键、整行点击和订阅矩阵的 :has(input:checked)。
// label 作为 sr-only 输入框的定位容器，避免在表格滚动区域制造额外高度。
export function Checkbox({
  checked,
  onChange,
  onCheckedChange,
  indeterminate = false,
  disabled = false,
  className,
  variant,
  children,
  "data-tip": dataTip,
  ...props
}: CheckboxProps) {
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (input.current) input.current.indeterminate = indeterminate;
  }, [indeterminate, checked]);

  const state = indeterminate ? "indeterminate" : checked ? "checked" : "unchecked";
  const Icon = indeterminate ? Minus : Check;
  return (
    <Label
      variant="choice"
      data-slot="checkbox"
      data-state={state}
      data-tip={dataTip}
      className={cn(checkboxVariants({ variant }), disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer", className)}
    >
      <Input
        ref={input}
        variant="unstyled"
        type="checkbox"
        className="peer sr-only"
        checked={checked}
        disabled={disabled}
        aria-checked={indeterminate ? "mixed" : checked}
        onChange={(event) => (onCheckedChange ?? onChange)(event.target.checked)}
        {...props}
      />
      <span
        data-slot="checkbox-indicator"
        data-state={state}
        aria-hidden
        className={cn(
          "flex size-4 shrink-0 items-center justify-center rounded-tag border motion-colors",
          "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-1 peer-focus-visible:outline-ring",
          "data-[state=unchecked]:border-input data-[state=unchecked]:bg-surface group-hover:data-[state=unchecked]:border-accent",
          "not-data-[state=unchecked]:border-accent not-data-[state=unchecked]:bg-accent not-data-[state=unchecked]:text-accent-foreground",
        )}
      >
        {state !== "unchecked" && <Icon className="size-3" strokeWidth={3} />}
      </span>
      {children ? <span className="min-w-0">{children}</span> : null}
    </Label>
  );
}
