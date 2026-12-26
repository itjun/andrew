import NumberFlow, { useCanAnimate } from "@number-flow/react";
import { MOTION_MS } from "@/react/lib/motion";

/** 沿用各项指标的精度和单位。量级切换时直接显示新读数，避免把不同单位的数字连起来滚动。 */
export function LiveReading({ text }: { text: string }) {
  const isAnimationEnabled = useCanAnimate();
  const match = isAnimationEnabled && text.match(/^(-?\d+(?:\.(\d+))?)(.*)$/);
  if (!match) return text;

  const [, value, decimals, unit] = match;
  const digits = decimals?.length ?? 0;
  return (
    <>
      <span className="sr-only">{value}</span>
      <NumberFlow
        aria-hidden="true"
        key={unit}
        className="-my-[0.25em]"
        value={Number(value)}
        locales="en-US"
        format={{ useGrouping: false, minimumFractionDigits: digits, maximumFractionDigits: digits }}
        transformTiming={{ duration: MOTION_MS.reading, easing: "ease-out" }}
        opacityTiming={{ duration: MOTION_MS.reading / 2, easing: "ease-out" }}
      />
      {unit}
    </>
  );
}
