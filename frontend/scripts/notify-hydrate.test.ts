import { beforeEach, expect, mock, test } from "bun:test";

const values = new Map<string, string>();
const storage = {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => {
    values.set(key, value);
  },
  removeItem: (key: string) => {
    values.delete(key);
  },
};
Object.assign(globalThis, {
  document: {
    documentElement: {
      dataset: {},
      style: { setProperty: () => {}, removeProperty: () => {}, background: "" },
      classList: { add: () => {}, remove: () => {}, contains: () => false },
    },
    body: { style: { fontFamily: "", fontSize: "" } },
  },
  window: {
    matchMedia: () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  },
  localStorage: storage,
});

let disk: {
  fromDisk: boolean;
  notifyEnabled: boolean;
  wecomWebhook: string;
  systemNotifyEnabled: boolean;
  inAppNotifyEnabled: boolean;
  alertContentKinds: string[];
  notifyRecoverEnabled: boolean;
  alertLevels: Record<string, string[]>;
  alertSustain: number;
  alertRepeatMinutes: number;
  alertLoadWindow: string;
  notifyContentFields: string[];
  hostResourceNotifySubs: Record<string, string[]>;
  hostAppNotifySubs: Record<string, string[]>;
  certKindMigrated: boolean;
} = {
  fromDisk: false,
  notifyEnabled: false,
  wecomWebhook: "",
  systemNotifyEnabled: true,
  inAppNotifyEnabled: true,
  alertContentKinds: ["cpu"],
  notifyRecoverEnabled: true,
  alertLevels: { cpu: ["danger"] },
  alertSustain: 1,
  alertRepeatMinutes: 0,
  alertLoadWindow: "load1",
  notifyContentFields: ["hostName"],
  hostResourceNotifySubs: {},
  hostAppNotifySubs: {},
  certKindMigrated: true,
};
const writes: unknown[] = [];
let pending: Promise<void> | undefined;
let isReadUnavailable = false;
const tested: string[] = [];

mock.module("@/api", () => ({
  api: {
    setThemeAppearance: async () => {},
    getNotifySubs: async () => {
      if (isReadUnavailable) throw new Error("读取暂不可用");
      return { ...disk };
    },
    testWecomWebhook: async (url: string) => { tested.push(url); },
    setNotifySubs: async (payload: unknown) => {
      writes.push(payload);
      if (pending) await pending;
    },
  },
}));

const settings = await import("../src/react/state/settings");

beforeEach(() => {
  values.clear();
  isReadUnavailable = false;
  tested.length = 0;
  pending = undefined;
  settings.useNotifySave.setState({ writeError: undefined, webhookError: undefined });
  writes.length = 0;
  disk = {
    fromDisk: false,
    notifyEnabled: false,
    wecomWebhook: "",
    systemNotifyEnabled: true,
    inAppNotifyEnabled: true,
    alertContentKinds: ["cpu"],
    notifyRecoverEnabled: true,
    alertLevels: { cpu: ["danger"] },
    alertSustain: 1,
    alertRepeatMinutes: 0,
    alertLoadWindow: "load1",
    notifyContentFields: ["hostName"],
    hostResourceNotifySubs: {},
    hostAppNotifySubs: {},
    certKindMigrated: true,
  };
  settings.updateSettings({
    notifyEnabled: false,
    wecomWebhook: "",
  });
  writes.length = 0;
});

test("fromDisk 回灌企微地址到 settings 与 localStorage，不回写磁盘", async () => {
  disk = {
    ...disk,
    fromDisk: true,
    notifyEnabled: true,
    wecomWebhook: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=restored",
    hostResourceNotifySubs: { "web-01": ["cpu"] },
  };
  await settings.hydrateNotifySettings();
  expect(settings.readSettings().notifyEnabled).toBe(true);
  expect(settings.readSettings().wecomWebhook).toContain("key=restored");
  expect(settings.readSettings().hostResourceNotifySubs["web-01"]).toEqual(["cpu"]);
  expect(JSON.parse(values.get("ipannel.settings.v1")!).wecomWebhook).toContain(
    "key=restored",
  );
  expect(writes).toHaveLength(0);
});

test("尚未落盘时把 localStorage 通知字段迁到磁盘", async () => {
  settings.updateSettings({
    notifyEnabled: true,
    wecomWebhook: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=local",
  });
  writes.length = 0;
  disk = { ...disk, fromDisk: false };
  await settings.hydrateNotifySettings();
  expect(writes).toHaveLength(1);
  const payload = writes[0] as { wecomWebhook: string; notifyEnabled: boolean };
  expect(payload.notifyEnabled).toBe(true);
  expect(payload.wecomWebhook).toContain("key=local");
});

test("通知地址写盘途中修改其他订阅，地址确认后后续写入合并最新值", async () => {
  const previous = "https://fixture.invalid/current";
  disk = { ...disk, fromDisk: true, notifyEnabled: true, wecomWebhook: previous };
  await settings.hydrateNotifySettings();
  const gate = Promise.withResolvers<void>();
  pending = gate.promise;
  const save = settings.testAndSaveWebhook("https://fixture.invalid/new", previous);
  await Promise.resolve();
  expect(writes).toHaveLength(1);
  settings.updateSettings({ alertRepeatMinutes: 7 });
  expect(writes).toHaveLength(1);
  expect(settings.readSettings().wecomWebhook).toBe(previous);
  pending = undefined;
  gate.resolve();
  await expect(save).resolves.toContain("地址已保存");
  expect(writes).toHaveLength(2);
  const latest = { wecomWebhook: "https://fixture.invalid/new", alertRepeatMinutes: 7 };
  expect(writes.at(-1)).toMatchObject(latest);
  expect(settings.readSettings()).toMatchObject(latest);
  expect(JSON.parse(values.get("ipannel.settings.v1")!)).toMatchObject(latest);
});

test("回调地址被另一个操作修改时保留新编辑，旧请求不能覆盖", async () => {
  const previous = "https://fixture.invalid/previous";
  disk = { ...disk, fromDisk: true, notifyEnabled: true, wecomWebhook: previous };
  await settings.hydrateNotifySettings();
  const gate = Promise.withResolvers<void>();
  pending = gate.promise;
  const save = settings.testAndSaveWebhook("https://fixture.invalid/first", previous);
  await Promise.resolve();
  expect(writes).toHaveLength(1);
  const latest = "https://fixture.invalid/latest";
  settings.updateSettings({ wecomWebhook: latest });
  pending = undefined;
  gate.resolve();
  await expect(save).rejects.toThrow("通知设置已改变");
  expect(writes.at(-1)).toMatchObject({ wecomWebhook: latest });
  expect(settings.readSettings().wecomWebhook).toBe(latest);
});

test("写入结果不明时先回读，确认地址已保存就不重复发送", async () => {
  const latest = "https://fixture.invalid/new";
  disk = { ...disk, fromDisk: true, notifyEnabled: true, wecomWebhook: "" };
  await settings.hydrateNotifySettings();
  const gate = Promise.withResolvers<void>();
  pending = gate.promise;
  const save = settings.testAndSaveWebhook(latest, "");
  await Promise.resolve();
  disk.wecomWebhook = latest;
  gate.reject(new Error("模拟桥接超时"));
  await expect(save).resolves.toContain("地址已保存");
  expect(writes).toHaveLength(1);
  expect(settings.readSettings().wecomWebhook).toBe(latest);
});

test("通知文件写入失败后只有后续通知写入成功才消除警告", async () => {
  const gate = Promise.withResolvers<void>();
  pending = gate.promise;
  settings.updateSettings({ alertSustain: 2 });
  pending = undefined;
  gate.reject(new Error("模拟写入失败"));
  await Bun.sleep(0);
  expect(settings.useNotifySave.getState().writeError?.message).toContain("通知设置未能写入");
  settings.updateSettings({ terminalOpenMode: "window" });
  expect(settings.useNotifySave.getState().writeError?.message).toContain("通知设置未能写入");
  settings.useNotifySave.setState({ webhookError: { message: "模拟测试发送失败" } });
  settings.updateSettings({ alertSustain: 3 });
  await Bun.sleep(0);
  expect(settings.useNotifySave.getState().writeError).toBeUndefined();
  expect(settings.useNotifySave.getState().webhookError?.message).toBe("模拟测试发送失败");
  expect(writes.at(-1)).toMatchObject({ alertSustain: 3 });
});

test("通知地址写入超时且回读失败，不能用旧地址覆盖，恢复后合并后续开关", async () => {
  const previous = "https://fixture.invalid/before";
  const latest = "https://fixture.invalid/after";
  disk = { ...disk, fromDisk: true, notifyEnabled: true, wecomWebhook: previous };
  await settings.hydrateNotifySettings();
  const gate = Promise.withResolvers<void>();
  pending = gate.promise;
  const save = settings.testAndSaveWebhook(latest, previous);
  await Promise.resolve();
  disk.wecomWebhook = latest;
  isReadUnavailable = true;
  pending = undefined;
  gate.reject(new Error("响应超时"));
  await expect(save).rejects.toThrow("回读");
  settings.updateSettings({ systemNotifyEnabled: false });
  await Bun.sleep(0);
  expect(writes).toHaveLength(1);
  expect(settings.readSettings().wecomWebhook).toBe(previous);
  isReadUnavailable = false;
  settings.updateSettings({ alertRepeatMinutes: 8 });
  await Bun.sleep(0);
  const merged = { wecomWebhook: latest, systemNotifyEnabled: false, alertRepeatMinutes: 8 };
  expect(writes.at(-1)).toMatchObject(merged);
  expect(settings.readSettings()).toMatchObject(merged);
  expect(tested).toEqual([latest]);
});

test("同一地址测试成功但写入结果未知，再次保存只核对或补存，不重复发消息", async () => {
  for (const isSaved of [true, false]) {
    const latest = "https://fixture.invalid/" + isSaved;
    disk = { ...disk, fromDisk: true, notifyEnabled: true, wecomWebhook: "" };
    await settings.hydrateNotifySettings();
    const gate = Promise.withResolvers<void>();
    pending = gate.promise;
    const save = settings.testAndSaveWebhook(latest, "");
    await Promise.resolve();
    if (isSaved) disk.wecomWebhook = latest;
    isReadUnavailable = true;
    pending = undefined;
    gate.reject(new Error("模拟响应丢失"));
    await expect(save).rejects.toThrow("回读");
    const count = writes.length;
    await expect(settings.testAndSaveWebhook(latest, "")).rejects.toThrow("读取暂不可用");
    isReadUnavailable = false;
    await expect(settings.testAndSaveWebhook(latest, "")).resolves.toContain("地址已保存");
    expect(tested.filter(item => item === latest)).toHaveLength(1);
    expect(writes).toHaveLength(count + (isSaved ? 0 : 1));
    expect(settings.readSettings().wecomWebhook).toBe(latest);
  }
});
