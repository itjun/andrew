import { afterEach, beforeEach, expect, jest, mock, test } from "bun:test";
import type { localsys } from "@/api";
import { AUTO_CHECK_MS, DiskAccessFlow } from "../src/react/components/local/disk-access-flow";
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

const restricted = { fullDiskAccessSupported: true, fullDiskAccess: false, appBundlePath: "/Applications/Andrew.app" };
const granted = { ...restricted, fullDiskAccess: true };
const unknown = { ...restricted, fullDiskAccessUnknown: true };
const status = (access: localsys.StorageAccess, state = "idle") => ({ ...access, state }) as localsys.StorageStatus;

function fixture(page: FdaFollowUpPage = "sunburst") {
  const deps = {
    access: mock(async (): Promise<localsys.StorageAccess> => restricted),
    openSettings: mock(async () => {}),
    reveal: mock(async (_path: string) => {}),
    restart: mock(async () => false),
    update: mock((_access: localsys.StorageAccess) => {}),
    finish: mock((_intent: string, _scope: string) => {}),
  };
  const flow = new DiskAccessFlow(page, deps);
  return { ...deps, flow, state: flow.store.getState };
}

beforeEach(() => {
  store.clear();
  isStorageBlocked = false;
  jest.useFakeTimers();
  // 从已授权状态开始，清除前一用例在同一窗口内选过的扫描范围。
  fixture().flow.request("settings", granted);
});
afterEach(() => jest.useRealTimers());

test("查看原因和关闭都不会打开设置、记住操作或扫描", async () => {
  const { flow, state, openSettings, access, finish } = fixture();
  flow.request("scan", restricted);
  flow.request("settings", restricted);
  await flow.check("timer");
  expect(state()).toMatchObject({ phase: "intro", intent: "scan" });
  expect(readPendingFdaFollowUp()).toBeNull();
  flow.close();
  expect(state().phase).toBe("closed");
  expect(openSettings).not.toHaveBeenCalled();
  expect(access).not.toHaveBeenCalled();
  expect(finish).not.toHaveBeenCalled();
});

test("已有权限和其他平台直接扫描，不出现 macOS 指引", () => {
  const { flow, state, finish } = fixture();
  flow.request("scan", granted);
  flow.request("scan", { fullDiskAccessSupported: false, fullDiskAccess: false });
  expect(finish.mock.calls).toEqual([["scan", "current"], ["scan", "current"]]);
  expect(state().phase).toBe("closed");
  expect(store.size).toBe(0);
});

test("交给系统前记录一次请求，慢打开过程中禁止重复提交，关闭后忽略回调", async () => {
  const { flow, state, openSettings, finish } = fixture("storage");
  const slow = Promise.withResolvers<void>();
  openSettings.mockImplementationOnce(() => slow.promise);
  flow.request("scan", restricted);
  const first = flow.openSettings();
  await flow.openSettings();
  flow.scanLimited();
  expect(openSettings).toHaveBeenCalledTimes(1);
  expect(state()).toMatchObject({ phase: "waiting", action: "settings" });
  expect(readPendingFdaFollowUp()).toMatchObject({ page: "storage", autoScan: true });
  flow.close();
  flow.request("settings", restricted);
  slow.resolve();
  await first;
  expect(state()).toMatchObject({ phase: "intro", intent: "settings" });
  expect(finish).not.toHaveBeenCalled();
  expect(store.size).toBe(0);
});

test("定时、切回应用和手动检查复用同一次检测，只恢复一次扫描", async () => {
  const { flow, state, access, finish, update } = fixture();
  const slow = Promise.withResolvers<localsys.StorageAccess>();
  access.mockImplementationOnce(() => slow.promise);
  flow.request("scan", restricted);
  await flow.openSettings();
  const checking = flow.check("timer");
  await flow.check("focus");
  await flow.check("manual");
  await flow.check("manual");
  expect(access).toHaveBeenCalledTimes(1);
  expect(state().action).toBe("check");
  slow.resolve(granted);
  await checking;
  await flow.check("timer");
  expect(update).toHaveBeenCalledWith(granted);
  expect(state().phase).toBe("closed");
  expect(store.size).toBe(0);
  expect(finish.mock.calls).toEqual([["scan", "granted"]]);
});

test("慢检测返回时，已关闭的窗口和新一轮申请都不受影响", async () => {
  const { flow, state, access, finish, update } = fixture();
  const slow = Promise.withResolvers<localsys.StorageAccess>();
  access.mockImplementationOnce(() => slow.promise);
  flow.request("scan", restricted);
  await flow.openSettings();
  const checking = flow.check("timer");
  flow.close();
  flow.request("settings", restricted);
  await flow.openSettings();
  slow.resolve(granted);
  await checking;
  expect(state()).toMatchObject({ phase: "waiting", intent: "settings" });
  expect(update).not.toHaveBeenCalled();
  expect(finish).not.toHaveBeenCalled();
  expect(readPendingFdaFollowUp()?.autoScan).toBe(false);
  flow.close();
});

test("从设置权限进入，成功后只刷新权限，不启动扫描", async () => {
  const { flow, access, finish, state } = fixture();
  flow.request("settings", restricted);
  flow.scanLimited();
  await flow.openSettings();
  expect(readPendingFdaFollowUp()?.autoScan).toBe(false);
  access.mockResolvedValueOnce(granted);
  await flow.check("focus");
  expect(state().phase).toBe("closed");
  expect(finish.mock.calls).toEqual([["settings", "granted"]]);
  expect(store.size).toBe(0);
});

test("改为受限扫描撤销后续动作，同一窗口的另一页面尊重选择，仍可主动管理", async () => {
  const { flow, access, finish } = fixture();
  const slow = Promise.withResolvers<localsys.StorageAccess>();
  access.mockImplementationOnce(() => slow.promise);
  flow.request("scan", restricted);
  await flow.openSettings();
  const checking = flow.check("timer");
  flow.scanLimited();
  flow.scanLimited();
  slow.resolve(granted);
  await checking;
  expect(finish.mock.calls).toEqual([["scan", "limited"]]);
  expect(store.size).toBe(0);
  const other = fixture("storage");
  other.flow.request("scan", restricted);
  expect(other.finish.mock.calls).toEqual([["scan", "limited"]]);
  other.flow.request("settings", restricted);
  expect(other.state().phase).toBe("intro");
  other.flow.close();
  other.flow.request("scan", granted);
  other.flow.request("scan", restricted);
  expect(other.state().phase).toBe("intro");
});

test("关闭引导后切回应用，只更新最新访问范围，不恢复已取消的扫描", async () => {
  const { flow, access, finish, update } = fixture();
  flow.request("scan", restricted);
  await flow.openSettings();
  flow.close();
  access.mockResolvedValueOnce(granted);
  await flow.check("focus");
  expect(update).toHaveBeenCalledWith(granted);
  expect(finish).not.toHaveBeenCalled();
  expect(store.size).toBe(0);
});

test("恢复只消费一次，运行中的任务不会重扫", () => {
  for (const [isAutoScan, scanState, intent] of [
    [true, "done", "scan"], [true, "running", "settings"], [false, "idle", "settings"],
  ] as const) {
    const { flow, finish, openSettings } = fixture();
    savePendingFdaFollowUp("sunburst", isAutoScan);
    fixture("storage").flow.restore(status(granted));
    flow.restore(status(granted, scanState));
    flow.restore(status(granted, scanState));
    expect(finish.mock.calls).toEqual([[intent, "granted"]]);
    expect(store.size).toBe(0);
    expect(openSettings).not.toHaveBeenCalled();
  }
});

test("系统重开时，15 分钟内的扫描请求只恢复一次，过期请求不启动扫描", async () => {
  for (const minutes of [1, 14, 27]) {
    const before = fixture();
    before.flow.request("scan", restricted);
    await before.flow.openSettings();
    jest.advanceTimersByTime(minutes * 60_000);
    // macOS 结束旧进程，重新打开的窗口只拿到持久化的申请和新的访问结果。
    const after = fixture();
    after.flow.restore(status(granted));
    after.flow.restore(status(granted));
    await after.flow.check("focus");
    expect(after.finish.mock.calls).toEqual(minutes < 15 ? [["scan", "granted"]] : []);
    expect(after.openSettings).not.toHaveBeenCalled();
    expect(after.restart).not.toHaveBeenCalled();
    expect(store.size).toBe(0);
  }
});

test("重开后权限仍不足，不会重复打开设置或重启，可手动恢复", async () => {
  const { flow, state, access, openSettings, restart, finish } = fixture();
  savePendingFdaFollowUp("sunburst", true);
  flow.restore(status(restricted));
  expect(state()).toMatchObject({ phase: "paused", isRestored: true, intent: "scan" });
  await flow.check("focus");
  flow.confirmRestart();
  await flow.restart();
  expect(openSettings).not.toHaveBeenCalled();
  expect(restart).not.toHaveBeenCalled();
  expect(finish).not.toHaveBeenCalled();
  expect(store.size).toBe(0);
  access.mockResolvedValueOnce(granted);
  await flow.check("manual");
  expect(finish.mock.calls).toEqual([["scan", "granted"]]);
});

test("没有收到切回事件也显示自动检查结果，后续授权只续扫一次", async () => {
  const { flow, state, access, finish, restart } = fixture();
  flow.request("scan", restricted);
  await flow.openSettings();
  expect(state().phase).toBe("waiting");
  await flow.check("timer");
  expect(state().phase).toBe("unchanged");
  expect(readPendingFdaFollowUp()?.autoScan).toBe(true);
  expect(finish).not.toHaveBeenCalled();
  expect(restart).not.toHaveBeenCalled();
  access.mockResolvedValueOnce(granted);
  await flow.check("timer");
  await flow.check("focus");
  expect(finish.mock.calls).toEqual([["scan", "granted"]]);
  expect(state().phase).toBe("closed");
  expect(store.size).toBe(0);
});

test("自动检查有时限，到期停止轮询，重新检查可恢复", async () => {
  const { flow, state, access } = fixture();
  flow.request("scan", restricted);
  await flow.openSettings();
  jest.advanceTimersByTime(AUTO_CHECK_MS);
  await flow.check("timer");
  await flow.check("timer");
  expect(state().phase).toBe("paused");
  expect(access).not.toHaveBeenCalled();
  await flow.check("focus");
  expect(state().phase).toBe("paused");
  await flow.check("manual");
  expect(state().phase).toBe("unchanged");
  await flow.check("timer");
  expect(access).toHaveBeenCalledTimes(3);
  flow.close();
});

test("暂停后手动接管切回窗口的慢检查，未授权时也能恢复跟进", async () => {
  const { flow, state, access } = fixture();
  flow.request("scan", restricted);
  await flow.openSettings();
  jest.advanceTimersByTime(AUTO_CHECK_MS);
  await flow.check("timer");
  const slow = Promise.withResolvers<localsys.StorageAccess>();
  access.mockImplementationOnce(() => slow.promise);
  const checking = flow.check("focus");
  await flow.check("manual");
  slow.resolve(restricted);
  await checking;
  expect(state().phase).toBe("unchanged");
  await flow.check("timer");
  expect(access).toHaveBeenCalledTimes(2);
  flow.close();
});

test("无法判定、检测失败和打开设置失败都有反馈，重试成功才恢复", async () => {
  const { flow, state, access, openSettings, reveal, finish } = fixture();
  flow.request("scan", unknown);
  openSettings.mockRejectedValueOnce(Error("open failed"));
  await flow.openSettings();
  expect(state().error).toContain("无法打开");
  expect(store.size).toBe(0);
  await flow.openSettings();
  expect(state().phase).toBe("waiting");
  reveal.mockRejectedValueOnce(Error("moved"));
  await flow.reveal(granted.appBundlePath);
  expect(state().error).toContain("访达");
  await flow.reveal(granted.appBundlePath);
  expect(state().error).toBeUndefined();
  access.mockRejectedValueOnce(Error("check failed")).mockResolvedValueOnce(unknown).mockResolvedValueOnce(granted);
  await flow.check("timer");
  expect(state().error).toContain("检查失败");
  await flow.check("manual");
  expect(state().error).toContain("无法确认");
  expect(finish).not.toHaveBeenCalled();
  await flow.check("manual");
  expect(finish.mock.calls).toEqual([["scan", "granted"]]);
  expect(store.size).toBe(0);
});

test("权限检查长时间无响应可重试，迟到结果失效", async () => {
  const { flow, state, access, finish } = fixture();
  const slow = Promise.withResolvers<localsys.StorageAccess>();
  access.mockImplementationOnce(() => slow.promise);
  flow.request("scan", restricted);
  await flow.openSettings();
  const checking = flow.check("manual");
  jest.advanceTimersByTime(12_000);
  await Promise.resolve();
  expect(state().action).toBeUndefined();
  expect(state().error).toContain("超时");
  await flow.check("manual");
  slow.resolve(granted);
  await checking;
  expect(finish).not.toHaveBeenCalled();
  expect(state().phase).toBe("unchanged");
  flow.close();
});

test("只有确认后才发出重启，重复确认、系统拒绝和无响应均可处理", async () => {
  const { flow, state, restart } = fixture();
  flow.request("scan", restricted);
  await flow.openSettings();
  flow.confirmRestart();
  await flow.restart();
  expect(restart).not.toHaveBeenCalled();
  await flow.check("manual");
  flow.confirmRestart();
  flow.cancelRestart();
  expect(state().phase).toBe("unchanged");
  flow.confirmRestart();
  restart.mockResolvedValueOnce(true);
  await flow.restart();
  expect(state().error).toContain("重启");
  expect(store.size).toBe(0);
  await Promise.all([flow.restart(), flow.restart()]);
  expect(restart).toHaveBeenCalledTimes(2);
  expect(state().action).toBe("restart");
  expect(readPendingFdaFollowUp()?.autoScan).toBe(true);
  jest.advanceTimersByTime(12_000);
  expect(state().action).toBeUndefined();
  expect(state().error).toContain("重启");
  expect(store.size).toBe(0);
});

test("无法保存重启意图时明确告知，仍可在当前窗口完成", async () => {
  isStorageBlocked = true;
  const { flow, state, access, restart, finish } = fixture();
  flow.request("scan", restricted);
  await flow.openSettings();
  expect(state().isRestoreUnavailable).toBe(true);
  await flow.check("manual");
  flow.confirmRestart();
  await flow.restart();
  expect(state().error).toContain("无法保存");
  expect(restart).not.toHaveBeenCalled();
  flow.cancelRestart();
  access.mockResolvedValueOnce(granted);
  await flow.check("manual");
  expect(finish.mock.calls).toEqual([["scan", "granted"]]);
});
