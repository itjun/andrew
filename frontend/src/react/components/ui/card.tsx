import { Slot } from "@radix-ui/react-slot";
import type { ComponentProps } from "react";
import { cn } from "@/react/lib/utils";

type CardProps = ComponentProps<"div"> & { asChild?: boolean; variant?: "default" | "plain" };

export function Card({ className, asChild, variant = "default", ...props }: CardProps) {
  const Comp = asChild ? Slot : "div";
  return (
    <Comp data-slot="card" className={cn(variant === "default" && "rounded-surface bg-card p-5 text-card-foreground", className)} {...props} />
  );
}

export function CardHeader({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="card-header" className={cn("flex items-center justify-between gap-2", className)} {...props} />;
}

export function CardTitle({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="card-title" className={cn("truncate text-sm font-semibold text-ink", className)} {...props} />;
}

export function CardContent({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="card-content" className={cn("min-w-0", className)} {...props} />;
}
