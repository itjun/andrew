import { expect, test } from "bun:test";
import { createSector } from "../src/react/components/storage/sunburst-sector";
import type { DrawnSeg } from "../src/react/components/storage/sunburst-motion";
import { boundTiles, layoutTreemap, tileBounds } from "../src/react/components/storage/treemap-layout";

const sample: DrawnSeg = {
  name: "var", path: "/var", key: "/var", kind: "node", color: "#eb694f",
  depth: 1, a0: 0, a1: Math.PI / 2, size: 10, grow: 1, alpha: 1,
};

test("扇形放大缩小时，径向留白和相邻扇片留白等宽，圆角同步缩放", () => {
  for (const scale of [0.5, 1, 2]) {
    const sector = createSector(445 * scale);
    const { d } = sector(sample);
    const next = sector({ ...sample, depth: 2 }).d!;
    // SVG 的圆弧半径依次对应外侧圆角、外弧、圆角、圆角、内弧、内侧圆角。
    const radii = (path: string) => Array.from(path.matchAll(/A([\d.]+),/g), m => Number(m[1]));
    const arcs = radii(d!);
    expect(arcs[0]).toBeCloseTo(10 * scale);
    expect(arcs.at(-1)).toBeCloseTo(10 * scale);
    expect(radii(next)[4] - arcs[1]).toBeCloseTo(10.7 * scale);
    const edge = Number(d!.slice(1).split(",")[0]);
    expect(2 * edge).toBeCloseTo(10.7 * scale, 2);
  }
});

test("窄扇片在生长中保留弧面，单目录整环没有断口", () => {
  const sector = createSector(445);
  for (const grow of [0.05, 0.35, 0.7, 1]) {
    const slice = sector({ ...sample, depth: 4, a1: 0.004, grow });
    expect(slice.d).toContain("A");
    expect(slice.d).not.toMatch(/NaN|Infinity/);
    expect(slice.isVisible).toBe(false);
  }
  const full = sector({ ...sample, a1: Math.PI * 2, toRim: true });
  expect(full.d?.match(/A/g)).toHaveLength(4);
});

test("方格的目录标题和内边距在重排前后保持一致", () => {
  const parent = {
    name: "var", path: "/var", size: 10, isDir: true,
    children: [{ name: "log", path: "/var/log", size: 10 }],
  };
  const tiles = layoutTreemap({ name: "/", path: "/", size: 10, children: [parent] }, 800, 600);
  const [frame, child] = tiles;
  expect(child.x - frame.x).toBe(4);
  expect(child.y - frame.y).toBe(31);
  expect(child.w).toBe(792);
  expect(child.h).toBe(565);
  const clipped = boundTiles([frame, { ...child, x: 0, y: 0, w: 800, h: 600 }]);
  expect(clipped[1]).toEqual(child);
});

test("相邻方格留白 8px，小块生长时不会被留白和圆角挤没", () => {
  const box = { x: 0, y: 0, w: 120, h: 80 };
  const a = tileBounds(box, 1);
  const b = tileBounds({ ...box, x: box.w }, 1);
  expect(b.left - a.left - a.width).toBe(8);
  expect(a.borderRadius).toBe(10);
  const seed = tileBounds({ ...box, w: 5 }, 0.05);
  expect(seed.width).toBe(3);
  expect(seed.borderRadius).toBe(1.5);
});
