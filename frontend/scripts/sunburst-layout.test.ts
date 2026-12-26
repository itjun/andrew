import { describe, expect, test } from "bun:test";
import { decorateTree } from "../src/react/components/storage/sunburst-colors";
import { layoutSunburst, sunburstGeometry } from "../src/react/components/storage/sunburst-layout";
import { createSector } from "../src/react/components/storage/sunburst-sector";
import type { SunburstNode } from "../src/react/components/storage/sunburst-types";

describe("layoutSunburst", () => {
  test("builds rings and free slice", () => {
    const root: SunburstNode = {
      name: "root",
      path: "/",
      size: 100,
      isDir: true,
      children: [
        { name: "a", path: "/a", size: 60, isDir: true, children: [{ name: "x", path: "/a/x", size: 40, isDir: false }] },
        { name: "b", path: "/b", size: 40, isDir: true },
      ],
    };
    const geo = sunburstGeometry(360, 4);
    const segs = layoutSunburst(root, geo, 4, 20);
    expect(segs.some((s) => s.kind === "free")).toBe(true);
    expect(segs.some((s) => s.path === "/a")).toBe(true);
    expect(segs.some((s) => s.depth >= 2)).toBe(true);
  });

  test("free space occupies only the remaining angle and has no directory path", () => {
    const root: SunburstNode = {
      name: "root",
      path: "/",
      size: 20,
      isDir: true,
      children: [{ name: "a", path: "/a", size: 20, isDir: true }],
    };
    const geo = sunburstGeometry(1000, 4);
    const segs = layoutSunburst(root, geo, 4, 80);
    const free = segs.find((s) => s.kind === "free");
    expect(free).toBeTruthy();

    expect(free!.a0).toBeCloseTo(segs.find((s) => s.path === "/a")!.a1);
    expect(free!.a1 - free!.a0).toBeCloseTo(Math.PI * 2 * 0.8);
    expect(free!.path).toBe("");
  });

  test("leaf sectors reach the outer rim so the disk stays round", () => {
    const root: SunburstNode = {
      name: "root",
      path: "/",
      size: 100,
      isDir: true,
      children: [
        {
          name: "a",
          path: "/a",
          size: 60,
          isDir: true,
          children: [{ name: "x", path: "/a/x", size: 60, isDir: false }],
        },
        { name: "b", path: "/b", size: 40, isDir: true },
      ],
    };
    const geo = sunburstGeometry(1000, 4);
    const segs = layoutSunburst(root, geo, 4, 0);
    const a = segs.find((s) => s.path === "/a");
    const b = segs.find((s) => s.path === "/b");
    const x = segs.find((s) => s.path === "/a/x");
    expect(a?.toRim).toBe(false);
    expect(b?.toRim).toBe(true);
    expect(x?.toRim).toBe(true);

    const sector = createSector(445);
    for (const seg of [a!, b!, x!]) {
      const { d } = sector({ ...seg, grow: 1, alpha: 1 });
      const radii = Array.from(d!.matchAll(/A([\d.]+),/g), (m) => Number(m[1]));
      expect(Math.max(...radii)).toBeCloseTo(445 * (seg === a ? 0.54 : 1) - 10.7 / 2);
      expect(radii[4]).toBeCloseTo(445 * (seg === x ? 0.54 : 0.32) + 10.7 / 2);
    }
  });

  test("zero freeBytes keeps used directories at full circle span", () => {
    const root: SunburstNode = {
      name: "root",
      path: "/",
      size: 100,
      isDir: true,
      children: [
        { name: "a", path: "/a", size: 60, isDir: true },
        { name: "b", path: "/b", size: 40, isDir: true },
      ],
    };
    const geo = sunburstGeometry(1000, 4);
    const segs = layoutSunburst(root, geo, 4, 0);
    expect(segs.some((s) => s.kind === "free")).toBe(false);
    const depth1 = segs.filter((s) => s.depth === 1 && s.kind === "node");
    const span = depth1.reduce((sum, s) => sum + (s.a1 - s.a0), 0);
    expect(span).toBeCloseTo(Math.PI * 2, 5);
  });

  test("explicit zero ignores freeBytes stored on the local root", () => {
    const root: SunburstNode = {
      name: "本机",
      path: "",
      size: 100,
      freeBytes: 80,
      isDir: true,
      children: [
        { name: "a", path: "/a", size: 60, isDir: true },
        { name: "b", path: "/b", size: 40, isDir: true },
      ],
    };
    const geo = sunburstGeometry(1000, 4);
    const off = layoutSunburst(root, geo, 4, 0);
    expect(off.some((s) => s.kind === "free")).toBe(false);
    const on = layoutSunburst(root, geo, 4, 80);
    const free = on.find((s) => s.kind === "free");
    expect(free).toBeTruthy();
    expect(free!.a1 - free!.a0).toBeCloseTo(Math.PI * 2 * (80 / 180), 5);
  });

  test("side list colors align with depth-1 sunburst slices when freeBytes > 0", () => {
    const root: SunburstNode = {
      name: "/",
      path: "/",
      size: 20,
      isDir: true,
      children: [
        { name: "root", path: "/root", size: 15, isDir: true },
        { name: "tmp", path: "/tmp", size: 5, isDir: true },
      ],
    };
    const geo = sunburstGeometry(1000, 4);
    const decorated = decorateTree(root, true, new Map(), "settle", "malt");
    const segs = layoutSunburst(decorated, geo, 4, 80);
    for (const row of decorated.children!) {
      const seg = segs.find((s) => s.path === row.path);
      expect(seg).toBeTruthy();
      expect(row.color).toBe(seg!.color);
    }
  });
});
