import type { SunburstNode } from "./sunburst-types";

const light = [
  "#3978e6",
  "#16a085",
  "#eba049",
  "#936bda",
  "#d97888",
  "#499dc1",
  "#768ba8",
  "#ac927b",
];
const dark = [
  "#639fff",
  "#41d1b8",
  "#ffbb72",
  "#b299fb",
  "#ff8fa1",
  "#6bc2e8",
  "#9eacc5",
  "#beaf9d",
];
const families = [
  ["#568ceb", "#7769d8", "#469acb", "#5882be", "#8498de", "#688cc8"],
  ["#27b39d", "#219fba", "#54bd8c", "#378fb0", "#48baba"],
  ["#eba951", "#dd8452", "#f2bf64", "#d99645"],
  ["#9774da", "#796ad7", "#b682cf", "#818fdd"],
  ["#df7c8c", "#d879a8", "#e48d79", "#ca6498"],
];

export function sunburstAggregateColor() {
  return "var(--color-line-strong)";
}
export function sunburstFreeColor() {
  return "var(--color-card-track)";
}

export function labelColor(hex: string) {
  if (!hex.startsWith("#")) return "var(--color-ink)";
  const [r, g, b] = channels(hex).map((v) =>
    v <= 10 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.18 ? "#061223" : "#fff";
}

function channels(hex: string) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

function tone(
  isDark: boolean,
  family: number,
  group: number,
  depth: number,
  index: number,
) {
  const palette = isDark ? dark : light;
  const main = palette[family % palette.length];
  if (depth === 1) return main;
  const alt = families[family];
  const base = alt ? alt[group % alt.length] : main;
  const shade =
    depth === 2
      ? alt
        ? 0
        : 0.18
      : (depth === 3 ? 0.25 : 0.47) +
        [0.035, -0.15, 0.16, -0.08, 0.11][index % 5];
  return (
    "#" +
    channels(base)
      .map((v) =>
        Math.round(isDark ? v * (1 - shade * 0.79) : v + (255 - v) * shade)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}

// 同一路径只分配一次色系和生长起点。父目录先展开，兄弟分支交错出现。
export function decorateTree(
  root: SunburstNode,
  isDark: boolean,
  ranks: Map<string, number>,
  motion: "standard" | "stream" | "settle" = "standard",
) {
  function visit(
    parent: SunburstNode,
    depth: number,
    family: number,
    group: number,
    start: number,
  ): SunburstNode {
    if (depth > 4 || !parent.children?.length) return parent;
    const children = parent.children
      .filter((c) => c.size > 0)
      .map((child, i) => {
        const key = child.path || "aggregate:" + parent.path + ":" + child.name;
        if (!ranks.has(key)) {
          const counter = "count:" + parent.path;
          const next = ranks.get(counter) ?? 0;
          ranks.set(key, next);
          ranks.set(counter, next + 1);
        }
        const rank = ranks.get(key)!;
        const branch = depth === 1 ? rank : family;
        const sub = depth === 2 ? rank : group;
        const stagger =
          start +
          (i === 0
            ? 0
            : Math.min(i * 0.065, 0.08 + (0.12 * ((i * 7) % 13)) / 13));
        // 远程以数据到达为起点，最后一帧只校准边界，不再排队播放。
        const delay =
          motion === "standard"
            ? stagger
            : motion === "stream"
              ? (depth - 1) * 0.014 + Math.min(i, 5) * 0.004
              : 0;
        const span =
          motion === "settle"
            ? 0.14
            : 0.21 +
              0.28 *
                Math.sqrt(Math.min(1, child.size / Math.max(root.size, 1)));
        const color = child.isAggregate
          ? sunburstAggregateColor()
          : tone(isDark, branch, sub, depth, rank);
        const n = { ...child, key, color, delay, span };
        return visit(n, depth + 1, branch, sub, delay + span * 0.79);
      });
    return { ...parent, children };
  }
  return visit(root, 1, 0, 0, 0);
}
