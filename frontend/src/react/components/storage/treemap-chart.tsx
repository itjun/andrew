import { useMemo } from "react";
import { formatBytesSI } from "@/utils/format";
import { labelColor } from "./sunburst-colors";
import { boundTiles, layoutTreemap } from "./treemap-layout";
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
  const tiles = useMemo(
    () => layoutTreemap(root, width, height),
    [root, width, height],
  );
  const drawn = useFrames(tiles, createMotion, isLive);
  return useMemo(
    () => (
      <div className="ds-tiles" aria-label="目录空间方格图">
        {drawn.map((t) => {
          const { x, y, w, h, isNested } = t;
          if (t.alpha < 0.01 || w < 3 || h < 3) return null;
          const isVisible = w > 44 && h > 24 && t.alpha > 0.9;
          return (
            <div
              key={t.key}
              className={isNested ? "ds-parent" : ""}
              data-node={t.key}
              title={
                t.members ? t.name + " " + formatBytesSI(t.size) : undefined
              }
              onClick={
                t.members && onGroup ? () => onGroup(t.members!) : undefined
              }
              style={{
                left: x + 1.5,
                top: y + 1.5,
                width: w - 3,
                height: h - 3,
                opacity: t.alpha,
                backgroundColor: t.color,
                color: labelColor(t.color),
                borderRadius: 5 + (1 - t.alpha) * 22,
              }}
            >
              {isVisible && (
                <>
                  <b>{t.name}</b>
                  {(isNested ? w > 142 : w > 76 && h > 48) && (
                    <span>{formatBytesSI(t.size)}</span>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>
    ),
    [drawn, onGroup],
  );
}
