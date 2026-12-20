import * as SwitchPrimitive from "@radix-ui/react-switch";
import { Loader2 } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/react/lib/utils";
import { Label } from "./label";

export type SwitchProps = Omit<ComponentProps<typeof SwitchPrimitive.Root>, "onChange" | "defaultChecked"> & {
  checked: boolean;
  loading?: boolean;
  children?: ReactNode;
  onChange?: (checked: boolean) => void;
};

export function Switch({
  checked, onChange, onCheckedChange, disabled = false, loading = false, className, children, ...props
}: SwitchProps) {
  const isInactive = disabled || loading;
  const control = (
    <SwitchPrimitive.Root
      data-slot="switch"
      checked={checked}
      onCheckedChange={onCheckedChange ?? onChange}
      aria-busy={loading || undefined}
      disabled={isInactive}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full motion-colors",
        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-focus disabled:cursor-not-allowed",
        "data-[state=checked]:bg-accent data-[state=unchecked]:bg-line-strong",
        disabled && "opacity-50",
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        aria-hidden
        className={cn(
          "absolute top-0.5 left-0.5 flex size-4 items-center justify-center rounded-full",
          "data-[state=checked]:translate-x-4 data-[state=checked]:bg-on-accent data-[state=unchecked]:bg-surface",
          "transition-transform duration-(--duration-base) ease-standard motion-reduce:transition-none",
        )}
      >
        {loading ? <Loader2 className={cn("size-3 animate-spin", checked ? "text-accent" : "text-muted")} strokeWidth={2} /> : null}
      </SwitchPrimitive.Thumb>
    </SwitchPrimitive.Root>
  );

  if (!children) return <span className={cn("inline-flex", className)}>{control}</span>;
  return (
    <Label variant="choice" className={cn(isInactive ? "cursor-not-allowed" : "cursor-pointer", className)}>
      {control}
      <span>{children}</span>
    </Label>
  );
}
