import { useStore } from "zustand";
import { lazy, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { agentInstall } from "@/react/state/agent-install";
import { Button } from "@/react/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/react/components/ui/dialog";

const AgentInstallProgress = lazy(() =>
  import("@/react/components/agent-install-progress").then(module => ({ default: module.AgentInstallProgress })),
);

export function AgentInstallDialogHost() {
  const task = useStore(agentInstall.store);
  const client = useQueryClient();
  const isRunning = task.phase === "running";
  const isDone = task.phase === "done";
  const isUninstall = task.rows.some(row => row.action === "uninstall");
  const failed = task.rows.filter(row => row.state === "error");
  const completed = task.rows.filter(row => row.state === "done").length;

  useEffect(() => {
    if (task.phase !== "done") return;
    for (const key of ["agent-status", "overview", "disks", "net", "group-overview"]) {
      void client.invalidateQueries({ queryKey: [key] });
    }
  }, [client, task.phase]);

  return (
    <Dialog open={task.phase !== "idle"} onOpenChange={isOpen => { if (!isOpen) agentInstall.close(); }}>
      <DialogContent className="w-[min(560px,calc(100vw-32px))]"
        onEscapeKeyDown={event => { if (isRunning) event.preventDefault(); }}
        onPointerDownOutside={event => { if (isRunning) event.preventDefault(); }}>
        <DialogTitle>{isUninstall ? "卸载 Agent" : "处理 Agent"}</DialogTitle>
        <DialogDescription>
          {isRunning ? `正在处理，已结束 ${completed + failed.length}/${task.rows.length} 台`
            : `处理结束，${completed} 台完成${failed.length ? `，${failed.length} 台失败` : ""}`}
        </DialogDescription>
        <div className="mt-4 max-h-[min(52vh,420px)] space-y-5 overflow-auto">
          {task.rows.map(row => (
            <div key={row.host} className="min-w-0 space-y-2.5">
              <div className="flex items-start justify-between gap-3 text-sm">
                <span className="min-w-0 break-all font-semibold">{row.host}</span>
                <span className={`shrink-0 text-xs ${row.state === "error" ? "text-danger" : row.state === "done" ? "text-success-text" : "text-muted"}`}>
                  {row.state === "done" ? "✓ 完成" : row.state === "error" ? "× 失败" : row.state === "pending" ? "等待处理" : "处理中"}
                </span>
              </div>
              {row.action !== "uninstall" ? <AgentInstallProgress row={row} /> : null}
              <p role={row.state === "error" ? "alert" : "status"}
                className={`break-words text-xs ${row.state === "error" ? "text-danger" : "text-muted"}`}>
                {row.text}
              </p>
            </div>
          ))}
        </div>
        <DialogFooter>
          {isRunning ? <Button variant="primary" disabled>处理中</Button> : isDone ? <>
            {failed.length ? <Button onClick={() => agentInstall.retryFailed()}>重试失败主机</Button> : null}
            <Button variant="primary" onClick={() => agentInstall.close()}>完成</Button>
          </> : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
