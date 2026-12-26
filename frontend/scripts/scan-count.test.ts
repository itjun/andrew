import { expect, test } from "bun:test";
import { formatBytesSI, formatScanCount } from "../src/utils/format";

test("扫描状态栏以十进制显示文件总数和磁盘容量", () => {
  expect(formatScanCount(12)).toBe("12");
  expect(formatScanCount(999)).toBe("999");
  expect(formatScanCount(1_000)).toBe("1k");
  expect(formatScanCount(321_000)).toBe("321k");
  expect(formatScanCount(2_730_000)).toBe("2.73M");
  expect(formatBytesSI(146_000_000_000)).toBe("146 GB");
});

test("缺失或无效计数不显示负值和 NaN", () => {
  for (const count of [0, -1, NaN, Infinity]) expect(formatScanCount(count)).toBe("0");
});
