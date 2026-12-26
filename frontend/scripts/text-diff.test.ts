import { expect, test } from "bun:test";
import { diffContext, diffTextLines } from "../src/react/lib/text-diff";

test("单行变化保留上下文和两侧行号", () => {
  expect(diffTextLines("Host demo\n  Port 22\n  User root\n", "Host demo\n  Port 2222\n  User root\n")).toEqual([
    { kind: "same", text: "Host demo\n", beforeLine: 1, afterLine: 1 },
    { kind: "removed", text: "  Port 22\n", beforeLine: 2, afterLine: undefined },
    { kind: "added", text: "  Port 2222\n", beforeLine: undefined, afterLine: 2 },
    { kind: "same", text: "  User root\n", beforeLine: 3, afterLine: 3 },
  ]);
});

test.each([
  ["", ""], ["", "\n"], ["Host demo\n", ""], ["Host demo", "Host demo\n"],
  ["a\r\nb\r\n", "a\nb\n"], ["a\rb\r", "a\rb"], ["a\na\nb\n", "a\nb\na\n"],
  ["a\nb\nc\nd\n", "b\nc\nx\nd\ny\n"],
  ["old\n".repeat(1100), "new\n".repeat(1100)],
])("差异可以完整还原两份输入 %#", (before, after) => {
  const rows = diffTextLines(before, after);
  expect(rows.filter((row) => row.kind !== "added").map((row) => row.text).join("")).toBe(before);
  expect(rows.filter((row) => row.kind !== "removed").map((row) => row.text).join("")).toBe(after);
  expect(rows.some((row) => row.kind !== "same")).toBe(before !== after);
});

test("折叠长段相同内容，但保留差异及前后三行上下文", () => {
  const before = Array.from({ length: 50 }, (_, i) => `${i}\n`).join("");
  const context = diffContext(diffTextLines(before, before.replace("25\n", "changed\n")));
  expect(context[0]).toBe(22);
  expect(context.at(-1)).toBe(21);
  expect(context.filter((row) => typeof row !== "number")).toHaveLength(8);
});

test.each([999, 1000, 1200, 20_000])("%i 行只变首尾时，保留中间的相同行", count => {
  const lines = Array.from({ length: count }, (_, i) => i % 2 ? "  Port 22\r\n" : `Host box-${i}\r\n`);
  const after = [...lines];
  after[0] = "Host renamed\r\n";
  after[count - 1] = "  Port 2022";
  const rows = diffTextLines(lines.join(""), after.join(""));
  const changed = rows.filter(row => row.kind !== "same");
  expect(changed.map(row => row.kind)).toEqual(["removed", "added", "removed", "added"]);
  expect(changed[2].beforeLine).toBe(count);
  expect(changed[3].afterLine).toBe(count);
  expect(diffContext(rows)).toHaveLength(11);
});

test("长配置中部插入与删除后仍能对齐行号", () => {
  const left = Array.from({ length: 4000 }, (_, i) => `Host h${i}\n`);
  const right = [...left];
  right.splice(3900, 1);
  right.splice(3, 0, "Host before\n", "Host extra\n");
  const rows = diffTextLines(left.join(""), right.join(""));
  expect(rows.filter(row => row.kind === "same")).toHaveLength(3999);
  expect(rows.find(row => row.text === "Host h3899\n")).toMatchObject({ beforeLine: 3900, afterLine: 3902 });
  expect(rows.at(-1)).toMatchObject({ beforeLine: 4000, afterLine: 4001 });
});

test("整份替换中只剩零星公共行时，保留原始行号", () => {
  const before = Array.from({ length: 6000 }, (_, i) => `Host item-${i}\n`);
  const after = before.map((line, i) => i % 500 ? `Host new-${i}\n` : line);
  after.splice(1, 0, "  Port 2222\n");
  const rows = diffTextLines(before.join(""), after.join(""));
  const same = rows.filter(row => row.kind === "same");
  expect(same).toHaveLength(12);
  expect(same[1]).toEqual({ kind: "same", text: "Host item-500\n", beforeLine: 501, afterLine: 502 });
  expect(rows.at(-1)?.afterLine).toBe(6001);
});
