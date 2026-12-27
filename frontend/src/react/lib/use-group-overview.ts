import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { api, type agentcli, type sshconfig } from "@/api";
import { checkAgentFleet } from "@/utils/agentFleetCheck";
import { agentLatestQuery, useHostConnections } from "./host-queries";

type AgentStatuses = Map<string, agentcli.Status | null>;

// 分组切换会卸载页面，仍在等待原生返回的请求要继续占用本窗口的名额。
const inFlight = new Set<Promise<void>>();

export function useGroupOverview(groupId: string, hosts: sshconfig.HostConfig[]) {
  const { scope, revision, signal } = useHostConnections(hosts);
  const latestAgentVersion = useQuery(agentLatestQuery).data || "";
  const [isRefreshing, setRefreshing] = useState(false);
  const forceNext = useRef(false);
  const overview = useQuery({
    queryKey: ["group-overview", groupId, scope, revision],
    queryFn: () => api.listOneGroupOverview(groupId),
    refetchInterval: 5000, gcTime: 0,
  });

  const statuses = useQuery({
    queryKey: ["agent-status", "group", groupId, scope, revision],
    initialData: (): AgentStatuses => new Map(),
    initialDataUpdatedAt: 0,
    gcTime: 0, retry: false, refetchOnWindowFocus: false,
    queryFn: async ({ client, queryKey, signal }) => {
      const isForced = forceNext.current;
      forceNext.current = false;
      const names = [...new Set(hosts.map(host => host.name))];
      const results = new Map(client.getQueryData<AgentStatuses>(queryKey));
      // 同帧返回的状态只刷新一次表格，慢主机不阻塞其它行。
      let frame = 0;
      try {
        await checkAgentFleet(names, host => api.agentStatus(host, isForced), (host, result) => {
          results.set(host, "report" in result ? result.report : null);
          if (!frame) frame = requestAnimationFrame(() => {
            frame = 0;
            if (!signal.aborted) client.setQueryData(queryKey, new Map(results));
          });
        }, () => signal.aborted, inFlight);
        signal.throwIfAborted();
        return results;
      } finally {
        cancelAnimationFrame(frame);
      }
    },
  });

  async function refreshAll() {
    const request = signal.current;
    forceNext.current = true;
    setRefreshing(true);
    try {
      const [snapshots, updated] = await Promise.all([overview.refetch(), statuses.refetch()]);
      if (request?.aborted) return;
      if (!snapshots.isSuccess || !updated.isSuccess ||
        snapshots.data.hosts?.some(host => host.error && !host.notInstalled) ||
        hosts.some(host => {
          const status = updated.data.get(host.name);
          return !status?.ok && !status?.notInstalled;
        })) throw new Error("部分主机状态刷新失败");
      return true;
    } finally {
      forceNext.current = false;
      setRefreshing(false);
    }
  }

  return { overview, agentStatuses: statuses.data, latestAgentVersion, isRefreshing, refreshAll };
}
