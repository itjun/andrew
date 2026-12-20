import * as ProgressPrimitive from "@radix-ui/react-progress";
import type { ComponentProps } from "react";
import { cn } from "@/react/lib/utils";

type ProgressProps =
  | ({ variant: "native" } & ComponentProps<"progress">)
  | ({ variant?: "default" } & ComponentProps<typeof ProgressPrimitive.Root>);

export function Progress(props: ProgressProps) {
  if (props.variant === "native") {
    const { variant, ...rest } = props;
    return <progress data-slot="progress" {...rest} />;
  }
  const { variant, className, value, max = 100, ...rest } = props;
  const percent = typeof value === "number" && max > 0 ? Math.min(100, Math.max(0, value / max * 100)) : 0;
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      value={value}
      max={max}
      className={cn("relative h-1 w-full overflow-hidden rounded-full bg-line", className)}
      {...rest}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className="h-full w-full bg-accent"
        style={{ transform: `translateX(${percent - 100}%)` }}
      />
    </ProgressPrimitive.Root>
  );
}
