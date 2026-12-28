import { queryOptions } from "@tanstack/react-query";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { api, type sshconfig } from "@/api";
import { isSameConnection } from "@/utils/hostCardPoller";

export type HostQueryTarget = { host: string; connectionId: string };

export const CONNECTION_CHANGED = "主机连接已变化，请重新确认操作。";

// 随应用发布的内置版本，无需联网。
export const agentLatestQuery = queryOptions({
  queryKey: ["agent-latest"],
  queryFn: () => api.agentLatestVersion(),
  networkMode: "always",
  staleTime: Infinity,
});

// 应用页和组件页共用实例列表。同名主机换连接后，不能用旧列表生成新确认。
export function watchInstancesQuery(host: string, connectionId: string) {
  return queryOptions({
    queryKey: ["apps", host, connectionId],
    queryFn: () => api.agentWatchInstances(host),
  });
}

// 每次打开重新检查。同名主机更换地址、账号或代理后，旧结果失效，连接配置本身不进缓存键。
export function useHostConnections(hosts: readonly sshconfig.HostConfig[]) {
  const scope = useId();
  const [previous, setPrevious] = useState({ hosts, revision: 0 });
  if (previous.hosts !== hosts && (previous.hosts.length !== hosts.length ||
    hosts.some((host, index) => host.name !== previous.hosts[index]?.name || !isSameConnection(host, previous.hosts[index])))) {
    setPrevious({ hosts, revision: previous.revision + 1 });
  }
  // 原生调用不一定支持中止。换连接或离开页面后，旧请求不能再打开弹窗、提交或更新结果。
  const signal = useRef<AbortSignal | null>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    signal.current = controller.signal;
    return () => controller.abort();
  }, [previous.revision]);
  return { scope, revision: previous.revision, signal };
}
