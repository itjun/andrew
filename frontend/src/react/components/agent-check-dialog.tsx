import { useFlashMessage } from "@/react/lib/use-flash-message";
import { useStore } from "zustand";
import { lazy, startTransition, Suspense, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api";
import { agentLatestQuery, useHostConnections } from "@/react/lib/host-queries";
import { useSession } from "@/react/state/session";
import { AgentCheckReport } from "@/react/components/agent-check-report";
import { Button, type ButtonProps } from "@/react/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "@/react/components/ui/dialog";
import { formatErr } from "@/utils/format";
import { agentRepairFor } from "@/utils/agentInstall";
import { agentInstall, confirmAgentUninstall } from "@/react/state/agent-install";

const loadFleetDialog = () => import("@/react/components/agent-fleet-check-dialog");
const FleetDialog = lazy(() => loadFleetDialog().then(module => ({ default: module.AgentFleetCheckDialog })));

function prepareFleetDialog() {
  void loadFleetDialog().catch(error => console.warn("预加载检查表失败，点击时会重新加载", error));
}

// 开关只更新按钮和弹窗，避免每次重绘整个机柜。批量检查的表格按需加载。
export function AgentFleetCheckButton({ hosts, latestVersion, disabled, ...props }: {
  hosts: string[];
  latestVersion: string;
} & Pick<ButtonProps, "size" | "className" | "disabled">) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <Button {...props} disabled={disabled || !hosts.length} onPointerEnter={prepareFleetDialog}
        onFocus={prepareFleetDialog} onClick={() => startTransition(() => setIsOpen(true))}>
        检查 Agent
      </Button>
      <Suspense fallback={null}>
        {isOpen && <FleetDialog hosts={hosts} latestVersion={latestVersion} onClose={() => setIsOpen(false)} />}
      </Suspense>
    </>
  );
}

export function AgentCheckDialog({ host, onClose }: { host: string; onClose: () => void }) {
  return (
    <Dialog open={!!host} onOpenChange={isOpen => { if (!isOpen) onClose(); }}>
      {host ? <AgentCheckContent key={host} host={host} onClose={onClose} /> : null}
    </Dialog>
  );
}

function AgentCheckContent({ host, onClose }: { host: string; onClose: () => void }) {
  const client = useQueryClient();
  const connection = useSession().hostsByName.get(host);
  const connectionId = connection?.connectionId ?? "";
  const { scope, revision, signal } = useHostConnections(connection ? [connection] : []);
  const queryKey = ["agent-check", host, scope, revision];
  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      if (!connection) throw new Error("主机不存在，请刷新主机列表");
      const result = await api.checkAgent(host, connectionId);
      signal.throwIfAborted();
      return result;
    },
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const isChecking = query.isPending || query.fetchStatus !== "idle";
  const report = query.isSuccess && query.isFetchedAfterMount && !isChecking ? query.data : undefined;
  // 复查已经开始但 React 尚未更新按钮时，也不能按旧报告操作。
  function isCurrent() {
    const current = client.getQueryState(queryKey);
    return !!report && current?.status === "success" && current.fetchStatus === "idle" && current.data === report;
  }
  const flash = useFlashMessage();
  const isInstalling = useStore(agentInstall.store, task => task.phase === "running");
  const latest = useQuery(agentLatestQuery);
  const repair = report ? agentRepairFor(report, latest.isSuccess ? latest.data : "") : "none";

  return (
    <DialogContent aria-describedby={undefined} className="w-[min(560px,calc(100vw-32px))]">
      <DialogTitle className="break-words text-base font-semibold text-ink">检查 Agent {host}</DialogTitle>
      {isChecking ? (
        <p role="status" className="mt-4 text-sm text-muted">正在检查 Agent…</p>
      ) : query.isError ? (
        <p role="alert" className="mt-4 whitespace-pre-wrap break-words text-sm text-danger">
          检查失败：{formatErr(query.error)}
        </p>
      ) : report ? <AgentCheckReport report={report} /> : null}
      <DialogFooter>
        <Button disabled={isChecking} onClick={() => void query.refetch({ cancelRefetch: false })}>
          {isChecking ? "检查中" : "重新检查"}
        </Button>
        <Button onClick={onClose}>关闭</Button>
        {report?.binaryState === "installed" ? <Button disabled={isInstalling} onClick={async () => {
          if (await confirmAgentUninstall([{ host, connectionId, action: "uninstall" }], signal, isCurrent, flash)) onClose();
        }}>卸载</Button> : null}
        {repair !== "none" ? <Button variant="primary" disabled={isInstalling} onClick={() => {
          if (!isCurrent()) return;
          void agentInstall.run([{ host, connectionId, action: repair }]);
          onClose();
        }}>立即处理</Button> : null}
      </DialogFooter>
    </DialogContent>
  );
}
