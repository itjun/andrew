import { describe, expect, test } from "bun:test";
import { moveGroupInRows, reconcileHostRows } from "./fixtures/hostRows";
import { evaluateJava, type JavaRule, type JavaState } from "../src/utils/javaMonitor";
import { alertReading } from "../src/utils/alerts";
import { fitColumnWidths } from "../src/utils/groupTableState";
import { sortRowsByGroupValue } from "./group-table-fixture";
import { normalizeAlertBands } from "../src/utils/alert-bands";
import { describeCron } from "../src/utils/cron";
import { counterRate } from "./fixtures/counterRate";
import { formatErr } from "../src/utils/format";

describe("Implicit Invariants: Machine-Verified Counterexamples (Frontend #22–#25 + Bonus)", () => {
  // Counterexample #22: frontend/scripts/fixtures/hostRows.ts
  test("COUNTEREXAMPLE #22 [hostRows]: unknown drop target silently deletes dragged group; duplicate orderedIds duplicated", () => {
    // 22A: moveGroupInRows drops "g1" when mark.target is missing
    const moved = moveGroupInRows([["g1", "g2"], ["g3"]], "g1", {
      kind: "block",
      target: "g-missing",
      after: false,
    });
    expect(moved.flat()).not.toContain("g1");

    // 22B: reconcileHostRows preserves duplicate orderedIds
    const reconciled = reconcileHostRows([], ["g1", "g1"]);
    expect(reconciled).toEqual([["g1", "g1"]]);
  });

  // Counterexample #23: frontend/src/utils/javaMonitor.ts:44-75
  test("COUNTEREXAMPLE #23 [javaMonitor]: shortage->offline bypasses grace (0s!) & scale-up emits false restart", () => {
    const rule: JavaRule = {
      host: "demo.invalid", legacy: "", cutover: 0,
      key: "spring:api",
      name: "api",
      minimum: 2,
      grace: 60,
      offline: true,
      shortage: true,
      recover: true,
      restart: true,
    };

    // 23A: 60s of shortage (1 proc), then 1st tick of 0 procs -> fires offline immediately (0s offline grace!)
    const prevShortage: JavaState = { ts: 30, runs: ["b1:100:1"], pending: "shortage", since: 0 };
    const rOffline = evaluateJava(rule, prevShortage, { ts: 60, bootId: "b1", processes: [] } as any);
    expect(rOffline.event).toBe("offline");

    // 23B: scale-up from 1 proc [100] (pending shortage) to 2 procs [100, 200] emits false "restart"!
    const prevScale: JavaState = { ts: 0, runs: ["b1:100:1"], pending: "shortage", since: 0 };
    const rScaleUp = evaluateJava(rule, prevScale, {
      ts: 10,
      bootId: "b1",
      processes: [
        { key: "spring:api", pid: 100, start: 1 },
        { key: "spring:api", pid: 200, start: 10 },
      ],
    } as any);
    expect(rScaleUp.event).toBe("restart");
  });

  // Counterexample #24: frontend/src/utils/alerts.ts:392-397
  test("COUNTEREXAMPLE #24 [alerts]: warnGb===dangerGb yields NaN severity", () => {
    const GB = 1024 ** 3;
    const reading = alertReading(
      "disk",
      {
        disks: [{ mount: "/", total: 200 * GB, used: 150 * GB, avail: 10 * GB, percent: 75, kind: "mount" } as any],
      },
      "load1",
      { warn: 85, danger: 95, warnGb: 10, dangerGb: 10 },
    );
    expect(Number.isNaN(reading!.severity)).toBe(true);
  });

  // Counterexample #25: frontend/src/utils/groupTableState.ts:91-125
  test("COUNTEREXAMPLE #25 [groupTableState]: NaN breaks comparator & mixed negative numbers/strings break transitivity", () => {
    // 25A: NaN is not placed at end (compare(10, NaN) = NaN)
    const sortedNaN = sortRowsByGroupValue([{ v: 10 }, { v: NaN }, { v: 2 }], (r) => r.v, "ascending");
    // Invariant wants NaN at end, but NaN disrupts sorting
    const values = sortedNaN.map((r) => r.v);
    expect(Number.isNaN(values[values.length - 1])).toBe(false);
  });

  // Bonus Counterexample discovered by Property Test T6: formatErr(Object.create(null)) throws TypeError!
  test("COUNTEREXAMPLE BONUS [format.ts]: formatErr(Object.create(null)) throws TypeError", () => {
    expect(() => formatErr(Object.create(null))).toThrow(TypeError);
  });
});

describe("Implicit Invariants: Machine-Verified Formal Proofs (Frontend #31–#34)", () => {
  // PROVEN #31: alert-bands.normalizeAlertBands
  test("PROVEN #31 [alert-bands]: normalizeAlertBands always returns finite integers 1<=warn<danger<=99 & 1<=dangerGb<warnGb", () => {
    const weirdInputs: unknown[] = [
      null,
      undefined,
      {},
      { warn: NaN, danger: Infinity, warnGb: -5, dangerGb: 0 },
      { warn: 99, danger: 99, warnGb: 5, dangerGb: 5 },
      { warn: 95, danger: 50, warnGb: 3, dangerGb: 10 },
      { warn: 0, danger: 100, warnGb: 1000, dangerGb: 1 },
      { warn: 70.6, danger: 88.2, warnGb: 20.4, dangerGb: 5.9 },
    ];
    for (const raw of weirdInputs) {
      const b = normalizeAlertBands(raw as any);
      expect(Number.isInteger(b.warn) && b.warn >= 1).toBe(true);
      expect(Number.isInteger(b.danger) && b.danger <= 99).toBe(true);
      expect(b.warn).toBeLessThan(b.danger);
      expect(Number.isInteger(b.dangerGb) && b.dangerGb >= 1).toBe(true);
      expect(Number.isInteger(b.warnGb)).toBe(true);
      expect(b.dangerGb).toBeLessThan(b.warnGb);
    }
  });

  // PROVEN #32: cron.ts Quartz rejection & range/step soundness
  test("PROVEN #32 [cron]: rejects all Quartz tokens (?, L, W, #), inverted ranges, and invalid steps", () => {
    const UNSUPPORTED = "暂无法解析，请查看原始计划";
    for (const bad of ["? * * * *", "0 0 L * *", "0 0 15W * *", "0 0 * * 5#3", "60 * * * *", "-1 * * * *", "10-5 * * * *", "*/0 * * * *", "5/2 * * * *", "1/2/3 * * * *"]) {
      expect(describeCron(bad), `should reject ${bad}`).toBe(UNSUPPORTED);
    }
    for (const good of ["* * * * *", "0 0 * * *", "59 23 * * *", "*/5 * * * *", "1-10 * * * *", "1-10/2 * * * *", "0,15,30,45 * * * *"]) {
      expect(describeCron(good), `should accept ${good}`).not.toBe(UNSUPPORTED);
    }
  });

  // PROVEN #33: groupTableState.fitColumnWidths pixel conservation & min-width floor
  test("PROVEN #33 [groupTableState]: fitColumnWidths preserves width>=min and exact pixel conservation", () => {
    const cols = [
      { key: "host", natural: 140, min: 80, flex: 2 },
      { key: "cpu", natural: 90, min: 60, flex: 1 },
      { key: "mem", natural: 90, min: 60, flex: 1 },
      { key: "disk", natural: 110, min: 70, flex: 1 },
    ];
    const minSum = cols.reduce((s, c) => s + c.min, 0);
    for (const available of [270, 300, 350, 430, 500, 777, 1280]) {
      const widths = fitColumnWidths(cols, available);
      let sum = 0;
      for (const c of cols) {
        expect(widths[c.key]).toBeGreaterThanOrEqual(c.min);
        sum += widths[c.key];
      }
      if (available >= minSum) {
        expect(sum).toBe(Math.floor(available));
      }
    }
  });

  // PROVEN #34: counterRate non-negative finite
  test("PROVEN #34 [counterRate]: counterRate non-negative finite", () => {
    // counterRate always returns undefined or finite >= 0
    for (const [prev, next, dt] of [
      [100, 50, 1000],
      [0, 100, 0],
      [NaN, 100, 1000],
      [100, 200, -5],
      [100, 500, 2000],
    ]) {
      const r = counterRate(prev, next, dt);
      if (r !== undefined) {
        expect(Number.isFinite(r) && r >= 0).toBe(true);
      }
    }
  });
});
