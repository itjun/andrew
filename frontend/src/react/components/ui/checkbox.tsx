import { cva, type VariantProps } from "class-variance-authority";
import { Check, Minus } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/react/lib/utils";
import * as Primitive from "@radix-ui/react-checkbox";
import { Label } from "./label";

const checkboxVariants = cva("group relative", {
  variants: {
    variant: {
      default: "",
      matrix: [
        "flex min-h-[calc(var(--spacing-matrix-row)-1px)] w-full justify-center transition-[background-color] duration-(--duration-base) ease-standard motion-reduce:transition-none",
        "not-has-[:disabled]:data-[state=unchecked]:hover:bg-item-hover data-[state=checked]:bg-info-track",
        "has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-ring",
      ],
    },
  },
});

type ChangeHandler = (checked: boolean) => void;
export type CheckboxProps = Omit<ComponentProps<"button">, "type" | "defaultChecked" | "onChange" | "ref"> &
  VariantProps<typeof checkboxVariants> & {
    checked: boolean;
    indeterminate?: boolean;
    "data-tip"?: string;
  } & ({ onChange: ChangeHandler; onCheckedChange?: never } | { onCheckedChange: ChangeHandler; onChange?: never });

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
      <Primitive.Root
        {...props}
        checked={indeterminate ? "indeterminate" : checked}
        disabled={disabled}
        onCheckedChange={(next) => (onCheckedChange ?? onChange)(next === true)}
        data-slot="checkbox-indicator"
        className={cn(
          "flex size-4 shrink-0 items-center justify-center rounded-tag border motion-colors",
          "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
          "data-[state=unchecked]:border-input data-[state=unchecked]:bg-surface group-hover:data-[state=unchecked]:border-accent",
          "not-data-[state=unchecked]:border-accent not-data-[state=unchecked]:bg-accent not-data-[state=unchecked]:text-accent-foreground",
        )}
      >
        <Primitive.Indicator><Icon className="size-3" strokeWidth={3} /></Primitive.Indicator>
      </Primitive.Root>
      {children ? <span className="min-w-0">{children}</span> : null}
    </Label>
  );
}
