/** 可订阅应用探活通知的服务清单（与 watch.yml 默认服务、AppsView 一致） */

export const WATCH_SERVICE_ORDER = [
  "im",
  "std",
  "zhetai",
  "fpl",
  "ai-agent",
  "sapi-agent",
] as const;

export type WatchServiceName = (typeof WATCH_SERVICE_ORDER)[number];

export type WatchServiceGroupKey = "pro" | "private" | "other";

export interface WatchServiceMeta {
  name: WatchServiceName;
  /** 展示名；默认与 name 相同 */
  label: string;
  group: WatchServiceGroupKey;
  runtime: "java" | "bun";
}

export const WATCH_SERVICE_META: WatchServiceMeta[] = [
  { name: "im", label: "im", group: "pro", runtime: "java" },
  { name: "std", label: "std", group: "pro", runtime: "java" },
  { name: "zhetai", label: "zhetai", group: "private", runtime: "java" },
  { name: "fpl", label: "fpl", group: "private", runtime: "java" },
  { name: "ai-agent", label: "ai-agent", group: "other", runtime: "bun" },
  { name: "sapi-agent", label: "sapi-agent", group: "other", runtime: "java" },
];

const KNOWN = new Set<string>(WATCH_SERVICE_ORDER);

export function isWatchServiceName(v: unknown): v is WatchServiceName {
  return typeof v === "string" && KNOWN.has(v);
}

export function watchServiceSortKey(name: string): number {
  const idx = WATCH_SERVICE_ORDER.indexOf(name as WatchServiceName);
  if (idx >= 0) return idx;
  return WATCH_SERVICE_ORDER.length + 1;
}

/** 告警历史 / 企微 kind：app:<service> */
export function appAlertKind(service: string): string {
  return `app:${(service || "").trim()}`;
}

export function parseAppAlertKind(kind: string): string {
  const k = (kind || "").trim();
  if (k.startsWith("app:")) return k.slice(4);
  return "";
}
