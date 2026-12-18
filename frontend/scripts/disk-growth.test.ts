import { describe, expect, test } from "bun:test";
import {
  decorateTree,
  fillColor,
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
import { compareTrees, remoteDiskMotion } from "../src/react/components/storage/disk-result";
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
  test("麦芽黄的暖色排行在扇形、方格和目录列表中保持一致", () => {
    const sample = tree();
    for (const branch of sample.children!) {
      branch.children = ["log", "lib", "cache"].map((name, i) => ({
        name,
        path: branch.path + "/" + name,
        size: [25, 15, 10][i],
      }));
    }
    const ranks = new Map<string, number>();
    for (const isDark of [false, true]) {
      const root = decorateTree(sample, isDark, ranks, "stream", "malt");
      const [first, second] = root.children!;
      expect(first.color).toBe("#eb694f");
      expect(second.color).toBe("#467a72");
      expect(first.children!.map((n) => n.color)).toEqual([
        "#fa9270", "#efa446", "#d88970",
      ]);
      expect(second.children!.map((n) => n.color)).toEqual([
        "#76aaa2", "#7bad82", "#91b6b9",
      ]);
      const segments = layoutSunburst(root, sunburstGeometry(760));
      const tiles = layoutTreemap(root, 960, 640);
      for (const node of [first, second, ...first.children!, ...second.children!]) {
        expect(segments.find((s) => s.path === node.path)?.color).toBe(node.color);
        expect(tiles.find((t) => t.path === node.path)?.color).toBe(node.color);
      }
    }
    sample.children!.reverse();
    const classic = decorateTree(sample, false, ranks);
    expect(classic.children![1].color).toBe("#3978e6");
    const settled = decorateTree(sample, false, ranks, "settle", "malt");
    expect(settled.children![1].color).toBe("#eb694f");
    expect(settled.children![1].children![0].color).toBe("#fa9270");
  });

  test("暖色排行仅淡化方格父目录，文字跟随底色", () => {
    expect(fillColor("#eb694f", "malt", true)).toBe("#fbded8");
    expect(fillColor("#467a72", "malt", true)).toBe("#d6e2e0");
    expect(labelColor("#467a72", "malt", true)).toBe("#173058");
    expect(fillColor("#fa9270", "malt", false)).toBe("#fa9270");
    expect(labelColor("#eb694f", "malt")).toBe("#102949");
    expect(labelColor("#467a72", "malt")).toBe("#fff");
    expect(fillColor("#3978e6", "classic", true)).toBe("#3978e6");
  });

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

for (const theme of ["classic", "malt"] as const) {
  test(`本机 ${theme} 重新扫描按层生长，增量和完成帧保留已有分支`, () => {
    const ranks = new Map<string, number>();
    const previous = decorateTree(tree(), false, ranks, "standard", theme);
    const fan = createSunburstMotion();
    const grid = createTreemapMotion();
    function update(sample: SunburstNode) {
      const live = decorateTree(sample, false, ranks, "standard", theme);
      fan.setTarget(layoutSunburst(live, sunburstGeometry(720)));
      grid.setTarget(layoutTreemap(live, 720, 540));
    }
    function step(dt: number) {
      return {
        arcs: fan.step(dt, false).drawn,
        tiles: grid.step(dt, null, false).drawn,
      };
    }
    const first = tree();
    first.children!.pop();
    first.size = 50;
    update(first);
    const start = step(0.05);
    expect(start.arcs.find((a) => a.path === "/var")!.grow).toBeGreaterThan(0);
    expect(start.arcs.find((a) => a.path === "/var/log")!.grow).toBe(0);
    expect(start.tiles.find((t) => t.path === "/var/log")!.alpha).toBe(0);
    for (let i = 0; i < 60; i++) step(0.02);

    update(tree());
    for (let i = 0; i < 8; i++) step(0.02);
    const expanding = step(0.02);
    const arc = expanding.arcs.find((a) => a.path === "/usr")!;
    const tile = expanding.tiles.find((t) => t.path === "/usr")!;
    expect(arc.grow).toBeGreaterThan(0);
    expect(arc.grow).toBeLessThan(1);
    expect(tile.alpha).toBeGreaterThan(0);
    expect(tile.alpha).toBeLessThan(1);
    expect(arc.color).toBe(previous.children![1].color);
    expect(tile.color).toBe(arc.color);
    update(tree());
    const end = step(0.016);
    expect(end.arcs.find((a) => a.path === "/var")!.grow).toBe(1);
    expect(end.tiles.find((t) => t.path === "/var")!.alpha).toBeCloseTo(1);
    expect(end.arcs.find((a) => a.path === "/usr")!.grow).toBeGreaterThan(arc.grow);
    expect(end.tiles.find((t) => t.path === "/usr")!.alpha).toBeGreaterThan(tile.alpha);
  });
}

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

test("远程重扫只收到完整树时逐层展开，回退和再次显示不重播", () => {
  const mode = remoteDiskMotion("next", "old", false, false);
  expect(mode).toBe("standard");
  expect(remoteDiskMotion("next", "next", false, false)).toBe("settle");
  expect(remoteDiskMotion("old", "next", false, true)).toBe("settle");
  for (const theme of ["classic", "malt"] as const) {
    const ranks = new Map<string, number>();
    const root = decorateTree(tree(), false, ranks, mode, theme);
    const fan = createSunburstMotion();
    const grid = createTreemapMotion();
    fan.setTarget(layoutSunburst(root, sunburstGeometry(720)));
    grid.setTarget(layoutTreemap(root, 720, 540));
    const arcs = fan.step(0.05, false).drawn;
    const tiles = grid.step(0.05, null, false).drawn;
    const color = theme === "classic" ? "#3978e6" : "#eb694f";
    expect(arcs[0].color).toBe(color);
    expect(tiles[0].color).toBe(color);
    expect(arcs[0].grow).toBeGreaterThan(0);
    expect(tiles[0].alpha).toBeGreaterThan(0);
    expect(arcs.find((a) => a.path === "/var/log")!.grow).toBe(0);
    expect(tiles.find((t) => t.path === "/var/log")!.alpha).toBe(0);
  }
});

test("远程新分支及时长出，完成帧不重播已有图块", () => {
  expect(remoteDiskMotion("next", "old", true, false)).toBe("stream");
  expect(remoteDiskMotion("next", "next", true, false)).toBe("stream");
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
