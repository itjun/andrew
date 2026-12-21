import type { localsys } from "@/api";
import { formatErr } from "@/utils/format";
import {
  clearPendingFdaFollowUp,
  consumePendingFdaFollowUp,
  savePendingFdaFollowUp,
  type FdaFollowUpPage,
} from "./fda-followup";

type Intent = "scan" | "settings";
type Phase = "closed" | "intro" | "waiting" | "unchanged" | "paused" | "restart";
type Action = "settings" | "check" | "reveal" | "restart";
type CheckSource = "focus" | "timer" | "manual";
export type DiskAccessState = {
  phase: Phase;
  intent: Intent;
  action?: Action;
  error?: string;
  detail?: string;
  isRestored?: boolean;
  isRestoreUnavailable?: boolean;
};

type Dependencies = {
  access: () => Promise<localsys.StorageAccess>;
  openSettings: () => Promise<void>;
  reveal: (path: string) => Promise<void>;
  cancelReopen?: () => void;
  restart: () => Promise<boolean>;
  update: (access: localsys.StorageAccess) => void;
  finish: (intent: Intent, scope: "current" | "granted" | "limited") => void;
};

const initial: DiskAccessState = { phase: "closed", intent: "settings" };
export const AUTO_CHECK_MS = 120_000;
const RESPONSE_TIMEOUT_MS = 8_000;

// 同一窗口内尊重「仅扫描可访问目录」的选择，两页共用，退出应用后重新询问。
let isLimitedPreferred = false;

/** 每次只跟进一个明确的用户操作。退出、关窗和改为受限扫描都会使旧回调失效。 */
export class DiskAccessFlow {
  private state = initial;
  private listeners = new Set<() => void>();
  private revision = 0;
  private checkRequest?: { source: CheckSource; timeout: ReturnType<typeof setTimeout> };
  private restartTimeout?: ReturnType<typeof setTimeout>;
  private deadline = 0;

  constructor(private page: FdaFollowUpPage, private deps: Dependencies) {}

  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private set(next: DiskAccessState) {
    this.state = next;
    for (const listener of this.listeners) listener();
  }

  private cancelCheck() {
    clearTimeout(this.checkRequest?.timeout);
    this.checkRequest = undefined;
  }

  request(intent: Intent, access: localsys.StorageAccess) {
    if (this.state.phase !== "closed") return;
    this.cancelCheck();
    if (access.fullDiskAccess || !access.fullDiskAccessSupported) {
      isLimitedPreferred = false;
      if (intent === "scan") this.deps.finish(intent, "current");
    } else if (intent === "scan" && isLimitedPreferred) {
      this.deps.finish(intent, "limited");
    } else {
      this.set({ phase: "intro", intent });
    }
  }

  restore(status: localsys.StorageStatus) {
    if (this.state.phase !== "closed") return;
    const pending = consumePendingFdaFollowUp(this.page);
    if (!pending || !status.fullDiskAccessSupported) return;
    this.cancelCheck();
    const intent = pending.autoScan && status.state !== "running" ? "scan" : "settings";
    if (status.fullDiskAccess) {
      isLimitedPreferred = false;
      this.deps.finish(intent, "granted");
    } else {
      // 重开后仍未生效时，保留可操作的指引，不反复拉起设置或重启应用。
      this.set({ phase: "paused", intent, isRestored: true });
    }
  }

  close = () => {
    if (this.state.action === "restart") return;
    this.revision++;
    this.cancelCheck();
    if (this.state.phase !== "closed") {
      clearPendingFdaFollowUp();
      if (this.state.phase !== "intro") this.deps.cancelReopen?.();
    }
    this.set(initial);
  };

  dispose = () => {
    clearTimeout(this.restartTimeout);
    if (this.state.action === "restart") this.revision++;
    this.close();
  };

  private complete(isLimited: boolean) {
    const { intent } = this.state;
    isLimitedPreferred = isLimited;
    this.close();
    this.deps.finish(intent, isLimited ? "limited" : "granted");
  }

  scanLimited = () => {
    const { intent, phase, action } = this.state;
    if (intent !== "scan" || phase === "closed" || phase === "restart" || action) return;
    this.complete(true);
  };

  async openSettings() {
    const { phase, action, intent } = this.state;
    if (phase === "closed" || phase === "restart" || action) return;
    const revision = ++this.revision;
    this.cancelCheck();
    // 系统可能立即要求退出，必须在交给 macOS 前保存请求。
    const isSaved = savePendingFdaFollowUp(this.page, intent === "scan");
    // 先显示路径，再将焦点交给系统，避免后台窗口还停留在第一步。
    this.set({ phase: "waiting", intent, action: "settings", isRestoreUnavailable: !isSaved });
    try {
      await this.deps.openSettings();
      if (revision !== this.revision) return;
      this.deadline = Date.now() + AUTO_CHECK_MS;
      this.set({ phase: "waiting", intent, isRestoreUnavailable: !isSaved });
    } catch (error) {
      if (revision !== this.revision) return;
      clearPendingFdaFollowUp();
      this.set({ phase: "paused", intent, error: "无法打开系统设置。请重试，或按上方步骤手动前往。", detail: formatErr(error) });
    }
  }

  private checkFailed(error: string, detail?: string) {
    const { phase } = this.state;
    if (phase === "closed") {
      // 从别的应用切回时检查失败，不沿用之前的授权判断，也不弹窗。
      this.deps.update({ fullDiskAccessSupported: true, fullDiskAccess: false, fullDiskAccessUnknown: true });
      return;
    }
    this.set({ ...this.state, phase: phase === "intro" ? "intro" : "paused", action: undefined, error, detail });
  }

  async check(source: CheckSource) {
    const { phase, action } = this.state;
    if (phase === "restart" || action || (phase === "closed" && source !== "focus")) return;
    if (source === "timer" && (phase === "intro" || phase === "paused")) return;
    if (source === "manual" && phase === "paused") this.deadline = Date.now() + AUTO_CHECK_MS;
    if (this.checkRequest) {
      // 手动检测可接管正在进行的后台检查，不再发起第二次请求。
      if (source !== "timer") this.checkRequest.source = source;
      if (source === "manual") this.set({ ...this.state, action: "check", error: undefined });
      return;
    }
    if (source === "timer" && Date.now() >= this.deadline) {
      this.set({ ...this.state, phase: "paused" });
      return;
    }
    const request = {
      source,
      timeout: setTimeout(() => {
        this.checkRequest = undefined;
        this.checkFailed("检查超时，请重新检查。");
      }, RESPONSE_TIMEOUT_MS),
    };
    this.checkRequest = request;
    if (source === "manual") this.set({ ...this.state, action: "check", error: undefined });
    try {
      const access = await this.deps.access();
      if (this.checkRequest !== request) return;
      this.deps.update(access);
      if (phase === "closed") {
        if (access.fullDiskAccess) isLimitedPreferred = false;
        return;
      }
      if (access.fullDiskAccessSupported && access.fullDiskAccess) {
        this.complete(false);
      } else if (access.fullDiskAccessUnknown || !access.fullDiskAccessSupported) {
        this.checkFailed("暂时无法确认磁盘权限。可稍后再检查，或继续使用当前权限。");
      } else if (request.source === "timer") {
        // 窗口切回不一定伴随网页焦点变化。首次查到结果就反馈，保留后续检查和定位失败提示。
        if (phase === "waiting") this.set({ ...this.state, phase: "unchanged" });
      } else {
        const isPaused = phase === "paused" && request.source !== "manual";
        this.set({ ...this.state, phase: phase === "intro" || isPaused ? phase : "unchanged", action: undefined, error: undefined });
      }
    } catch (error) {
      if (this.checkRequest !== request) return;
      this.checkFailed("检查失败，请重试。", formatErr(error));
    } finally {
      if (this.checkRequest === request) this.cancelCheck();
    }
  }

  async reveal(path: string) {
    if (!path || this.state.action || this.state.phase === "closed" || this.state.phase === "restart") return;
    this.cancelCheck();
    const revision = ++this.revision;
    this.set({ ...this.state, action: "reveal", error: undefined });
    try {
      await this.deps.reveal(path);
      if (revision === this.revision) this.set({ ...this.state, action: undefined });
    } catch (error) {
      if (revision === this.revision) this.set({ ...this.state, action: undefined, error: "无法在访达中显示应用。请按上方路径查找。", detail: formatErr(error) });
    }
  }

  confirmRestart = () => {
    if (this.state.action || this.state.phase !== "unchanged" || this.state.isRestored) return;
    this.cancelCheck();
    this.set({ ...this.state, phase: "restart", error: undefined });
  };

  cancelRestart = () => {
    if (this.state.action || this.state.phase !== "restart") return;
    this.set({ ...this.state, phase: "unchanged", error: undefined });
  };

  async restart() {
    if (this.state.phase !== "restart" || this.state.action) return;
    if (!savePendingFdaFollowUp(this.page, this.state.intent === "scan")) {
      this.set({ ...this.state, error: "无法保存本次操作，请手动重新打开 Andrew。" });
      return;
    }
    this.set({ ...this.state, action: "restart", error: undefined });
    const revision = ++this.revision;
    // 应用正常退出时窗口会被销毁。若仍在运行，解除锁定，禁止自动重试重启。
    this.restartTimeout = setTimeout(() => {
      this.revision++;
      clearPendingFdaFollowUp();
      this.set({ ...this.state, action: undefined, error: "重启没有响应。请保存工作后手动重新打开 Andrew。" });
    }, RESPONSE_TIMEOUT_MS);
    try {
      if (await this.deps.restart()) throw new Error("重启已取消");
    } catch (error) {
      if (revision !== this.revision) return;
      clearTimeout(this.restartTimeout);
      clearPendingFdaFollowUp();
      this.set({ ...this.state, action: undefined, error: "未能重启 Andrew。请重试或手动重新打开。", detail: formatErr(error) });
    }
  }
}
