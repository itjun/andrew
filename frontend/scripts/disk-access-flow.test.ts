import { afterEach, beforeEach, expect, jest, mock, test } from "bun:test";
import type { localsys } from "@/api";
import { DiskAccessFlow } from "../src/react/components/local/disk-access-flow";
import {
  readPendingFdaFollowUp,
  savePendingFdaFollowUp,
  type FdaFollowUpPage,
} from "../src/react/components/local/fda-followup";

const store = new Map<string, string>();
let isStorageBlocked = false;
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (isStorageBlocked) throw Error("disabled");
      store.set(key, value);
    },
    removeItem: (key: string) => store.delete(key),
  },
});

const restricted = { fullDiskAccessSupported: true, accessLevel: "restricted" };
const granted = { ...restricted, accessLevel: "ready" };
const unknown = { ...restricted, accessLevel: "unknown" };
const status = (access: localsys.StorageAccess, state = "idle") => ({ ...access, state }) as localsys.StorageStatus;

function fixture(page: FdaFollowUpPage = "sunburst") {
  const deps = {
    access: mock(async (): Promise<localsys.StorageAccess> => restricted),
    openSettings: mock(async () => {}),
    update: mock((_access: localsys.StorageAccess) => {}),
    scan: mock((_isLimited: boolean) => {}),
    notify: mock((_message: string) => {}),
  };
  const flow = new DiskAccessFlow(page, deps);
  return { ...deps, flow, phase: () => flow.store.getState().phase };
}

beforeEach(async () => {
  store.clear();
  isStorageBlocked = false;
  jest.useFakeTimers();
  const reset = fixture();
  reset.access.mockResolvedValueOnce(granted);
  await reset.flow.focus();
});
afterEach(() => jest.useRealTimers());

test("已有权限不询问，连点和焦点事件复用同一次检查", async () => {
  const { flow, phase, access, scan, openSettings } = fixture();
  access.mockResolvedValueOnce(granted);
  await Promise.all([flow.focus(), flow.request("scan"), flow.request("scan"), flow.request("settings")]);
  expect(phase()).toBe("closed");
  expect(access).toHaveBeenCalledTimes(1);
  expect(scan.mock.calls).toEqual([[false]]);
  expect(openSettings).not.toHaveBeenCalled();
});

test("暂不授权直接受限扫描，同窗口另一页面保留选择，仍可手动管理", async () => {
  const { flow, phase, scan, openSettings } = fixture();
  await flow.request("scan");
  expect(phase()).toBe("prompt");
  flow.decline();
  flow.decline();
  expect(scan.mock.calls).toEqual([[true]]);
  expect(openSettings).not.toHaveBeenCalled();
  expect(store.size).toBe(0);
  const other = fixture("storage");
  await other.flow.request("scan");
  expect(other.scan.mock.calls).toEqual([[true]]);
  await other.flow.request("settings");
  expect(other.phase()).toBe("prompt");
  other.flow.decline();
  expect(other.scan).toHaveBeenCalledTimes(1);
  other.access.mockResolvedValueOnce(granted);
  await other.flow.request("scan");
  expect(other.scan.mock.calls).toEqual([[true], [false]]);
  await other.flow.request("scan");
  expect(other.phase()).toBe("prompt");
});

test("打开设置前保存意图，慢打开时防重复，提前切回只续扫一次", async () => {
  const { flow, phase, scan, access, openSettings } = fixture("storage");
  const slow = Promise.withResolvers<void>();
  openSettings.mockImplementationOnce(() => slow.promise);
  await flow.request("scan");
  const first = flow.openSettings();
  expect(readPendingFdaFollowUp()).toMatchObject({ page: "storage", autoScan: true });
  await flow.openSettings();
  flow.decline();
  await flow.focus();
  await flow.focus();
  expect(phase()).toBe("opening");
  expect(openSettings).toHaveBeenCalledTimes(1);
  expect(scan).not.toHaveBeenCalled();
  access.mockResolvedValueOnce(granted);
  slow.resolve();
  await first;
  expect(phase()).toBe("closed");
  expect(scan.mock.calls).toEqual([[false]]);
  expect(store.size).toBe(0);
});

for (const outcome of [granted, restricted, unknown, { ...restricted, accessLevel: "partial" }]) {
  test("设置返回后不再弹窗，只按实际权限续扫一次 " + outcome.accessLevel, async () => {
    const { flow, phase, access, scan } = fixture();
    await flow.request("scan");
    await flow.openSettings();
    jest.advanceTimersByTime(120000);
    expect(phase()).toBe("waiting");
    expect(access).toHaveBeenCalledTimes(1);
    expect(scan).not.toHaveBeenCalled();
    access.mockResolvedValueOnce(outcome);
    await Promise.all([flow.focus(), flow.focus(), flow.request("scan")]);
    await flow.focus();
    expect(phase()).toBe("closed");
    expect(scan.mock.calls).toEqual([[outcome !== granted]]);
    expect(store.size).toBe(0);
  });
}

test("设置权限入口只刷新，不发起扫描", async () => {
  const { flow, access, scan, update } = fixture();
  await flow.request("settings");
  await flow.openSettings();
  expect(readPendingFdaFollowUp()?.autoScan).toBe(false);
  access.mockResolvedValueOnce(granted);
  await flow.focus();
  expect(update).toHaveBeenCalledWith(granted);
  expect(scan).not.toHaveBeenCalled();
});

test("打开失败可重试，不留下待恢复的扫描", async () => {
  const { flow, openSettings, notify, phase } = fixture();
  await flow.request("scan");
  openSettings.mockRejectedValueOnce(Error("open failed"));
  await flow.openSettings();
  expect(phase()).toBe("prompt");
  expect(notify.mock.calls[0][0]).toContain("无法打开");
  expect(store.size).toBe(0);
  await flow.openSettings();
  expect(phase()).toBe("waiting");
});

test("存储不可用仍可在本次会话返回后扫描", async () => {
  isStorageBlocked = true;
  const { flow, scan, notify } = fixture();
  await flow.request("scan");
  await flow.openSettings();
  expect(notify).toHaveBeenCalledTimes(1);
  await flow.focus();
  expect(scan.mock.calls).toEqual([[true]]);
});

test("检测失败或超时可继续，迟到的结果不会再扫描", async () => {
  const { flow, access, phase, scan } = fixture();
  access.mockRejectedValueOnce(Error("check failed"));
  await flow.request("scan");
  expect(phase()).toBe("prompt");
  await flow.openSettings();
  const slow = Promise.withResolvers<localsys.StorageAccess>();
  access.mockImplementationOnce(() => slow.promise);
  const checking = flow.focus();
  jest.advanceTimersByTime(10000);
  expect(scan.mock.calls).toEqual([[true]]);
  slow.resolve(granted);
  await checking;
  expect(scan).toHaveBeenCalledTimes(1);
  expect(phase()).toBe("closed");
});

test("切页取消未完成的申请，旧回调不影响新操作", async () => {
  const { flow, access, scan, phase } = fixture();
  const slow = Promise.withResolvers<localsys.StorageAccess>();
  await flow.request("scan");
  await flow.openSettings();
  access.mockImplementationOnce(() => slow.promise);
  const checking = flow.focus();
  flow.dispose();
  await flow.request("settings");
  slow.resolve(granted);
  await checking;
  expect(scan).not.toHaveBeenCalled();
  expect(store.size).toBe(0);
  expect(phase()).toBe("prompt");
});

test("系统重开后只在原页面恢复一次，过期、管理权限或正在扫描均不重扫", () => {
  for (const [isScan, state, minutes, access, expected] of [
    [true, "done", 1, granted, [[false]]], [true, "done", 14, restricted, [[true]]],
    [true, "running", 1, granted, []], [false, "done", 1, granted, []], [true, "done", 16, granted, []],
  ] as const) {
    const { flow, scan, phase, openSettings } = fixture();
    savePendingFdaFollowUp("sunburst", isScan);
    jest.advanceTimersByTime(minutes * 60000);
    fixture("storage").flow.restore(status(access, state));
    flow.restore(status(access, state));
    flow.restore(status(access, state));
    expect(scan.mock.calls).toEqual(expected.map(([limited]) => [limited]));
    expect(phase()).toBe("closed");
    expect(openSettings).not.toHaveBeenCalled();
    expect(store.size).toBe(0);
  }
});
