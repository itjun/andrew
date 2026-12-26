import { expect, test } from "bun:test";
import { buildRunLog, dailyBreakdown, filterByRange, rangeStart, startOfDay, summarize, toEntries } from "../src/react/lib/run-log-stats";

const minute = 60000;
const midnight = new Date(2026, 4, 20).getTime();
const sessions = [0, 1, 30, 90].map((days, i) => ({
  id: String(i), version: "1.0", startAt: midnight - days * 86400000 - minute,
  endAt: i ? midnight - days * 86400000 + 2 * minute : 0,
  lastSeenAt: 0, durationSec: 0, endReason: i === 1 ? "abnormal" : "normal",
}));

test("运行中仅累加当天时长，跨日、切换统计范围和异常退出与完整计算一致", () => {
  for (const range of ["7d", "30d", "all"] as const) {
    for (const now of [midnight - 1000, midnight, midnight + 1000, midnight + 30 * minute, midnight + 9 * 86400000]) {
      const log = buildRunLog(sessions, range, startOfDay(now));
      const { summary, extraMs, days } = log.at(now);
      const from = rangeStart(range, now);
      const entries = filterByRange(toEntries(sessions, now), from);
      expect(summary).toEqual(summarize(entries));
      expect(days.map(day => ({ ...day, totalMs: day.totalMs + (day.day === startOfDay(now) ? extraMs : 0) })))
        .toEqual(dailyBreakdown(entries, from));
    }
  }
});

test("空记录和已退出记录不累计时长", () => {
  for (const data of [[], sessions.slice(1)]) {
    const log = buildRunLog(data, "all", midnight);
    expect(log.current).toBeUndefined();
    expect(log.at(midnight + minute).extraMs).toBe(0);
  }
});
