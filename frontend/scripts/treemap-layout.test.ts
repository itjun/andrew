import { describe, expect, test } from "bun:test";
import { decorateTree } from "../src/react/components/storage/sunburst-colors";
import { layoutTreemap, squarify } from "../src/react/components/storage/treemap-layout";
import type { SunburstNode } from "../src/react/components/storage/sunburst-types";

describe("squarify", () => {
  test("fills the rect", () => {
    const rect = { x: 0, y: 0, w: 600, h: 400 };
    const areas = [96000, 72000, 48000, 12000, 12000];
    const rects = squarify(areas, rect);
    expect(rects).toHaveLength(areas.length);
    const total = rects.reduce((sum, item) => sum + item.w * item.h, 0);
    expect(Math.abs(total - 240000)).toBeLessThan(1);
    rects.forEach((item, index) => {
      expect(Math.abs(item.w * item.h - areas[index])).toBeLessThan(1);
      expect(item.x).toBeGreaterThanOrEqual(-0.01);
      expect(item.y).toBeGreaterThanOrEqual(-0.01);
      expect(item.x + item.w).toBeLessThanOrEqual(rect.w + 0.01);
      expect(item.y + item.h).toBeLessThanOrEqual(rect.h + 0.01);
    });
  });
});

describe("layoutTreemap", () => {
  test("nests a directory and keeps depth-1 colors aligned with the side list", () => {
    const root: SunburstNode = {
      name: "root",
      path: "/",
      size: 100,
      isDir: true,
      children: [
        {
          name: "a",
          path: "/a",
          size: 80,
          isDir: true,
          children: [{ name: "x", path: "/a/x", size: 80, isDir: false }],
        },
        { name: "b", path: "/b", size: 20, isDir: true },
      ],
    };
    const decorated = decorateTree(root, true, new Map(), "settle", "malt");
    const tiles = layoutTreemap(decorated, 800, 600, 4, 0);
    expect(tiles.some((tile) => tile.path === "/a" && tile.isNested)).toBe(true);
    expect(tiles.some((tile) => tile.path === "/a/x" && tile.depth >= 2)).toBe(true);
    for (const row of decorated.children!) {
      const tile = tiles.find((item) => item.depth === 1 && item.path === row.path);
      expect(tile?.color).toBe(row.color);
    }
    const nested = tiles.find((tile) => tile.path === "/a/x")!;
    const parent = tiles.find((tile) => tile.path === "/a")!;
    expect(nested.parentKey).toBe(parent.key);
    expect(nested.x).toBeGreaterThanOrEqual(parent.x);
    expect(nested.y).toBeGreaterThan(parent.y);
    expect(nested.x + nested.w).toBeLessThanOrEqual(parent.x + parent.w);
    expect(nested.y + nested.h).toBeLessThanOrEqual(parent.y + parent.h);
  });

  test("puts free space on the side of the root", () => {
    const root: SunburstNode = {
      name: "disk",
      path: "/",
      size: 100,
      isDir: true,
      children: [{ name: "a", path: "/a", size: 100, isDir: true }],
    };
    const tiles = layoutTreemap(root, 900, 400, 4, 50);
    const free = tiles.find((tile) => tile.kind === "free");
    expect(free).toBeTruthy();
    expect(free!.x).toBeGreaterThan(500);
    expect(free!.w).toBeGreaterThan(250);
    expect(free!.w).toBeLessThan(350);
  });

  test("explicit zero ignores freeBytes stored on the local root", () => {
    const root: SunburstNode = {
      name: "本机",
      path: "",
      size: 100,
      freeBytes: 80,
      isDir: true,
      children: [{ name: "a", path: "/a", size: 100, isDir: true }],
    };
    const off = layoutTreemap(root, 900, 400, 4, 0);
    expect(off.some((tile) => tile.kind === "free")).toBe(false);
    const on = layoutTreemap(root, 900, 400, 4, 80);
    expect(on.some((tile) => tile.kind === "free")).toBe(true);
  });

  test("folds the tiny tail into one group", () => {
    const children: SunburstNode[] = [{ name: "big", path: "/big", size: 99500, isDir: true }];
    for (let i = 0; i < 50; i++) {
      children.push({ name: `f${i}`, path: `/f${i}`, size: 10, isDir: false });
    }
    const root: SunburstNode = { name: "root", path: "/", size: 100000, isDir: true, children };
    const tiles = layoutTreemap(root, 600, 400, 4, 0);
    const groups = tiles.filter((tile) => tile.kind === "group");
    expect(groups).toHaveLength(1);
    expect(groups[0].name).toBe("其余 50 项");
    expect(groups[0].w).toBeGreaterThan(1);
    expect(tiles.some((tile) => tile.path === "/f0")).toBe(false);
    expect(tiles.some((tile) => tile.path === "/big")).toBe(true);
  });
});
