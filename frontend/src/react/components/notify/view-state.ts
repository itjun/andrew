import { create, createStore } from "zustand";
import type { Incident } from "@/react/lib/alert-incidents";
import type { NotifySource } from "@/react/lib/notify-model";

export type StatusFilter = "all" | "open" | "closed" | "unclosed";
export type MessageView = {
  kindFilter: string;
  statusFilter: StatusFilter;
  unreadOnly: boolean;
  // 空串沿用首次进入时的预览，null 表示退回列表，等待主动选择。
  selectedId: string | null;
  scrollTop: number;
  detailOpen: boolean;
};
export const INITIAL_MESSAGE_VIEW: MessageView = {
  kindFilter: "all",
  statusFilter: "all",
  unreadOnly: false,
  selectedId: "",
  scrollTop: 0,
  detailOpen: false,
};

// 保持现有 sessionStorage 的键名和扁平数据格式，每个窗口按消息来源单独记忆。
function createView<T extends object>(key: string, initial: T) {
  const name = `1pannel.notify.${key}`;
  const store = createStore<T>(() => {
    try {
      const saved = sessionStorage.getItem(name);
      if (saved) return { ...initial, ...JSON.parse(saved) };
    } catch {
      // 损坏的旧记录按默认值打开。
    }
    return initial;
  });
  store.subscribe(value => {
    try {
      sessionStorage.setItem(name, JSON.stringify(value));
    } catch {
      // 存储不可用时仍保留窗口内状态。
    }
  });
  return store;
}

export const messageViews = {
  metricMessages: createView("metricMessages", INITIAL_MESSAGE_VIEW),
  appMessages: createView("appMessages", INITIAL_MESSAGE_VIEW),
  certMessages: createView("certMessages", INITIAL_MESSAGE_VIEW),
};

export const subscriptionViews = {
  metricSubs: createView("metricSubs", { groupFilter: "all", scrollTop: 0, scrollLeft: 0 }),
  appSubs: createView("appSubs", { groupFilter: "all", scrollTop: 0, scrollLeft: 0 }),
};

export const ruleViews = {
  metric: createView("rules-metric", { scrollTop: 0 }),
  app: createView("rules-app", { scrollTop: 0 }),
  cert: createView("rules-cert", { scrollTop: 0 }),
};

type SubscriptionFocus = { host: string; field: string; javaKey?: string };
export const useSubscriptionFocus = create<Partial<Record<NotifySource, SubscriptionFocus>>>(() => ({}));

export function setSubscriptionFocus(source: NotifySource, incident?: Incident) {
  useSubscriptionFocus.setState({
    [source]: incident
      ? {
          host: incident.host,
          field: source === "app" ? incident.service : incident.kind,
          javaKey: incident.kind.startsWith("app:java:") ? incident.kind.slice("app:java:".length) : undefined,
        }
      : undefined,
  });
}
