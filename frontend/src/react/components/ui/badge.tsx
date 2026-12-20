import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/react/lib/utils";

export const badgeVariants = cva(
  "inline-flex h-5 max-w-full items-center whitespace-nowrap rounded-tag px-1.5 text-xs leading-none",
  {
    variants: {
      variant: {
        neutral: "bg-raised text-muted",
        ok: "bg-success-soft text-success-text",
        warn: "bg-warn-soft text-warn",
        danger: "bg-danger-soft text-danger",
        info: "bg-info-soft text-info",
        accent: "bg-accent-soft text-info",
      },
    },
    defaultVariants: { variant: "neutral" },
  },
);

export type BadgeTone = NonNullable<VariantProps<typeof badgeVariants>["variant"]>;
export type BadgeProps = ComponentProps<"span"> & VariantProps<typeof badgeVariants> & {
  asChild?: boolean;
  tone?: BadgeTone;
};

export function Badge({ className, asChild, variant, tone, title, children, onClick, ...props }: BadgeProps) {
  const Comp = asChild ? Slot : "span";
  return (
    <Comp
      data-slot="badge"
      data-tip={title}
      className={cn(badgeVariants({ variant: variant ?? tone }), onClick && "cursor-pointer", className)}
      onClick={onClick}
      {...props}
    >
      {asChild ? children : <span className="min-w-0 truncate">{children}</span>}
    </Comp>
  );
}
