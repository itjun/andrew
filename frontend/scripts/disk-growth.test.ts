import { describe, expect, test } from "bun:test";
import {
  decorateTree,
  labelColor,
} from "../src/react/components/storage/sunburst-colors";
import {
  layoutSunburst,
  sunburstGeometry,
} from "../src/react/components/storage/sunburst-layout";
import { createSunburstMotion } from "../src/react/components/storage/sunburst-motion";
import {
  boundTiles,
  layoutTreemap,
} from "../src/react/components/storage/treemap-layout";
import { createTreemapMotion } from "../src/react/components/storage/treemap-motion";
import { compareTrees } from "../src/react/components/storage/disk-result";
import type { SunburstNode } from "../src/react/components/storage/sunburst-types";

function tree(): SunburstNode {
  return {
    name: "/",
    path: "/",
    size: 100,
    isDir: true,
    children: ["var", "usr"].map((name) => ({
      name,
      path: "/" + name,
      size: 50,
      isDir: true,
      children: [
        { name: "log", path: "/" + name + "/log", size: 30 },
        { name: "其余项", path: "", size: 20, isAggregate: true },
      ],
    })),
  };
}

describe("D4.3", () => {
  for (const isDark of [false, true]) {
    test(
      isDark ? "深色图例一致，调序不改色" : "浅色图例一致，调序不改色",
      () => {
        const ranks = new Map<string, number>();
        const root = decorateTree(tree(), isDark, ranks);
        const segs = layoutSunburst(root, sunburstGeometry(640)).slice(1);
        const tiles = layoutTreemap(root, 700, 500);
        expect(new Set(segs.map((s) => s.key)).size).toBe(segs.length);
        for (const seg of segs) {
          expect(tiles.find((t) => t.key === seg.key)?.color).toBe(seg.color);
        }
        const next = tree();
        next.children!.reverse();
        expect(decorateTree(next, isDark, ranks).children![1].color).toBe(
          root.children![0].color,
        );
      },
    );
  }
  test("父目录先出现，新快照不重新播放", () => {
    const root = decorateTree(tree(), false, new Map());
    const motion = createSunburstMotion(),
      boxes = createTreemapMotion();
    const targets = layoutSunburst(root, sunburstGeometry(720));
    const tiles = layoutTreemap(root, 720, 540);
    motion.setTarget(targets);
    boxes.setTarget(tiles);
    const seg = motion.step(0.045, false).drawn;
    const rect = boxes.step(0.045, null, false).drawn;
    expect(seg[0].grow).toBeGreaterThan(0);
    expect(seg.find((s) => s.depth === 2)!.grow).toBe(0);
    expect(rect[0].w).toBeLessThan(tiles[0].w);
    expect(rect.find((t) => t.depth === 2)!.alpha).toBe(0);
    for (let i = 0; i < 150; i++) {
      motion.step(0.02, false);
      boxes.step(0.02, null, false);
    }
    motion.setTarget(targets);
    boxes.setTarget(tiles);
    expect(motion.step(0.016, false).moving).toBe(false);
    expect(boxes.step(0.016, null, false).isMoving).toBe(false);
  });
  test("明暗块选择可读的文字，合并项不误报删除", () => {
    expect(labelColor("#fafafa")).toBe("#061223");
    expect(labelColor("#223344")).toBe("#fff");
    const after = tree();
    after.children![0].children = [];
    after.children![0].size = 44;
    expect(compareTrees(tree(), after)).toEqual([{ path: "/var", amount: -6 }]);
  });
});

test("方格重排不能盖住父目录标题或相邻目录", () => {
  const tiles = layoutTreemap(tree(), 700, 500);
  const parent = tiles.find((t) => t.path === "/var")!;
  const nested = tiles.find((t) => t.path === "/var/log")!;
  const [frame, child] = boundTiles([
    parent,
    { ...nested, x: -10, y: -10, w: 700, h: 500 },
  ]);
  expect(child.y).toBeGreaterThanOrEqual(frame.y + 29);
  expect(child.x + child.w).toBeLessThanOrEqual(frame.x + frame.w);
  expect(child.y + child.h).toBeLessThanOrEqual(frame.y + frame.h);
});

test("远程新分支及时长出，完成帧不重播已有图块", () => {
  const ranks = new Map<string, number>();
  const first = tree();
  first.children!.pop();
  const fan = createSunburstMotion();
  const grid = createTreemapMotion();
  const set = (root: SunburstNode) => {
    fan.setTarget(layoutSunburst(root, sunburstGeometry(720)));
    grid.setTarget(layoutTreemap(root, 720, 540));
  };
  set(decorateTree(first, false, ranks, "stream"));
  fan.step(0, true);
  grid.step(0, null, true);
  set(decorateTree(tree(), false, ranks, "stream"));
  for (let i = 0; i < 5; i++) {
    fan.step(0.016, false);
    grid.step(0.016, null, false);
  }
  const arcs = fan.step(0.016, false).drawn;
  const tiles = grid.step(0.016, null, false).drawn;
  expect(arcs.find((a) => a.path === "/var")!.grow).toBe(1);
  expect(arcs.find((a) => a.path === "/usr/log")!.grow).toBeGreaterThan(0);
  expect(tiles.find((a) => a.path === "/usr/log")!.alpha).toBeGreaterThan(0);
  const final = decorateTree(tree(), false, ranks, "settle");
  expect(final.children![1].children![0].delay).toBe(0);
  set(final);
  expect(
    fan.step(0.016, false).drawn.find((a) => a.path === "/var")!.grow,
  ).toBe(1);
  expect(
    grid.step(0.016, null, false).drawn.find((a) => a.path === "/var")!.alpha,
  ).toBe(1);
});
