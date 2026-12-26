import assert from "node:assert/strict";
import { formatBytes, formatDurationLong, formatScaledBytes, pickByteScale, splitTextLines } from "../src/utils/format.ts";

assert.strictEqual(formatBytes(0), "0 B");
assert.match(formatBytes(1024), /KB/);
assert.strictEqual(formatDurationLong(30), "30秒");
assert.strictEqual(formatDurationLong(120), "2分钟 0秒");
assert.strictEqual(formatDurationLong(0), "—");

// pickByteScale：Y 轴按最大值自动换单位（截图堆 ~1.8e9 → GB）
assert.deepStrictEqual(pickByteScale(0), { unit: "B", divisor: 1 });
assert.deepStrictEqual(pickByteScale(500), { unit: "B", divisor: 1 });
assert.strictEqual(pickByteScale(1024).unit, "KB");
assert.strictEqual(pickByteScale(1024 * 512).unit, "KB");
assert.strictEqual(pickByteScale(1024 * 1024).unit, "MB");
assert.strictEqual(pickByteScale(500 * 1024 * 1024).unit, "MB");
assert.strictEqual(pickByteScale(1.8e9).unit, "GB");
assert.strictEqual(pickByteScale(12e9).unit, "GB");
assert.strictEqual(pickByteScale(1024 ** 4).unit, "TB");
assert.strictEqual(formatScaledBytes(0, 1024 ** 3), "0");
assert.strictEqual(formatScaledBytes(1.8e9, 1024 ** 3), "1.7");
assert.strictEqual(formatScaledBytes(12e9, 1024 ** 3), "11.2");
assert.strictEqual(formatScaledBytes(512 * 1024, 1024), "512");

// 编码和换行检测由 internal/filetext 处理，前端按实际内容保留空行。
assert.deepStrictEqual(splitTextLines("a\rb\rc"), ["a", "b", "c"]);
assert.deepStrictEqual(splitTextLines("a\r\nb\nc"), ["a", "b", "c"]);
assert.deepStrictEqual(splitTextLines(""), [""]);
assert.deepStrictEqual(splitTextLines("a\nb"), ["a", "b"]);
assert.deepStrictEqual(splitTextLines("a\r\nb\r\n"), ["a", "b", ""]);

console.log("OK: format helpers unit tests passed");
