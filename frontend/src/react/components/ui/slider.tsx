import * as SliderPrimitive from "@radix-ui/react-slider";
import { useState } from "react";
import { cn } from "@/react/lib/utils";
import { TooltipContent } from "./tooltip";

export function Slider({
  value, onChange, min = 0, max = 100, step = 1, formatTip, disabled = false, className, "aria-label": ariaLabel,
}: {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  formatTip?: (value: number) => string;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
}) {
  const [isDragging, setDragging] = useState(false);
  const [isHovering, setHovering] = useState(false);
  const [isFocused, setFocused] = useState(false);
  const tip = formatTip ? formatTip(value) : String(value);

  return (
    <SliderPrimitive.Root
      data-slot="slider"
      thumbAlignment="center"
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      value={[value]}
      onValueChange={([next]) => onChange(next)}
      onPointerDown={(event) => { if (!disabled && event.button === 0) setDragging(true); }}
      onPointerUp={() => setDragging(false)}
      onLostPointerCapture={() => setDragging(false)}
      onPointerCancel={() => setDragging(false)}
      onPointerEnter={() => setHovering(true)}
      onPointerLeave={() => setHovering(false)}
      className={cn("relative flex h-4 w-48 touch-none items-center select-none", disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer", className)}
    >
      <SliderPrimitive.Track data-slot="slider-track" className="relative h-1 w-full rounded-full bg-line">
        <SliderPrimitive.Range data-slot="slider-range" className="absolute h-full rounded-full bg-accent" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        data-slot="slider-thumb"
        aria-label={ariaLabel}
        aria-valuetext={tip}
        aria-disabled={disabled || undefined}
        onFocus={(event) => setFocused(event.currentTarget.matches(":focus-visible"))}
        onBlur={() => setFocused(false)}
        className="relative block size-4 rounded-full border-2 border-accent bg-surface outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-focus"
      >
        {!disabled && (isDragging || isHovering || isFocused) ? (
          <TooltipContent className="absolute bottom-full left-1/2 mb-2 -translate-x-1/2 whitespace-nowrap tabular-nums">{tip}</TooltipContent>
        ) : null}
      </SliderPrimitive.Thumb>
    </SliderPrimitive.Root>
  );
}
