import type { agentcli } from "@/api";
import { createStore } from "zustand/vanilla";
import { formatErr } from "./format";

/** 安装状态明确时，服务、通信或版本异常均可尝试处理。 */
export function agentRepairFor(report: agentcli.CheckReport, latestVersion: string): AgentRepairTarget["action"] | "none" {
  if (report.binaryState === "missing") return "install";
  if (report.binaryState === "installed" && ((report.agentVersion && latestVersion && report.agentVersion !== latestVersion) ||
    report.items?.some(item => ["service", "comm", "version"].includes(item.key) && !item.ok))) return "upgrade";
  return "none";
}

export const AGENT_INSTALL_STEPS = [
  { key: "probe", label: "探测" },
  { key: "upload", label: "上传" },
  { key: "replace", label: "部署" },
  { key: "start", label: "启动" },
  { key: "verify", label: "验证" },
] as const;

type InstallStep = (typeof AGENT_INSTALL_STEPS)[number]["key"];

export type AgentRepairTarget = { host: string; connectionId: string; action: "install" | "upgrade" };
export type AgentUninstallTarget = { host: string; connectionId: string; action: "uninstall" };
type AgentTarget = AgentRepairTarget | AgentUninstallTarget;
export type AgentInstallRow = AgentTarget & {
  state: "pending" | "running" | "done" | "error";
  step: InstallStep | "";
  percent?: number;
  text: string;
};

type AgentInstallState = {
  phase: "idle" | "running" | "done";
  rows: AgentInstallRow[];
};

export type AgentInstallProgress = {
  host?: string;
  connectionId?: string;
  step?: string;
  percent?: number;
  text?: string;
};

type InstallResult = { host: string; ok: boolean; version: string; error?: string };
type InstallDependencies = {
  repair: (targets: AgentRepairTarget[]) => Promise<InstallResult[]>;
  uninstall: (targets: AgentUninstallTarget[]) => Promise<InstallResult[]>;
  onProgress: (listener: (event: AgentInstallProgress) => void) => () => void;
};

/** 单台安装、批量修复和批量卸载共用一个会话，提交时锁定目标并同步防重。 */
export class AgentInstallController {
  readonly store = createStore<AgentInstallState>(() => ({ phase: "idle", rows: [] }));

  constructor(private dependencies: InstallDependencies) {}

  getSnapshot = this.store.getState;

  private get state() {
    return this.store.getState();
  }

  private publish(state: AgentInstallState) {
    this.store.setState(state, true);
  }

  retryFailed() {
    const failed = this.state.rows.filter(row => row.state === "error");
    return this.run(failed.map(({ host, connectionId, action }) => ({ host, connectionId, action })));
  }

  close() {
    if (this.state.phase === "running") return;
    this.publish({ phase: "idle", rows: [] });
  }

  private applyProgress(pos: number, event: AgentInstallProgress) {
    const state = this.state;
    const row = state.rows[pos];
    if (state.phase !== "running" || !row || row.connectionId !== event.connectionId ||
      row.state === "done" || row.state === "error") return;
    let next: AgentInstallRow;
    if (event.step === "error" || event.step === "done") {
      const verb = row.action === "uninstall" ? "卸载" : "安装";
      next = { ...row, state: event.step, text: event.text || verb + (event.step === "error" ? "失败" : "完成") };
    } else if (row.action === "uninstall") {
      next = { ...row, state: "running", text: event.text || "正在卸载…" };
    } else {
      const index = AGENT_INSTALL_STEPS.findIndex(step => step.key === event.step);
      if (index < 0 || index < AGENT_INSTALL_STEPS.findIndex(step => step.key === row.step)) return;
      const step = AGENT_INSTALL_STEPS[index];
      // start 的百分比是等待超时占比，只有 upload 表示实际传输进度。
      const percent = step.key === "upload" && typeof event.percent === "number" && Number.isFinite(event.percent) && event.percent >= 0
        ? Math.min(100, event.percent) : undefined;
      next = { ...row, state: "running", step: step.key, percent, text: event.text || `正在${step.label}…` };
    }
    if (row.state === next.state && row.step === next.step && row.percent === next.percent && row.text === next.text) return;
    const rows = state.rows.slice();
    rows[pos] = next;
    this.publish({ ...state, rows });
  }

  async run(input: AgentTarget[]) {
    if (this.state.phase === "running") return;
    const unique = new Map<string, AgentTarget>();
    for (const target of input) {
      const host = target.host.trim();
      if (!host) continue;
      const previous = unique.get(host);
      if (!target.connectionId || (previous && (previous.connectionId !== target.connectionId || previous.action !== target.action))) return;
      unique.set(host, { ...target, host });
    }
    if (!unique.size) return;
    const targets = Array.from(unique.values());
    const isUninstall = targets.every((target): target is AgentUninstallTarget => target.action === "uninstall");
    const isRepair = targets.every((target): target is AgentRepairTarget => target.action !== "uninstall");
    if (!isUninstall && !isRepair) return;
    this.publish({
      phase: "running",
      rows: targets.map(target => ({
        ...target, state: "pending", step: "", text: isUninstall ? "等待卸载" : "等待安装",
      })),
    });
    let off: (() => void) | undefined;
    try {
      const positions = new Map(targets.map((target, pos) => [target.host, pos]));
      off = this.dependencies.onProgress(event => {
        const pos = event.host ? positions.get(event.host) : undefined;
        if (pos !== undefined) this.applyProgress(pos, event);
      });
      const results = isUninstall
        ? await this.dependencies.uninstall(targets)
        : await this.dependencies.repair(targets);
      const byHost = new Map(results.map(result => [result.host, result]));
      const verb = isUninstall ? "卸载" : "安装";
      this.publish({ phase: "done", rows: this.state.rows.map(row => {
        const result = byHost.get(row.host);
        if (!result) {
          return row.state === "done" || row.state === "error" ? row
            : { ...row, state: "error", text: `未收到${verb}结果，请检查 Agent 状态后重试` };
        }
        if (!result.ok) return { ...row, state: "error", text: result.error || `${verb}失败` };
        if (row.state === "done") return row;
        return { ...row, state: "done", text: `${verb}完成${result.version ? ` v${result.version}` : ""}` };
      }) });
    } catch (error) {
      this.publish({ phase: "done", rows: this.state.rows.map(row =>
        row.state === "done" || row.state === "error" ? row
          : { ...row, state: "error", text: formatErr(error) },
      ) });
    } finally {
      off?.();
    }
  }
}
