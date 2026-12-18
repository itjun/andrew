import { arc } from "d3-shape";
import { grownRadii } from "./sunburst-layout";
import type { DrawnSeg } from "./sunburst-motion";

const edges = [0.32, 0.54, 0.72, 0.87, 1];
const tau = 2 * Math.PI;

// B 稿以直径 890 px 为基准。让同心环和同级扇片之间的留白等宽。
export function createSector(r: number) {
  const scale = r / 445;
  const spacing = 10.7 * scale;
  const path = arc().cornerRadius(10 * scale).padRadius(r);

  return (s: DrawnSeg) => {
    const inner = r * edges[s.depth - 1] + spacing / 2;
    const rim = r * (s.toRim ? 1 : edges[s.depth]) - spacing / 2;
    const outer = grownRadii(inner, rim, s.grow).outer;
    const mid = (s.a0 + s.a1) / 2;
    const half = (s.a1 - s.a0) * 0.5 * (1 - (1 - s.grow) ** 2.6);
    // 窄片和生长初期最多留出内弧的 41%，避免间距吃掉整个扇片。
    const gap = Math.min(spacing, half * inner * 0.82);
    const d = path({
      innerRadius: inner,
      outerRadius: outer,
      startAngle: mid - half,
      endAngle: mid + half,
      padAngle: gap / r,
    });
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
      length + 15 < Math.min(radius * 0.88, 2 * half * radius - gap);
    return {
      d,
      isVisible,
      x: r + Math.sin(mid) * radius,
      y: r - Math.cos(mid) * radius,
      angle: angle > 90 && angle < 270 ? angle - 180 : angle,
      font,
    };
  };
}
