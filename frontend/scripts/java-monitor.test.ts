import { expect, test } from "bun:test";
import type { Instance } from "../src/utils/componentMonitor";
import { evaluateJava, groupJava, javaRun, javaSeries, type Frame, type JavaRule, type JavaState } from "../src/utils/javaMonitor";

const rule: JavaRule = {
  host: "main", name: "orders", key: "spring:orders", minimum: 2, grace: 30,
  shortage: true, offline: true, recover: true, restart: true, legacy: "", cutover: 0,
};
const proc = (pid: number, start = "100") => ({ pid, start, key: rule.key, cpu: 3, rss: 1024 });
function frame(ts: number, ...pids: number[]): Frame {
  return { ts, bootId: "A", processes: pids.map((pid) => proc(pid)) };
}
const app = { name: "orders", javaKey: rule.key, component: "java", pid: 1, start: "100", entry: "/a/app.jar" } as Instance;

test("发布换 PID、路径、端口后仍按 Spring 名称归组，不合并同名普通 JAR", () => {
  const released = [{ ...app, pid: 42, entry: "/release/2/app.jar", ports: ["*:9101"] }, { ...app, pid: 43, ports: ["*:9102"] }];
  const jar = { ...app, name: "app.jar", javaKey: "entry:/opt/app.jar" };
  const groups = groupJava([...released, jar, { ...jar, pid: 2 }], [rule]);
  expect(groups).toHaveLength(3);
  expect(groups.find((g) => g.rule)?.rows).toEqual(released);
  expect(groupJava([], [rule])[0].rows).toHaveLength(0);
  expect(groupJava([], [])).toHaveLength(0);
  expect(groupJava([jar, { ...jar, pid: 2 }], [{ ...rule, key: jar.javaKey } as JavaRule])).toHaveLength(1);
});

function monitor(config = rule) {
  let previous: JavaState | undefined;
  return (sample: Frame) => {
    const result = evaluateJava(config, previous, sample);
    previous = result.state;
    return result.event;
  };
}

test("发布宽限、实例不足、全离线升级、恢复只通知一次", () => {
  const tick = monitor();
  expect(tick(frame(10, 10, 20))).toBeUndefined();
  expect(tick(frame(25, 10))).toBeUndefined();
  expect(tick(frame(40, 30, 40))).toBe("restart");
  expect(tick(frame(55, 30))).toBeUndefined();
  expect(tick(frame(70, 30))).toBeUndefined();
  expect(tick(frame(85, 30))).toBe("shortage");
  expect(tick(frame(100, 30))).toBeUndefined();
  expect(tick(frame(115))).toBe("offline");
  expect(tick(frame(130))).toBeUndefined();
  expect(tick(frame(145, 50))).toBeUndefined();
  expect(tick(frame(160, 50, 60))).toBe("recover");
  expect(tick(frame(175, 50, 60))).toBeUndefined();
});

test("采集失败、重复数据和断线不累计离线时间，恢复开关和最低数生效", () => {
  const tick = monitor({ ...rule, restart: false, recover: false, minimum: 1 });
  expect(tick(frame(10, 1))).toBeUndefined();
  expect(tick(frame(25))).toBeUndefined();
  expect(tick({ ...frame(40), error: "probe" })).toBeUndefined();
  expect(tick(frame(55))).toBeUndefined();
  expect(tick(frame(55))).toBeUndefined();
  expect(tick(frame(500))).toBeUndefined();
  expect(tick(frame(515))).toBeUndefined();
  expect(tick(frame(530))).toBe("offline");
  expect(tick(frame(545, 1))).toBeUndefined();
});

test("应用汇总保留空档，旧进程曲线按主机启动代次和进程启动时间切断", () => {
  const samples = [frame(10, 1, 2), frame(25), { ...frame(40), error: "unknown" },
    { ...frame(55), processes: [proc(1, "500")] }, { ...frame(70, 1), bootId: "B" }];
  expect(javaSeries(samples).map((p) => p.count)).toEqual([2, 0, null, 1, 1]);
  expect(javaSeries(samples).map((p) => p.cpu)).toEqual([6, null, null, 3, 3]);
  expect(javaSeries(samples, javaRun("A", proc(1))).map((p) => p.rss)).toEqual([1024, null, null, null, null]);
});
