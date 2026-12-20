import * as LabelPrimitive from "@radix-ui/react-label";
import type { ComponentProps } from "react";
import { cn } from "@/react/lib/utils";

type LabelProps = ComponentProps<typeof LabelPrimitive.Root> & { variant?: "default" | "choice" | "field" | "unstyled" };

export function Label({ variant, className, ...props }: LabelProps) {
  return (
    <LabelPrimitive.Root
      data-slot="label"
      className={cn(
        variant === "choice" && "inline-flex items-center gap-2 text-sm text-ink select-none",
        variant === "field" && "flex flex-col gap-2 text-sm text-ink",
        className,
      )}
      {...props}
    />
  );
}
