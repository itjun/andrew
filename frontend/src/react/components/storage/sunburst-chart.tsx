import { Button } from "@/react/components/ui/button";
import { useMemo } from "react";
import { formatBytesSI } from "@/utils/format";
import { useThemeKey } from "@/react/lib/use-theme-mode";
import { labelColor } from "./sunburst-colors";
import { layoutSunburst, sunburstGeometry } from "./sunburst-layout";
import { createSector } from "./sunburst-sector";
import { createSunburstMotion } from "./sunburst-motion";
import { useFrames, percent, type ChartProps } from "./chart-motion";

export function SunburstChart({
  root,
  width,
  height,
  isLive,
  hot,
  onUp,
  onGroup,
}: ChartProps) {
  const theme = useThemeKey().endsWith("malt") ? "malt" : "classic";
  const size = Math.min(width, height);
  const segs = useMemo(
    () => (size > 0 ? layoutSunburst(root, sunburstGeometry(size)) : []),
    [root, size],
  );
  const drawn = useFrames(segs, createSunburstMotion, isLive);
  const sector = useMemo(() => createSector(size / 2), [size]);
  const paths = useMemo(
    () =>
      drawn.map((s) => {
        if (size < 100 || s.alpha < 0.01 || s.grow <= 0) return null;
        const { d, x, y, angle, font, isVisible } = sector(s);
        if (!d) return null;
        return (
          <g key={s.key} opacity={s.alpha}>
            <path
              data-node={s.key}
              transform={`translate(${size / 2} ${size / 2})`}
              d={d}
              fill={s.color}
              onClick={
                s.members && onGroup ? () => onGroup(s.members!) : undefined
              }
            >
              {s.members && (
                <title>
                  {s.name} {formatBytesSI(s.size)}
                </title>
              )}
            </path>
            {isVisible && (
              <text
                pointerEvents="none"
                fontSize={font}
                fontWeight={600}
                fill={labelColor(s.color, theme)}
                textAnchor="middle"
                dy=".34em"
                transform={`translate(${x} ${y}) rotate(${angle})`}
              >
                {s.name}
              </text>
            )}
          </g>
        );
      }),
    [drawn, size, sector, onGroup, theme],
  );
  const [value, unit] = formatBytesSI((hot || root).size).split(" ");
  return (
    <>
      <svg className="absolute inset-0 m-auto" width={size} height={size} aria-label="目录空间扇形图">
        {paths}
      </svg>
      <Button variant="plain"
        className="ds-center absolute inset-0 m-auto flex flex-col gap-1.5 rounded-full [&_span]:min-w-0 [&_span]:max-w-[93%] [&_span]:truncate [&_span]:text-[clamp(10px,1.15cqw,14px)] [&_span]:text-muted"
        style={{
          width: size * 0.3,
          height: size * 0.3,
          fontSize: Math.min(38, size * (value.length > 5 ? 0.036 : 0.046)),
        }}
        disabled={!onUp}
        onClick={onUp}
      >
        <span>{hot?.name || root.name}</span>
        <strong className="leading-[1.2] tracking-[-0.04em]">
          {value} <small className="text-[0.56em] tracking-normal">{unit}</small>
        </strong>
        <span>
          {hot
            ? "占本层 " + percent(hot.size, root.size)
            : onUp
              ? "返回上一级"
              : (root.children?.length || 0) + " 项"}
        </span>
      </Button>
    </>
  );
}
