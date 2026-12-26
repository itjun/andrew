import { useMemo } from "react";
import { formatBytesSI } from "@/utils/format";
import { useThemeKey } from "@/react/lib/use-theme-mode";
import { fillColor, labelColor } from "./sunburst-colors";
import { boundTiles, layoutTreemap, tileBounds } from "./treemap-layout";
import { createTreemapMotion } from "./treemap-motion";
import { useFrames, type ChartProps } from "./chart-motion";

function createMotion() {
  const motion = createTreemapMotion();
  return {
    setTarget: motion.setTarget,
    step(dt: number, snap: boolean) {
      const { drawn, isMoving } = motion.step(dt, null, snap);
      return { drawn: boundTiles(drawn), moving: isMoving };
    },
  };
}

export function TreemapChart({
  root,
  width,
  height,
  isLive,
  onGroup,
}: ChartProps) {
  const theme = useThemeKey().endsWith("malt") ? "malt" : "classic";
  const tiles = useMemo(
    () => layoutTreemap(root, width, height),
    [root, width, height],
  );
  const drawn = useFrames(tiles, createMotion, isLive);
  return useMemo(
    () => (
      <div className="ds-tiles absolute inset-0 m-auto" aria-label="目录空间方格图">
        {drawn.map((t) => {
          const { w, h, isNested } = t;
          if (t.alpha < 0.01 || w < 3 || h < 3) return null;
          const bounds = tileBounds(t, t.alpha);
          const { width, height } = bounds;
          const isVisible = width > 40 && height > 21 && t.alpha > 0.9;
          return (
            <div
              key={t.key}
              className={`absolute flex overflow-hidden p-0 text-[12px] whitespace-nowrap ${isNested ? "ds-parent flex-row items-start justify-between" : "flex-col"}`}
              data-node={t.key}
              aria-label={
                t.members ? t.name + " " + formatBytesSI(t.size) : undefined
              }
              onClick={
                t.members && onGroup ? () => onGroup(t.members!) : undefined
              }
              style={{
                ...bounds,
                opacity: t.alpha,
                backgroundColor: fillColor(t.color, theme, isNested),
                color: labelColor(t.color, theme, isNested),
              }}
            >
              {isVisible && (
                <>
                  <b className="min-w-0 truncate px-[7px] pt-1 leading-4.5">{t.name}</b>
                  {(isNested ? width > 139 : width > 73 && height > 45) && (
                    <span className="px-[7px] py-px in-[.ds-parent]:pt-[5px] in-[.ds-parent]:leading-4">{formatBytesSI(t.size)}</span>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>
    ),
    [drawn, onGroup, theme],
  );
}
