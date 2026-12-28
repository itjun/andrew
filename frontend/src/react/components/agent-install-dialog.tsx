import { useStore } from "zustand";
import { lazy, memo, useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { VIRTUAL_LIST_THRESHOLD } from "@/react/lib/virtual-range";
import type { AgentInstallRow } from "@/utils/agentInstall";
import { agentInstall } from "@/react/state/agent-install";
import { Button } from "@/react/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/react/components/ui/dialog";

const AgentInstallProgress = lazy(() =>
  import("@/react/components/agent-install-progress").then(module => ({ default: module.AgentInstallProgress })),
);

const TaskRow = memo(function TaskRow({ row, index, total, top, measure }: {
  row: AgentInstallRow;
  index?: number;
  total?: number;
  top?: number;
  measure?: (element: HTMLDivElement | null) => void;
}) {
  const isFailed = row.state === "error";
  const isDone = row.state === "done";
  return (
    <div ref={measure} data-index={index} className="min-w-0 space-y-2.5"
      role={index === undefined ? undefined : "listitem"} aria-setsize={total}
      aria-posinset={index === undefined ? undefined : index + 1}
      style={top === undefined ? undefined : { position: "absolute", top, left: 0, width: "100%" }}>
      <div className="flex items-start justify-between gap-3 text-sm">
        <span className="min-w-0 break-all font-semibold">{row.host}</span>
        <span className={`shrink-0 text-xs ${isFailed ? "text-danger" : isDone ? "text-success-text" : "text-muted"}`}>
          {isDone ? "✓ 完成" : isFailed ? "× 失败" : row.state === "pending" ? "等待处理" : "处理中"}
        </span>
      </div>
      {row.action !== "uninstall" ? <AgentInstallProgress row={row} /> : null}
      <p role={index !== undefined ? undefined : isFailed ? "alert" : "status"}
        className={`break-words text-xs ${isFailed ? "text-danger" : "text-muted"}`}>
        {row.text}
      </p>
    </div>
  );
});

function BatchProgress({ rows }: { rows: AgentInstallRow[] }) {
  const container = useRef<HTMLDivElement>(null);
  const list = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: rows.length,
    getScrollElement: () => container.current,
    // 同批任务按提交顺序更新。用稳定的默认索引复用高度缓存，重试缩短列表时重新测量。
    estimateSize: () => rows[0].action === "uninstall" ? 46 : 88,
    initialRect: { width: 480, height: 420 },
    overscan: 4,
    gap: 20,
    // 长主机名和错误会换行。在末端补测高度时保留最后一行的可见位置。
    anchorTo: "end",
    measureElement: element => element.offsetHeight,
  });
  return (
    <div ref={container} className="mt-4 max-h-[min(52vh,420px)] overflow-auto"
      tabIndex={0} role="list" aria-label="Agent 处理进度"
      onKeyDown={event => {
        if ((event.key !== "Home" && event.key !== "End") || event.target !== event.currentTarget || event.defaultPrevented ||
            event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        // 跳转途中还会测出多行文本的实际高度，由虚拟列表校正首尾落点。
        event.preventDefault();
        if (event.key === "End") list.scrollToEnd({ behavior: "instant" });
        else list.scrollToOffset(0, { behavior: "instant" });
      }}>
      <div className="relative" style={{ height: list.getTotalSize() }}>
        {list.getVirtualItems().map(item => (
          <TaskRow key={item.key} row={rows[item.index]} index={item.index} total={rows.length}
            top={item.start} measure={list.measureElement} />
        ))}
      </div>
    </div>
  );
}

export function AgentInstallDialogHost() {
  const task = useStore(agentInstall.store);
  const client = useQueryClient();
  const isRunning = task.phase === "running";
  const isDone = task.phase === "done";
  const isVirtual = task.rows.length > VIRTUAL_LIST_THRESHOLD;
  const isUninstall = task.rows[0]?.action === "uninstall";
  const failed = task.rows.filter(row => row.state === "error");
  const completed = task.rows.reduce((count, row) => count + Number(row.state === "done"), 0);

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
        <DialogDescription aria-live={isVirtual ? "polite" : undefined}>
          {isRunning ? `正在处理，已结束 ${completed + failed.length}/${task.rows.length} 台`
            : `处理结束，${completed} 台完成${failed.length ? `，${failed.length} 台失败` : ""}`}
        </DialogDescription>
        {isVirtual ? (
          <>
            <BatchProgress key={task.rows.length} rows={task.rows} />
            <div role="alert" aria-atomic="false" aria-relevant="additions text" className="sr-only">
              {failed.map(row => <span key={row.host}>{row.host} 处理失败，{row.text}。</span>)}
            </div>
          </>
        ) : (
          <div className="mt-4 max-h-[min(52vh,420px)] space-y-5 overflow-auto">
            {task.rows.map(row => <TaskRow key={row.host} row={row} />)}
          </div>
        )}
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
