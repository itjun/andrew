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
let isReadUnavailable = false;
let writing: Promise<void> | undefined;
let frame: Frame;
const notices: { state: string; incidentId?: string; stage?: string }[] = [];
const service: JavaRule = {
  host: "demo", name: "orders", key: "spring:orders", minimum: 2, grace: 15,
  shortage: true, offline: true, recover: true, restart: false, legacy: "old", cutover: 100,
};
mock.module("@/api", () => ({ api: {
  setThemeAppearance: async () => {},
  getNotifySubs: async () => {
    if (isReadUnavailable) throw new Error("回读失败");
    return saved.at(-1) ?? { fromDisk: false };
  },
  setNotifySubs: async (data: unknown) => {
    if (isFailing) throw new Error("disk");
    saved.push(data);
    if (writing) await writing;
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

test("Java 订阅和其他通知修改合并写入，保留其他主机和服务", async () => {
  settings.updateSettings({ hostAppNotifySubs: { demo: ["old"] }, javaSubscriptions: [] });
  const saving = settings.saveJavaSubscription(service);
  settings.updateSettings({ alertRepeatMinutes: 11, hostAppNotifySubs: { demo: ["old", "new"], extra: ["another"] } });
  await saving;
  await Bun.sleep(0);
  const merged = {
    hostAppNotifySubs: { demo: ["new"], extra: ["another"] }, javaSubscriptions: [service], alertRepeatMinutes: 11,
  };
  expect(settings.readSettings()).toMatchObject(merged);
  expect(saved.at(-1)).toMatchObject(merged);
});

test("并发修改同一 Java 订阅，不覆盖最新规则", async () => {
  settings.updateSettings({ hostAppNotifySubs: { demo: ["old"] }, javaSubscriptions: [] });
  const saving = settings.saveJavaSubscription(service);
  const latest = { ...service, minimum: 3 };
  settings.updateSettings({ alertRepeatMinutes: 21, javaSubscriptions: [latest] });
  await expect(saving).rejects.toThrow("通知设置已改变");
  expect(settings.readSettings().javaSubscriptions).toEqual([latest]);
  expect(saved.at(-1)).toMatchObject({
    hostAppNotifySubs: { demo: ["old"] }, javaSubscriptions: [latest], alertRepeatMinutes: 21,
  });
});

test("写入 Java 订阅时旧服务开关被重新启用，保留新选择", async () => {
  settings.updateSettings({ javaSubscriptions: [], hostAppNotifySubs: { demo: [] } });
  await Bun.sleep(0);
  const gate = Promise.withResolvers<void>();
  writing = gate.promise;
  const save = settings.saveJavaSubscription(service);
  expect(saved.at(-1)).toMatchObject({ javaSubscriptions: [service] });
  settings.updateSettings({ hostAppNotifySubs: { demo: ["old"] } });
  writing = undefined;
  gate.resolve();
  await expect(save).rejects.toThrow("通知设置已改变");
  expect(saved.at(-1)).toMatchObject({ javaSubscriptions: [], hostAppNotifySubs: { demo: ["old"] } });
  expect(settings.readSettings().hostAppNotifySubs.demo).toEqual(["old"]);
});

test("调整机柜和外观不会写通知文件，也不会打断正在保存的订阅", async () => {
  const count = saved.length;
  const saving = settings.saveJavaSubscription(service);
  settings.updateSettings({ hostHomeRacks: [{ id: "rack", name: "机柜", groups: ["dev"] }] });
  settings.updateSettings({ appearance: "dark" });
  await saving;
  expect(saved).toHaveLength(count + 1);
  expect(settings.readSettings()).toMatchObject({
    hostHomeRows: [["dev"]], appearance: "dark", javaSubscriptions: [service],
  });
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

test("Java 迁移响应和回读丢失，后续开关不恢复旧服务或丢失其他订阅", async () => {
  settings.updateSettings({ hostAppNotifySubs: { demo: ["old"] }, javaSubscriptions: [] });
  await Bun.sleep(0);
  const gate = Promise.withResolvers<void>();
  writing = gate.promise;
  const subscription = settings.saveJavaSubscription(service);
  isReadUnavailable = true;
  writing = undefined;
  gate.reject(new Error("响应超时"));
  await expect(subscription).rejects.toThrow("回读失败");
  expect(settings.readSettings().javaSubscriptions).toEqual([]);
  isReadUnavailable = false;
  settings.updateSettings({ hostAppNotifySubs: { demo: ["old", "extra"], web: ["api"] } });
  await Bun.sleep(0);
  const expected = { javaSubscriptions: [service], hostAppNotifySubs: { demo: ["extra"], web: ["api"] } };
  expect(settings.readSettings()).toMatchObject(expected);
  expect(saved.at(-1)).toMatchObject(expected);
  await settings.saveJavaSubscription(service, true);
});
