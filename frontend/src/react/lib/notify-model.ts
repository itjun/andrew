import type { NotifySection } from "@/react/state/session";
import { dayKey, isAppKind, type Incident } from "@/react/lib/alert-incidents";

export type NotifySource = "metric" | "app" | "cert";
export type MessageSection = "metricMessages" | "appMessages" | "certMessages";

export const NOTIFY_SOURCE = {
  metric: {
    label: "主机系统",
    title: "主机系统消息",
    messages: "metricMessages",
    subscriptions: "metricSubs",
    rules: "metricRules",
    subscriptionLabel: "主机订阅",
  },
  app: {
    label: "应用服务",
    title: "应用服务消息",
    messages: "appMessages",
    subscriptions: "appSubs",
    rules: "appRules",
    subscriptionLabel: "应用订阅",
  },
  cert: {
    label: "证书提醒",
    title: "证书提醒消息",
    messages: "certMessages",
    subscriptions: "certRules",
    rules: "certRules",
    subscriptionLabel: "提醒规则",
  },
} as const;

/** 未知的旧系统事件仍保留在主机系统，不能因新分类丢掉历史。 */
export function notifySourceOf(kind: string): NotifySource {
  if (kind === "cert") return "cert";
  return isAppKind(kind) ? "app" : "metric";
}

export function messageSectionOf(kind: string): MessageSection {
  return NOTIFY_SOURCE[notifySourceOf(kind)].messages;
}

export function sourceForSection(section: NotifySection): NotifySource {
  if (section.startsWith("app")) return "app";
  if (section.startsWith("cert")) return "cert";
  return "metric";
}

export function unreadIncidents(incidents: Incident[]) {
  const counts: Record<NotifySource, number> = { metric: 0, app: 0, cert: 0 };
  for (const incident of incidents)
    if (incident.unread) counts[notifySourceOf(incident.kind)]++;
  return counts;
}

export function unreadEventIds(
  incidents: Incident[],
  events: { id: string; read: boolean }[],
): string[] {
  const ids = new Set(incidents.flatMap((incident) => incident.eventIds));
  return events
    .filter((event) => ids.has(event.id) && !event.read)
    .map((event) => event.id);
}

export function selectedIncident(
  visible: Incident[],
  selectedId: string | null,
  focusId: string,
): Incident | undefined {
  if (focusId) return visible.find(incident => incident.id === focusId);
  if (selectedId === null) return undefined;
  if (!selectedId) return visible[0];
  return visible.find(incident => incident.id === selectedId);
}

type DayRow = { headerIndex: number; key: string; day: number; count: number };
type MessageRow = { headerIndex: number; key: string; incident: Incident; position: number };

/** 日期标题和事件使用同一条滚动轴，定位与吸顶使用同一份索引。 */
export function messageListRows(incidents: Incident[]) {
  const rows: (DayRow | MessageRow)[] = [];
  const indexById = new Map<string, number>();
  let header: DayRow | undefined;
  for (const incident of incidents) {
    const day = dayKey(incident.startAt || incident.lastAt);
    if (!header || header.day !== day) {
      header = { day, key: `day:${incident.id}`, count: 0, headerIndex: rows.length };
      rows.push(header);
    }
    header.count++;
    indexById.set(incident.id, rows.length);
    rows.push({ incident, key: `message:${incident.id}`, headerIndex: header.headerIndex, position: indexById.size });
  }
  return { rows, indexById };
}
