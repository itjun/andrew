import { expect, test } from "bun:test";
import {
  highlightLineBodies,
  plainLineBodies,
} from "../src/utils/codeLineBodies";
import { splitTextLines } from "../src/utils/format";
import { plainCodeLines } from "../src/utils/plainCode";

function measureFirstPaintBodies(
  text: string,
  path: string,
  visibleLines: number,
): {
  plainMs: number;
  fullHighlightMs: number;
  plainBodies: number;
  fullBodies: number;
} {
  const lines = splitTextLines(text);
  const slice = lines.slice(0, Math.min(visibleLines, lines.length)).join("\n");
  const t0 = performance.now();
  const plainBodies = plainLineBodies(slice);
  const t1 = performance.now();
  const fullBodies = highlightLineBodies(text, path);
  const t2 = performance.now();
  return {
    plainMs: t1 - t0,
    fullHighlightMs: t2 - t1,
    plainBodies: plainBodies.length,
    fullBodies: fullBodies.length,
  };
}

function makeTs(lines: number, cols = 80): string {
  const row = `const x = 1; // ${"a".repeat(Math.max(0, cols - 20))}\n`;
  return row.repeat(lines);
}

test("plainCodeLines marks hash comments", () => {
  const bodies = plainCodeLines("a\nb\n# c");
  expect(bodies.length).toBe(3);
  expect(bodies[0]).toContain("a");
  expect(bodies[2]).toContain("raw-comment");
});

test("first-paint path is ≫10× faster than full highlight for 5000 lines", () => {
  const text = makeTs(5000);
  const visible = 63; // 480px 视口，另计上下各 20 行缓冲
  const sample = measureFirstPaintBodies(text, "bench.ts", visible);
  expect(sample.plainBodies).toBeGreaterThan(0);
  expect(sample.fullBodies).toBeGreaterThanOrEqual(5000);
  expect(sample.fullHighlightMs).toBeGreaterThan(sample.plainMs * 10);
  expect(sample.plainMs).toBeLessThan(50);
});

test("plainLineBodies length matches lines", () => {
  const text = makeTs(100);
  expect(plainLineBodies(text).length).toBeGreaterThanOrEqual(100);
});
