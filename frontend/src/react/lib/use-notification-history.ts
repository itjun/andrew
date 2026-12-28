import { CancelledError, queryOptions, useQuery, type QueryClient } from "@tanstack/react-query";
import { Events } from "@wailsio/runtime";
import { useEffect } from "react";
import { create } from "zustand";
import { api } from "@/api";
import { buildIncidents, type AlertEvent } from "@/react/lib/alert-incidents";
import { unreadIncidents } from "@/react/lib/notify-model";

export type AlertFocus = { host?: string; eventId?: string };
// 指定 ID 首次加载失败时仍保留定位。列表重试可以重新归类，手动切页或选行统一取消。
export const useAlertFocus = create<{ target?: AlertFocus & { isLocatingRow?: boolean } }>(() => ({}));

const alertHistoryQuery = queryOptions({
  queryKey: ["alerts"],
  networkMode: "always",
  queryFn: async () => {
    const events = await api.listAlertHistory(0);
    const incidents = buildIncidents(events);
    return { events, incidents, unread: unreadIncidents(incidents) };
  },
  staleTime: 10_000,
});

export async function resolveAlertFocus(client: QueryClient, target: AlertFocus) {
  const id = target.eventId?.trim();
  const host = target.host?.trim();
  if (!id && !host) return;
  const matches = (event: AlertEvent) => id ? event.id === id : event.host?.trim() === host;
  let history = client.getQueryData(alertHistoryQuery.queryKey);
  // 同主机的旧消息不代表这次通知。没有事件 ID 时等最新一次查询，复用在途读取。
  const isCached = !!id && history?.events.some(matches);
  const options = isCached ? alertHistoryQuery : { ...alertHistoryQuery, staleTime: 0 };
  for (;;) {
    try {
      history = await client.fetchQuery(options);
      break;
    } catch (error) {
      // 连续通知会用新查询接替前一次刷新。接着等新请求，不让旧缓存抢先改变选中项。
      if (error instanceof CancelledError && client.getQueryState(options.queryKey)?.fetchStatus === "fetching") continue;
      // 只给出主机名时，旧缓存里的同名未读事件可能属于另一次告警。
      if (!id) return;
      history = client.getQueryData(options.queryKey);
      break;
    }
  }
  const events = history?.events;
  const unread = !id && events?.find(event => matches(event) && !event.read);
  const event = unread || events?.find(matches);
  return { id: event?.id || id, kind: event?.kind || "" };
}

const emptyUnread = unreadIncidents([]);
const emptyIncidents: ReturnType<typeof buildIncidents> = [];

/** 一级栏负责刷新事件；所有通知视图共享同一份缓存与未读口径。 */
export function useNotificationHistory(observe = false) {
  const query = useQuery({
    ...alertHistoryQuery,
    refetchInterval: observe ? 15_000 : false,
  });
  const { refetch } = query;
  useEffect(() => {
    if (!observe) return;
    const refresh = () => {
      void refetch();
    };
    window.addEventListener("alerts-changed", refresh);
    const off = Events.On("alert-history-updated", refresh);
    return () => {
      window.removeEventListener("alerts-changed", refresh);
      off();
    };
  }, [observe, refetch]);
  return {
    data: query.data?.events,
    incidents: query.data?.incidents ?? emptyIncidents,
    unread: query.data?.unread ?? emptyUnread,
    error: query.error, isPending: query.isPending, isSuccess: query.isSuccess, refetch,
  };
}
