import { useMemo } from "react";
import { formatBytesSI } from "@/utils/format";
import { labelColor } from "./sunburst-colors";
import {
  layoutSunburst,
  sunburstGeometry,
  grownRadii,
} from "./sunburst-layout";
import { createSunburstMotion, type DrawnSeg } from "./sunburst-motion";
import { useFrames, percent, type ChartProps } from "./chart-motion";

const edges = [0.32, 0.54, 0.72, 0.87, 1];
const tau = 2 * Math.PI;

// 用两段同心弧加圆角连接。角宽和半径同时增长，扇片从父目录外缘发芽。
function sector(s: DrawnSeg, r: number) {
  const inner = r * edges[s.depth - 1] + 1.3;
  const outer = grownRadii(
    inner,
    r * (s.toRim ? 1 : edges[s.depth]) - 1.3,
    s.grow,
  ).outer;
  const mid = (s.a0 + s.a1) / 2;
  const half = (s.a1 - s.a0) * 0.5 * (1 - (1 - s.grow) ** 2.6);
  const gap = Math.min(half * 0.35, 1.3 / inner);
  const l = mid - half + gap,
    h = mid + half - gap;
  const corner = Math.max(
    0,
    Math.min(4, (outer - inner) / 2, inner * (h - l) * 0.4),
  );
  const i = corner / inner,
    o = corner / outer;
  const pt = (d: number, a: number) =>
    [r + d * Math.sin(a), r - d * Math.cos(a)].join(" ");
  const arc = (d: number, trim: number, dir: number) =>
    "A" +
    d +
    " " +
    d +
    " 0 " +
    Number(h - l - 2 * trim > Math.PI) +
    " " +
    dir +
    " ";
  const d =
    "M" +
    pt(inner, l + i) +
    "Q" +
    pt(inner, l) +
    " " +
    pt(inner + corner, l) +
    "L" +
    pt(outer - corner, l) +
    "Q" +
    pt(outer, l) +
    " " +
    pt(outer, l + o) +
    arc(outer, o, 1) +
    pt(outer, h - o) +
    "Q" +
    pt(outer, h) +
    " " +
    pt(outer - corner, h) +
    "L" +
    pt(inner + corner, h) +
    "Q" +
    pt(inner, h) +
    " " +
    pt(inner, h - i) +
    arc(inner, i, 0) +
    pt(inner, l + i) +
    "Z";
  const radius = (inner + outer) / 2;
  const font = s.depth === 1 ? 15 : 13;
  const angle =
    s.name.length <= 4 && outer - inner > font * (s.name.length * 0.62 + 0.24)
      ? 0
      : (mid * 360) / tau;

  const length = Array.from(s.name).reduce(
    (v, c) => v + font * (c.charCodeAt(0) > 255 ? 1 : 0.6),
    0,
  );
  const isVisible =
    s.grow > 0.86 &&
    s.name.length < 22 &&
    outer - inner > font + 7 &&
    length + 15 < Math.min(radius * 0.88, (h - l) * radius);
  return {
    d,
    isVisible,
    x: r + Math.sin(mid) * radius,
    y: r - Math.cos(mid) * radius,
    angle: angle > 90 && angle < 270 ? angle - 180 : angle,
    font,
  };
}

export function SunburstChart({
  root,
  width,
  height,
  isLive,
  hot,
  onUp,
  onGroup,
}: ChartProps) {
  const size = Math.min(width, height);
  const segs = useMemo(
    () => (size > 0 ? layoutSunburst(root, sunburstGeometry(size)) : []),
    [root, size],
  );
  const drawn = useFrames(segs, createSunburstMotion, isLive);
  const paths = useMemo(
    () =>
      drawn.map((s) => {
        if (size < 100 || s.alpha < 0.01 || s.grow <= 0) return null;
        const { d, x, y, angle, font, isVisible } = sector(s, size / 2);
        return (
          <g key={s.key} opacity={s.alpha}>
            <path
              data-node={s.key}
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
                fill={labelColor(s.color)}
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
    [drawn, size, onGroup],
  );
  const [value, unit] = formatBytesSI((hot || root).size).split(" ");
  return (
    <>
      <svg width={size} height={size} aria-label="目录空间扇形图">
        {paths}
      </svg>
      <button
        className="ds-center"
        style={{
          width: size * 0.3,
          height: size * 0.3,
          fontSize: Math.min(38, size * (value.length > 5 ? 0.036 : 0.046)),
        }}
        disabled={!onUp}
        onClick={onUp}
      >
        <span>{hot?.name || root.name}</span>
        <strong>
          {value} <small>{unit}</small>
        </strong>
        <span>
          {hot
            ? "占本层 " + percent(hot.size, root.size)
            : onUp
              ? "返回上一级"
              : (root.children?.length || 0) + " 项"}
        </span>
      </button>
    </>
  );
}
