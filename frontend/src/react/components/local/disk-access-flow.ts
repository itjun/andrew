import { createStore } from "zustand/vanilla";
import type { localsys } from "@/api";
import { clearPendingFdaFollowUp, consumePendingFdaFollowUp, savePendingFdaFollowUp, type FdaFollowUpPage } from "./fda-followup";

type Intent = "scan" | "settings";
type Phase = "closed" | "checking" | "prompt" | "opening" | "waiting" | "returning";
type Dependencies = {
  access: () => Promise<localsys.StorageAccess>;
  openSettings: () => Promise<void>;
  update: (access: localsys.StorageAccess) => void;
  scan: (isLimited: boolean) => void;
  notify: (message: string) => void;
};

const CHECK_TIMEOUT_MS = 8_000;
// 同一窗口的两页共用选择。下次检查通过后恢复常规扫描。
let isLimitedPreferred = false;

export class DiskAccessFlow {
  readonly store = createStore<{ phase: Phase }>(() => ({ phase: "closed" }));
  private intent?: Intent;
  private revision = 0;
  private timeout?: ReturnType<typeof setTimeout>;
  private isFocusPending = false;

  constructor(private page: FdaFollowUpPage, private deps: Dependencies) {}

  private get phase() {
    return this.store.getState().phase;
  }

  request(intent: Intent) {
    if (this.phase === "waiting") return this.focus();
    if (this.intent || (this.phase !== "closed" && this.phase !== "checking")) return;
    this.intent = intent;
    // 刚切回窗口时，点击扫描复用已经发出的检查。
    if (this.phase === "closed") return this.check(false);
  }

  focus() {
    if (this.phase === "opening") this.isFocusPending = true;
    if (this.phase === "waiting" || this.phase === "closed") return this.check(this.phase === "waiting");
  }

  private async check(isReturning: boolean) {
    const revision = ++this.revision;
    this.store.setState({ phase: isReturning ? "returning" : "checking" });
    const unavailable = { fullDiskAccessSupported: true, accessLevel: "unknown" };
    this.timeout = setTimeout(() => {
      this.revision++;
      this.resolve(unavailable, isReturning);
    }, CHECK_TIMEOUT_MS);
    let access: localsys.StorageAccess;
    try {
      access = await this.deps.access();
    } catch {
      access = unavailable;
    }
    if (revision !== this.revision) return;
    clearTimeout(this.timeout);
    this.resolve(access, isReturning);
  }

  private resolve(access: localsys.StorageAccess, isReturning: boolean) {
    this.deps.update(access);
    const isReady = !access.fullDiskAccessSupported || access.accessLevel === "ready";
    if (isReady) isLimitedPreferred = false;
    if (this.intent && !isReady && !isReturning && !(this.intent === "scan" && isLimitedPreferred)) {
      this.store.setState({ phase: "prompt" });
      return;
    }
    this.finish(!isReady);
  }

  private finish(isLimited: boolean) {
    const intent = this.intent;
    if (intent) clearPendingFdaFollowUp();
    this.intent = undefined;
    this.store.setState({ phase: "closed" });
    if (intent === "scan") {
      isLimitedPreferred = isLimited;
      this.deps.scan(isLimited);
    } else if (intent === "settings" && !isLimited) {
      this.deps.notify("可访问更多目录，重新扫描后会更新结果。");
    }
  }

  decline = () => {
    if (this.phase === "prompt") this.finish(true);
  };

  async openSettings() {
    if (this.phase !== "prompt") return;
    const revision = ++this.revision;
    this.store.setState({ phase: "opening" });
    // macOS 可能直接结束应用，打开设置前先记住这一次操作。
    const isSaved = savePendingFdaFollowUp(this.page, this.intent === "scan");
    try {
      await this.deps.openSettings();
    } catch {
      if (revision !== this.revision) return;
      clearPendingFdaFollowUp();
      this.isFocusPending = false;
      this.store.setState({ phase: "prompt" });
      this.deps.notify("无法打开系统设置，请重试或前往「隐私与安全」设置完全磁盘访问权限。");
      return;
    }
    if (revision !== this.revision) return;
    if (!isSaved) this.deps.notify("如需重启 Andrew，请在重启后重新扫描。");
    this.store.setState({ phase: "waiting" });
    if (this.isFocusPending) {
      this.isFocusPending = false;
      await this.focus();
    }
  }

  restore(status: localsys.StorageStatus) {
    if (this.intent || !status.fullDiskAccessSupported) return;
    const pending = consumePendingFdaFollowUp(this.page);
    if (!pending) return;
    this.revision++;
    clearTimeout(this.timeout);
    this.intent = pending.autoScan && status.state !== "running" ? "scan" : "settings";
    this.finish(status.accessLevel !== "ready");
  }

  dispose = () => {
    this.revision++;
    clearTimeout(this.timeout);
    if (this.intent) clearPendingFdaFollowUp();
    this.intent = undefined;
    this.isFocusPending = false;
    this.store.setState({ phase: "closed" });
  };
}
