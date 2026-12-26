import { queryOptions, useQuery, type QueryClient } from "@tanstack/react-query";
import { Events } from "@wailsio/runtime";
import { useEffect } from "react";
import { create } from "zustand";
import { api } from "@/api";
import { buildIncidents, type AlertEvent } from "@/react/lib/alert-incidents";
import { unreadIncidents } from "@/react/lib/notify-model";

export type AlertFocus = { host?: string; eventId?: string };
export const useAlertFocus = create<{ target?: AlertFocus }>(() => ({}));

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
  try {
    const isCached = history?.events.some(matches);
    history = await client.fetchQuery(isCached ? alertHistoryQuery : { ...alertHistoryQuery, staleTime: 0 });
  } catch {
    // 消息页会显示查询错误，仍可按缓存或明确的 ID 定位。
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
