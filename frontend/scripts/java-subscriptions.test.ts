import { expect, mock, test } from "bun:test";
import type { Frame, JavaRule } from "../src/utils/javaMonitor";

const style = { setProperty() {}, removeProperty() {} };
Object.assign(globalThis, {
  document: { documentElement: { style, dataset: {}, classList: { add() {}, remove() {}, contains: () => false } }, body: { style } },
  window: { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) },
  location: { pathname: "/" },
  localStorage: { getItem: () => null, setItem() {} },
});
const saved: unknown[] = [];
let isFailing = false;
let frame: Frame;
const notices: { state: string; incidentId?: string; stage?: string }[] = [];
const service: JavaRule = {
  host: "demo", name: "orders", key: "spring:orders", minimum: 2, grace: 15,
  shortage: true, offline: true, recover: true, restart: false, legacy: "old", cutover: 100,
};
mock.module("@/api", () => ({ api: {
  setThemeAppearance: async () => {},
  setNotifySubs: async (data: unknown) => {
    if (isFailing) throw new Error("disk");
    saved.push(data);
  },
  javaFrames: async () => [frame],
} }));
mock.module("../src/utils/alertNotify", () => ({
  notifyMessageFor: () => ({ title: "Java" }),
  appendAndNotifyDesktop: async (args: typeof notices[number]) => {
    notices.push(args);
    return "event" + notices.length;
  },
  sendWecomAlertOnce: async () => {},
  sendWecomRecover: async () => {},
}));
const settings = await import("../src/react/state/settings");
const { pollJavaAlerts } = await import("../src/utils/javaAlerts");

test("迁移一次写入，失败保留旧服务，重复提交和取消订阅均安全", async () => {
  settings.updateSettings({ hostAppNotifySubs: { demo: ["old", "another"] } });
  isFailing = true;
  await expect(settings.saveJavaSubscription(service)).rejects.toThrow("disk");
  expect(settings.readSettings().hostAppNotifySubs.demo).toEqual(["old", "another"]);
  expect(settings.readSettings().javaSubscriptions).toEqual([]);
  isFailing = false;
  const count = saved.length;
  const first = settings.saveJavaSubscription(service);
  await expect(settings.saveJavaSubscription(service)).rejects.toThrow("正在保存");
  await first;
  expect(saved).toHaveLength(count + 1);
  expect(settings.readSettings().hostAppNotifySubs.demo).toEqual(["another"]);
  expect(settings.readSettings().javaSubscriptions).toEqual([service]);
  await settings.saveJavaSubscription(service, true);
  expect(settings.readSettings().javaSubscriptions).toEqual([]);
  expect(settings.readSettings().hostAppNotifySubs.demo).toEqual(["another"]);
});

test("告警轮询不依赖旧服务，采集失败不误报，实例不足升级为全离线并配对恢复", async () => {
  settings.updateSettings({ hostAppNotifySubs: {}, javaSubscriptions: [service] });
  async function tick(ts: number, count: number, error = "") {
    frame = { ts, bootId: "A", error, processes: Array.from({ length: count }, (_, pid) => ({ key: service.key, pid: pid + 1, start: "10", rss: 123, cpu: 1 })) };
    await pollJavaAlerts(ts * 1000);
  }
  await tick(30, 2);
  await tick(45, 1);
  await tick(60, 0, "jps");
  await tick(75, 1);
  expect(notices).toHaveLength(0);
  await tick(90, 1);
  await tick(105, 1);
  await tick(120, 0);
  await tick(135, 0);
  await tick(150, 2);
  await tick(165, 2);
  expect(notices.map((n) => n.state)).toEqual(["down", "down", "up"]);
  expect(notices[1].stage).toBe("escalate");
  expect(notices[2].incidentId).toBe("event1");
  await settings.saveJavaSubscription(service, true);
  await tick(180, 0);
  await tick(195, 0);
  expect(notices).toHaveLength(3);
});
