import type { HostQueryTarget } from "@/react/lib/host-queries";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/react/components/ui/table";
import { CancelledError, queryOptions, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/api";
import { FileSearch } from "lucide-react";
import { Notice, Page } from "@/react/components/page";
import { Button } from "@/react/components/ui/button";
import { PhysicalDiskRows } from "@/react/components/overview/overview-parts";
import { Meter } from "@/react/components/ui/meter";
import { isDiskFull, mountDisks, physicalDisks } from "@/utils/alerts";
import { selectAlertBands, useSettings } from "@/react/state/settings";
import { percentBands, resolveAlertBands } from "@/utils/alert-bands";
import { formatBytes, formatErr } from "@/utils/format";

const LARGE_FILES_LIMIT = 10;

function largestFilesQuery(host: string, connectionId: string, mount: string) {
  return queryOptions({
    queryKey: ["largest-files", host, connectionId, mount, LARGE_FILES_LIMIT],
    enabled: false, retry: false, gcTime: 0, networkMode: "always",
    queryFn: async ({ signal }) => {
      const result = await api.collectLargestFiles(host, mount, LARGE_FILES_LIMIT).cancelOn(signal);
      if (!result) throw new Error("扫描未返回结果");
      return result;
    },
  });
}

export function DiskPage(target: HostQueryTarget) {
  return <HostDiskPage key={target.connectionId} {...target} />;
}

function HostDiskPage({ host, connectionId }: HostQueryTarget) {
  const disks = useQuery({
    queryKey: ["disks", host, connectionId],
    queryFn: () => api.collectDisks(host),
    refetchInterval: 15000,
  });
  const [selectedMount, setSelectedMount] = useState<string | null>(null);
  const thresholds = resolveAlertBands(host, useSettings(selectAlertBands));
  const bands = percentBands(thresholds);
  const physDisks = physicalDisks(disks.data);
  const mounts = mountDisks(disks.data);
  const client = useQueryClient();
  const roots = [...new Set(mounts.map(disk => disk.mount))];
  // 只订阅各分区的结果。扫描由按钮启动，失去最后一个观察者时自动取消 Wails 任务。
  const scans = useQueries({ queries: roots.map(mount => largestFilesQuery(host, connectionId, mount)) });
  const byMount = new Map(roots.map((mount, index) => [mount, scans[index]]));
  const scanningMount = roots.find(mount => byMount.get(mount)?.isFetching);

  function scan(mount: string) {
    if (client.isFetching({ queryKey: ["largest-files", host, connectionId] })) return;
    setSelectedMount(mount);
    void byMount.get(mount)?.refetch({ cancelRefetch: false });
  }

  function cancel(mount: string) {
    const { queryKey } = largestFilesQuery(host, connectionId, mount);
    void client.cancelQueries({ queryKey }, { revert: false });
  }

  const activeMount = roots.find(mount => mount === selectedMount) ?? roots[0];
  const selected = byMount.get(activeMount);
  const selectedResult = selected?.isSuccess && !selected.isFetching ? selected.data : undefined;
  const selectedError = selected?.error instanceof CancelledError ? "扫描已取消"
    : selected?.isError && !selected.isFetching ? `扫描失败：${formatErr(selected.error)}` : "";
  const isSelectedScanning = !!selected?.isFetching;
  const files = [...(selectedResult?.files || [])].sort((a, b) => b.size - a.size);

  return (
    <Page title="磁盘" onRefresh={async () => { await disks.refetch({ throwOnError: true }); return true; }}>
      {disks.error ? <Notice text={formatErr(disks.error)} /> : null}
      <div className="flex flex-col gap-section">
        <section aria-label="物理磁盘">
          <h2 className="mb-3 text-sm font-semibold">物理磁盘</h2>
          {physDisks.length ? <PhysicalDiskRows disks={physDisks} bands={bands} /> : <p className="text-sm text-muted">{disks.isLoading ? "加载中…" : "未采集到物理磁盘"}</p>}
        </section>
        <section aria-label="分区">
          <h2 className="mb-3 text-sm font-semibold">分区</h2>
          {isDiskFull(disks.data, thresholds) ? <Notice text={`有分区使用率达到 ${bands.danger}%`} tone="warning" /> : null}
          <div className="overflow-x-auto">
            <Table className="min-w-[720px]">
              <TableHeader className="text-xs text-muted"><TableRow className="h-table-head border-b border-line">
                <TableHead className="px-3">挂载点</TableHead><TableHead className="px-3">设备</TableHead><TableHead className="px-3">类型</TableHead>
                <TableHead className="px-3 text-right">已用 / 总量</TableHead><TableHead className="w-56 px-3">使用率</TableHead><TableHead className="w-32 px-3 text-right">操作</TableHead>
              </TableRow></TableHeader>
              <TableBody>{mounts.map((d) => {
                const result = byMount.get(d.mount)!;
                const status = result.isFetching ? "扫描中…" : result.error instanceof CancelledError ? "扫描已取消"
                  : result.isError ? "扫描失败" : result.data ? result.data.incomplete ? "部分结果" : "扫描完成" : "尚未扫描";
                return <TableRow key={`${d.mount}-${d.filesystem}`} className={`h-table-row border-b border-line ${activeMount === d.mount ? "bg-item-selected" : "hover:bg-item-hover"}`}>
                  <TableCell className="px-3 py-2">
                    <Button variant="link" aria-pressed={activeMount === d.mount} className="max-w-64 truncate text-left font-mono text-accent" data-tip-overflow data-tip={d.mount} onClick={() => setSelectedMount(d.mount)}>
                      {d.mount || "—"}{d.mount === "/" ? <span className="ml-2 font-sans text-ink">根目录</span> : null}
                    </Button>
                    <div className="text-xs text-muted">{status}</div>
                  </TableCell>
                  <TableCell className="px-3 font-mono">{d.filesystem}</TableCell><TableCell className="px-3">{d.fsType || "—"}</TableCell>
                  <TableCell className="whitespace-nowrap px-3 text-right font-mono">{formatBytes(d.used)} / {formatBytes(d.total)}</TableCell>
                  <TableCell className="px-3"><Meter bands={bands} value={d.percent} className="w-full" /></TableCell>
                  <TableCell className="px-3 text-right">{scanningMount === d.mount ? (
                    <Button size="sm" onClick={event => { if (event.detail <= 1) cancel(d.mount); }}>取消扫描</Button>
                  ) : (
                    <Button size="sm" variant="primary" disabled={!!scanningMount} onClick={() => scan(d.mount)}>{result.isError ? "重试扫描" : result.data ? "重新扫描" : "扫描大文件"}</Button>
                  )}</TableCell>
                </TableRow>;
              })}</TableBody>
            </Table>
          </div>
          {!mounts.length ? <p className="py-4 text-sm text-muted">{disks.isLoading ? "加载中…" : "暂无分区数据"}</p> : null}
        </section>
        <section aria-label="磁盘检查结果" className="min-w-0 border-t border-line pt-5">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3">
            <h2 className="text-sm font-semibold">大文件 Top {LARGE_FILES_LIMIT}<span className="ml-3 font-normal text-muted">当前分区 <span className="font-mono">{activeMount || "—"}</span></span></h2>
            <p role="status" className="text-xs text-muted">
              {isSelectedScanning ? "正在扫描，可能需要几十秒…" : selectedError ? selectedError === "扫描已取消" ? "扫描已取消" : "扫描未完成" : selectedResult ? `${selectedResult.incomplete ? "部分结果" : "扫描完成"}　${files.length} 个文件　耗时 ${(selectedResult.elapsedMs / 1000).toFixed(1)} 秒` : "尚未扫描此分区"}
            </p>
          </div>
              {selectedError && selectedError !== "扫描已取消" ? (
                <div className="mb-4 space-y-2"><Notice text="扫描失败，请查看错误详情后重试。" /><details className="text-xs text-muted"><summary className="cursor-pointer">错误详情</summary><p className="mt-2 whitespace-pre-wrap break-all select-text">{selectedError}</p></details></div>
              ) : null}
              {selectedResult?.incomplete ? <div className="mb-4"><Notice text={selectedResult.message || "扫描超时，结果可能不完整"} tone="warning" /></div> : null}
              {scanningMount && !isSelectedScanning ? <p className="mb-4 text-xs text-muted">正在扫描 {scanningMount}，可切回该分区查看或取消。</p> : null}
              {selectedResult && !isSelectedScanning ? files.length ? (
                <div className="overflow-x-auto">
                  <Table className="min-w-[580px] table-fixed">
                    <TableHeader className="text-xs text-muted"><TableRow className="h-table-head border-b border-line">
                      <TableHead className="w-12 px-2 text-center font-semibold">序</TableHead><TableHead className="px-3 font-semibold">文件路径</TableHead><TableHead className="w-32 px-3 text-right font-semibold">大小</TableHead>
                    </TableRow></TableHeader>
                    <TableBody>{files.map((file, index) => (
                      <TableRow key={file.path} className="h-table-row border-b border-line">
                        <TableCell className="px-2 text-center font-mono text-xs text-muted">{index + 1}</TableCell>
                        <TableCell className="px-3 font-mono"><span className="inline-block max-w-full select-text truncate align-middle" data-tip={file.path} data-tip-overflow="">{file.path}</span></TableCell>
                        <TableCell className="px-3 text-right font-mono tabular-nums">{formatBytes(file.size)}</TableCell>
                      </TableRow>
                    ))}</TableBody>
                  </Table>
                </div>
              ) : <p className="py-8 text-sm text-muted">{selectedResult.message || "没有找到文件"}</p> : !isSelectedScanning && !selectedError ? <div className="flex min-h-48 flex-col items-center justify-center gap-3 text-sm text-muted"><FileSearch aria-hidden className="size-8" /><p>{activeMount ? "点击分区后的扫描按钮，查看占用空间最大的 10 个文件。" : "暂无可扫描的挂载分区。"}</p></div> : null}
        </section>
      </div>
    </Page>
  );
}
