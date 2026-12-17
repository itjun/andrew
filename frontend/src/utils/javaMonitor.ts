import type { agentapi, notifysubs } from "@/api";
import type { Instance } from "./componentMonitor";

export type JavaRule = notifysubs.JavaSubscription;
export type Frame = agentapi.JavaFrame;
export type JavaGroup = {
  id: string;
  key: string;
  name: string;
  rule?: JavaRule;
  rows: Instance[];
};

export function groupJava(rows: Instance[], rules: JavaRule[]) {
  const groups = new Map<string, JavaGroup>();
  for (const rule of rules) {
    groups.set(rule.key, { id: rule.key, key: rule.key, name: rule.name, rule, rows: [] });
  }
  for (const row of rows) {
    const key = row.javaKey || "";
    // 只有明示的 Spring 名称或用户确认的匹配条件可归组。
    const id = key.startsWith("spring:") || groups.has(key) ? key : "process:" + row.pid + ":" + row.start;
    const group: JavaGroup = groups.get(id) ?? { id, key, name: row.name, rows: [] };
    group.rows.push(row);
    groups.set(id, group);
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function javaRun(bootId: string, p: { pid: number; start: string }) {
  return [bootId, p.pid, p.start].join(":");
}

type Alarm = "offline" | "shortage";
export type JavaState = {
  ts: number;
  runs: string[];
  since?: number;
  alarm?: Alarm;
  pending?: Alarm;
};
export type JavaEvent = Alarm | "recover" | "restart";

export function evaluateJava(rule: JavaRule, prev: JavaState | undefined, frame: Frame): { state: JavaState; event?: JavaEvent } {
  if (prev && frame.ts <= prev.ts) return { state: prev };
  const processes = (frame.processes || []).filter((p) => p.key === rule.key);
  const runs = processes.map((p) => javaRun(frame.bootId, p));
  const continuous = prev && frame.ts - prev.ts <= 40;
  const state: JavaState = { ts: frame.ts, runs, alarm: prev?.alarm };
  if (frame.error) return { state: { ...state, runs: [] } };
  const count = runs.length;
  const pending = count === 0 ? (rule.offline ? "offline" : undefined)
    : count < rule.minimum && rule.shortage ? "shortage" : undefined;
  if (pending) {
    state.pending = pending;
    state.since = continuous && prev.pending ? prev.since ?? frame.ts : frame.ts;
    if (frame.ts - state.since >= rule.grace && (!state.alarm || (pending === "offline" && state.alarm !== "offline"))) {
      state.alarm = pending;
      return { state, event: pending };
    }
    return { state };
  }
  if (count === 0) return { state };
  if (state.alarm) {
    state.alarm = undefined;
    return { state, event: rule.recover ? "recover" : undefined };
  }
  if (rule.restart && continuous && runs.length &&
      (prev.pending || (prev.runs.some((id) => !runs.includes(id)) && runs.some((id) => !prev.runs.includes(id))))) {
    return { state, event: "restart" };
  }
  return { state };
}

export function javaSeries(frames: Frame[], run = "") {
  return frames.map((f) => {
    const processes = (f.processes || []).filter((p) => !run || javaRun(f.bootId, p) === run);
    const empty = f.error || !processes.length;
    return {
      ts: f.ts,
      count: f.error ? null : processes.length,
      cpu: empty || processes.some((p) => p.cpu == null) ? null : processes.reduce((sum, p) => sum + (p.cpu ?? 0), 0),
      rss: empty ? null : processes.reduce((sum, p) => sum + p.rss, 0),
    };
  });
}
