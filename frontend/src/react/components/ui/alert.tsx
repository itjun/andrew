import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/react/lib/utils";

export const alertVariants = cva(
  "flex min-h-10 shrink-0 items-start gap-2 rounded-panel px-4 py-2 text-sm leading-6",
  {
    variants: {
      variant: {
        success: "bg-success-soft text-success",
        info: "bg-info-soft text-info",
        warning: "bg-warn-soft text-warn",
        warn: "bg-warn-soft text-warn",
        error: "bg-danger-soft text-danger",
      },
    },
    defaultVariants: { variant: "info" },
  },
);

export function Alert({ className, variant, ...props }: ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  return <div data-slot="alert" role={variant === "error" ? "alert" : "status"} className={cn(alertVariants({ variant }), className)} {...props} />;
}

export function AlertDescription({ className, ...props }: ComponentProps<"p">) {
  return <p data-slot="alert-description" className={cn("min-w-0 flex-1 break-words text-ink", className)} {...props} />;
}
