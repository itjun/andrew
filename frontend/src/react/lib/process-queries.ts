import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { api, type monitor } from "@/api";

export const processIdentityHint = "无法核对进程身份，请升级 Agent 后重试";

export type ProcessRow = Pick<monitor.RuntimeProc, "pid" | "identity" | "args" | "user" | "elapsed" | "entry" | "container">;

// 同一 PID 可以在两次轮询之间被复用。旧版 Agent 仅能用命令和时长识别详情变化。
export function isSameProcess(target: ProcessRow, current?: ProcessRow) {
  return current?.pid === target.pid && current.identity === target.identity &&
    current.args === target.args && current.user === target.user &&
    current.entry === target.entry && current.container === target.container &&
    (current.elapsed ?? 0) >= (target.elapsed ?? 0);
}

export function runtimeProcessesQuery(host: string, runtime: string, connectionId: string) {
  return queryOptions({
    queryKey: ["runtime", host, runtime, connectionId],
    queryFn: () => api.collectRuntimeProcs(host, runtime, connectionId),
    gcTime: 0, retry: false, networkMode: "always",
  });
}

export function processDetailQuery(host: string, pid: number, connectionId: string, identity?: string) {
  return queryOptions({
    queryKey: ["process-detail", host, pid, connectionId, identity],
    queryFn: async ({ signal }) => {
      // 最后一个详情视图关闭时丢弃未完成的查询，避免复用该 PID 的新进程接收旧详情。
      const detail = await api.collectJavaDetail(host, pid, connectionId);
      signal.throwIfAborted();
      return detail;
    },
    gcTime: 0, retry: false, networkMode: "always", refetchOnWindowFocus: false,
  });
}

export async function refreshProcesses(client: QueryClient, host: string, pid: number) {
  await Promise.all([
    client.invalidateQueries({ queryKey: ["procs", host] }),
    client.invalidateQueries({ queryKey: ["runtime", host] }),
    client.invalidateQueries({ queryKey: ["process-detail", host, pid], refetchType: "none" }),
  ]);
}
