import { Input } from "@/react/components/ui/input";
import { Table, TableHeader, TableRow, TableHead, VirtualTableBody, TableCell, VIRTUAL_TABLE_THRESHOLD } from "@/react/components/ui/table";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Shield, TriangleAlert } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { useTable } from "@tanstack/react-table";
import { expandedTableFeatures } from "@/utils/tableFeatures";
import { api } from "@/api";
import { OverviewTable } from "@/react/components/overview/overview-parts";
import { Button } from "@/react/components/ui/button";
import { Meter } from "@/react/components/ui/meter";
import { RadioGroup } from "@/react/components/ui/radio-group";
import { Badge } from "@/react/components/ui/badge";
import { Notice, Page } from "@/react/components/page";
import { formatBytes, formatBytesSI, formatErr } from "@/utils/format";
import { storagePathCrumbs } from "@/utils/storagePath";
import { diskMountPercent } from "./disk-utils";
import { LocalPhysicalDiskRows } from "./physical-disk-rows";
import { refreshLocalMetrics, useLocalMetrics } from "./use-local-metrics";
import { LocalAppIcon } from "./app-icon";
import { FullDiskAccessDialog } from "./full-disk-access-dialog";
import { useLocalStorageScan } from "./use-local-storage-scan";

/* 表头统一：36px、12px 次文字、无底色 + 下方 1px line（docs/design/specification.md §4.4） */
const THEAD_ROW_CLASS = "h-table-head border-b border-line text-xs font-semibold text-muted";

type TabId = "apps" | "tree" | "large";

const TAB_OPTIONS: { value: TabId; label: string }[] = [
  { value: "apps", label: "应用占用" },
  { value: "tree", label: "目录" },
  { value: "large", label: "大文件" },
];

// 原生表格按已挂载的内容定宽。每列额外保留一个最长样本，避免滚动时容量和路径列跳动。
function sizingRows<T>(rows: T[], cells: (row: T) => string[]) {
  if (rows.length <= VIRTUAL_TABLE_THRESHOLD) return;
  const lengths: number[] = [];
  const indices: number[] = [];
  rows.forEach((row, index) => {
    cells(row).forEach((text, column) => {
      if (text.length >= (lengths[column] ?? 0)) {
        lengths[column] = text.length;
        indices[column] = index;
      }
    });
  });
  return indices;
}

function formatScanTime(sec: number) {
  if (!sec) return "";
  return new Date(sec * 1000).toLocaleString();
}

function formatModTime(sec: number) {
  if (!sec) return "—";
  return new Date(sec * 1000).toLocaleString();
}

export function LocalStoragePage() {
  const { overview: device, error: metricsError } = useLocalMetrics();
  const scan = useLocalStorageScan("storage");
  const { statusQuery, isPending: isStarting, reveal, needsAccess } = scan;
  const [tab, setTab] = useState<TabId>("apps");
  const [keyword, setKeyword] = useState("");
  const [treePath, setTreePath] = useState("");

  const status = statusQuery.data;
  const done = status?.state === "done";
  const scanning = status?.state === "running";
  const hasRecord = (status?.finishedAt || 0) > 0 || done || scanning;

  // 结果属于一次扫描。只读取当前标签，扫描完成时间变化后自动切到新结果。
  const appsQuery = useQuery({
    queryKey: ["local-storage-apps", status?.startedAt, status?.finishedAt],
    queryFn: () => api.localSysStorageApps(),
    enabled: done && tab === "apps",
    networkMode: "always", retry: false, staleTime: Infinity,
  });
  const largeQuery = useQuery({
    queryKey: ["local-storage-large", status?.startedAt, status?.finishedAt],
    queryFn: () => api.localSysStorageLargeFiles(),
    enabled: done && tab === "large",
    networkMode: "always", retry: false, staleTime: Infinity,
  });
  const treeQuery = useQuery({
    queryKey: ["local-storage-tree", treePath, status?.startedAt, status?.finishedAt],
    queryFn: () => api.localSysStorageTree(treePath),
    enabled: (done || scanning) && tab === "tree",
    networkMode: "always", retry: false,
  });
  const activeList = { apps: appsQuery, large: largeQuery, tree: treeQuery }[tab];

  const coverage = useMemo(() => {
    const used = status?.containerUsed || 0;
    const scanned = status?.scannedBytes || 0;
    if (!used) return null;
    return Math.min(100, Math.round((scanned / used) * 100));
  }, [status]);

  const scanButtonLabel =
    status?.state === "running"
      ? "扫描中"
      : hasRecord
        ? "重新扫描"
        : "开始扫描";

  const filteredApps = useMemo(() => {
    const list = appsQuery.data || [];
    const q = keyword.trim().toLowerCase();
    const matches = !q ? list : list.filter(
      (a) =>
        (a.name || "").toLowerCase().includes(q) ||
        (a.path || "").toLowerCase().includes(q) ||
        (a.bundleId || "").toLowerCase().includes(q),
    );
    return matches.map(app => ({ app, isDetail: false }));
  }, [appsQuery.data, keyword]);

  const apps = useTable({
    features: expandedTableFeatures, columns: [], data: filteredApps,
    getRowId: ({ app, isDetail }) => (isDetail ? "parts:" : "app:") + app.path,
    getSubRows: ({ app, isDetail }) => isDetail ? undefined : [{ app, isDetail: true }],
    autoResetExpanded: false,
  });
  const appRows = apps.getRowModel().rows;
  const appRowKey = useCallback((index: number) => appRows[index].id, [appRows]);
  const focusableApps = useMemo(() => appRows.flatMap(({ original }, index) =>
    !original.isDetail || original.app.parts?.length ? [index] : []), [appRows]);

  const appSamples = useMemo(() => sizingRows(appRows, ({ original: { app, isDetail } }) => isDetail ? [] : [
    app.name || app.bundleId || "—", app.path,
    formatBytesSI(app.bundleSize || 0), formatBytesSI(app.dataSize || 0), formatBytesSI(app.total || 0),
  ]), [appRows]);

  const filteredLarge = useMemo(() => {
    const list = largeQuery.data || [];
    const q = keyword.trim().toLowerCase();
    if (!q) return list;
    return list.filter((f) => (f.path || "").toLowerCase().includes(q));
  }, [keyword, largeQuery.data]);

  const crumbs = useMemo(() => storagePathCrumbs(treePath).segments, [treePath]);

  const treeChildren = treeQuery.data?.children || [];
  const parentSize = treeQuery.data?.size || 0;
  const fileSamples = useMemo(() => sizingRows(filteredLarge, file => [
    file.path, formatBytesSI(file.size || 0),
  ]), [filteredLarge]);
  const treeSamples = useMemo(() => sizingRows(treeChildren, row => [
    row.name, formatBytesSI(row.size || 0),
  ]), [treeChildren]);

  function treePercent(size: number) {
    if (!parentSize || !size) return 0;
    return Math.min(100, Math.round((size / parentSize) * 100));
  }

  const idleNoRecord = status?.state === "idle" && !hasRecord;

  const physicalDisks = useMemo(
    () => (device?.disks || [])
      .filter((disk) => disk.kind === "disk" && (disk.total || 0) > 0),
    [device?.disks],
  );
  const partitions = useMemo(
    () => (device?.disks || [])
      .filter((disk) => disk.kind !== "disk")
      .sort((a, b) => {
        if (a.mount === "/") return -1;
        if (b.mount === "/") return 1;
        return Number(!!a.external) - Number(!!b.external) || (a.mount || "").localeCompare(b.mount || "");
      }),
    [device?.disks],
  );

  return (
    <Page
      title="磁盘信息"
      actions={
        <Button
          variant="primary"
          size="sm"
          disabled={isStarting || statusQuery.isLoading || scanning}
          onClick={scan.start}
        >
          {isStarting ? "正在开始…" : statusQuery.isError ? "重试" : scanButtonLabel}
        </Button>
      }
      onRefresh={async () => {
        const [result] = await Promise.all([statusQuery.refetch({ throwOnError: true }), refreshLocalMetrics()]);
        if (result.data?.error) throw new Error(result.data.error);
        if (activeList.isEnabled && result.data?.startedAt === status?.startedAt && result.data?.finishedAt === status?.finishedAt) {
          return (await activeList.refetch()).isSuccess;
        }
        return true;
      }}
    >
      {metricsError ? <Notice tone={device ? "warning" : "error"} text={`${device ? "磁盘更新失败，显示上次读数：" : "磁盘采集失败："}${formatErr(metricsError)}`} /> : null}
      {statusQuery.error ? <Notice text={formatErr(statusQuery.error)} /> : null}
      {status?.error ? <Notice text={status.error} /> : null}

      <div className="gap-section flex flex-col">
        <section>
          <div className="mb-3 text-sm font-semibold text-ink">物理磁盘</div>
          {physicalDisks.length ? (
            <LocalPhysicalDiskRows disks={physicalDisks} />
          ) : (
            <p className="text-sm text-muted">
              {!device && !metricsError ? "加载中…" : "未采集到物理磁盘"}
            </p>
          )}
        </section>

        <section>
          <div className="mb-3 text-sm font-semibold text-ink">分区</div>
          {partitions.length ? (
            <OverviewTable
              columns={[
                { key: "mount", label: "挂载点" },
                { key: "fs", label: "设备" },
                { key: "type", label: "类型" },
                { key: "used", label: "已用 / 总量", align: "right" },
                { key: "pct", label: "使用率" },
              ]}
              rows={partitions.map((disk) => ({
                id: `${disk.mount}-${disk.device || disk.filesystem}`,
                cells: [
                  <span key="mount" className="font-mono">
                    {disk.name ? <>{disk.name} <span className="text-muted">{disk.mount}</span></> : disk.mount || "—"}
                  </span>,
                  <span key="fs" className="font-mono">{disk.device || disk.filesystem || "—"}</span>,
                  disk.fsType || "—",
                  `${formatBytes(disk.used || 0)} / ${formatBytes(disk.total || 0)}`,
                  <Meter key="pct" value={diskMountPercent(disk)} className="w-full whitespace-nowrap" />,
                ],
              }))}
            />
          ) : (
            <p className="text-sm text-muted">{!device && !metricsError ? "加载中…" : "暂无分区数据"}</p>
          )}
        </section>

        <section aria-label="扫描状态" className={`flex flex-wrap items-center justify-between gap-3 rounded-control px-3 py-3 ${scan.warning ? "bg-warn-soft" : "bg-raised"}`}>
          {scan.warning || needsAccess ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {scan.warning ? <TriangleAlert aria-hidden className="size-4 text-warn" /> : <Shield aria-hidden size={16} strokeWidth={1.5} className="text-muted" />}
              <span>{scan.warning || scan.accessHint}</span>
              {needsAccess && <Button variant="plain" className="text-link disabled:opacity-50" disabled={isStarting} onClick={scan.manage}>设置权限</Button>}
            </div>
          ) : null}
          <p role="status" className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
            {status?.state === "idle" && !status.finishedAt ? <span>尚未扫描</span> : <>
              {status?.finishedAt && status.state !== "running" ? <span>记录于 {formatScanTime(status.finishedAt)}</span> : null}
              <span>已扫描 <span className="font-mono">{formatBytesSI(status?.scannedBytes || 0)}</span></span>
              {coverage != null ? <span>覆盖约 {coverage}%</span> : null}
              {status?.state === "running" ? <span>扫描中，{status.scannedFiles || 0} 文件</span> : null}
            </>}
          </p>
        </section>

        <section>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <RadioGroup
              value={tab}
              onChange={setTab}
              options={TAB_OPTIONS}
              disabled={idleNoRecord}
              aria-label="占用视图"
            />
            {!idleNoRecord && (tab === "apps" || tab === "large") ? (
              <Input
                className="ml-auto h-8 w-56 rounded-control px-3 text-sm text-ink"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜索名称 / 路径…"
              />
            ) : null}
          </div>
          {activeList.error ? <Notice text={formatErr(activeList.error)} /> : null}

        {idleNoRecord ? (
          <p className="text-sm text-muted">尚未扫描</p>
        ) : (
          <>
            {tab === "apps" ? (
              <div className="max-w-full overflow-x-auto">
                <div className="min-w-[800px]">
                <Table>
                  <TableHeader>
                    <TableRow className={THEAD_ROW_CLASS}>
                      <TableHead className="w-10 px-2" />
                      <TableHead className="w-12 px-2 text-center">序</TableHead>
                      <TableHead className="px-3">应用</TableHead>
                      <TableHead className="px-3 text-right">程序</TableHead>
                      <TableHead className="px-3 text-right">数据</TableHead>
                      <TableHead className="px-3 text-right">合计</TableHead>
                      <TableHead className="px-3">路径</TableHead>
                      <TableHead className="w-16 px-2" />
                    </TableRow>
                  </TableHeader>
                  <VirtualTableBody rows={appsQuery.isError ? [] : appRows} colSpan={8} getItemKey={appRowKey}
                    focusableRows={focusableApps} keepMounted={appSamples}
                    empty={appsQuery.isSuccess && (
                      <TableRow className="h-table-row border-b border-line">
                        <TableCell className="px-3 text-muted" colSpan={8}>
                          暂无应用占用数据
                        </TableCell>
                      </TableRow>
                    )}>
                    {(item, _index, measure) => {
                      const { app, isDetail } = item.original;
                      if (isDetail) {
                        const parts = app.parts ?? [];
                        return (
                          <TableRow key={item.id} {...measure} className="border-b border-line bg-raised">
                            <TableCell colSpan={8} className="px-4 py-2">
                              {parts.length ? (
                                <div className="flex flex-col gap-1">
                                  {parts.map((p) => (
                                    <div
                                      key={p.path}
                                      className="flex flex-wrap items-center gap-3 text-sm"
                                    >
                                      <span className="w-24 shrink-0">
                                        {p.label}
                                      </span>
                                      <span className="min-w-0 flex-1 truncate font-mono text-muted">
                                        {p.path}
                                      </span>
                                      <span className="font-mono">
                                        {formatBytesSI(p.size || 0)}
                                      </span>
                                      <Button variant="link"
                                        className="text-link"
                                        onClick={() => void reveal(p.path)}
                                      >
                                        显示
                                      </Button>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-sm text-muted">
                                  无关联数据目录
                                </span>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      }
                      const isOpen = item.getIsExpanded();
                      return (
                        <TableRow key={item.id} {...measure} className="h-table-row border-b border-line">
                          <TableCell className="px-2 text-center">
                            <Button variant="icon"
                              aria-label={`${isOpen ? "收起" : "展开"}${app.name}`}
                              aria-expanded={isOpen}
                              className="size-5 text-inherit"
                              onClick={() => item.toggleExpanded()}
                            >
                              {isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                            </Button>
                          </TableCell>
                          <TableCell className="px-2 text-center font-mono text-muted">
                            {item.index + 1}
                          </TableCell>
                          <TableCell className="px-3">
                            <span className="flex items-center gap-2"><LocalAppIcon path={app.path} /><span>{app.name || app.bundleId || "—"}</span></span>
                          </TableCell>
                          <TableCell className="whitespace-nowrap px-3 text-right font-mono">
                            {formatBytesSI(app.bundleSize || 0)}
                          </TableCell>
                          <TableCell className="whitespace-nowrap px-3 text-right font-mono">
                            {formatBytesSI(app.dataSize || 0)}
                          </TableCell>
                          <TableCell className="whitespace-nowrap px-3 text-right font-mono">
                            {formatBytesSI(app.total || 0)}
                          </TableCell>
                          <TableCell className="max-w-[240px] truncate px-3 font-mono text-muted">
                            {app.path}
                          </TableCell>
                          <TableCell className="px-2 text-center">
                            <Button variant="link"
                              className="text-link"
                              onClick={() => void reveal(app.path)}
                            >
                              显示
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    }}
                  </VirtualTableBody>
                </Table>
                </div>
              </div>
            ) : null}

            {tab === "tree" ? (
              <>
                <div className="mb-2 flex flex-wrap items-center gap-1 px-3 text-sm">
                  <Button variant="link"
                    className="text-link"
                    onClick={() => setTreePath("")}
                  >
                    扫描范围
                  </Button>
                  {crumbs.map((c, i) => (
                    <span key={c.path} className="flex items-center gap-1">
                      <span className="text-muted">/</span>
                      <Button variant="link"
                        className="text-link disabled:text-ink"
                        disabled={i === crumbs.length - 1}
                        onClick={() => setTreePath(c.path)}
                      >
                        {c.name}
                      </Button>
                    </span>
                  ))}
                </div>
                <Table>
                  <TableHeader>
                    <TableRow className={THEAD_ROW_CLASS}>
                      <TableHead className="w-12 px-2 text-center">序</TableHead>
                      <TableHead className="px-3">名称</TableHead>
                      <TableHead className="px-3 text-right">大小</TableHead>
                      <TableHead className="w-48 px-3">占比</TableHead>
                      <TableHead className="w-16 px-2" />
                    </TableRow>
                  </TableHeader>
                  <VirtualTableBody rows={treeQuery.isError ? [] : treeChildren} colSpan={5} focusableRows="all" keepMounted={treeSamples}
                    empty={!treeQuery.isError && (
                      <TableRow className="h-table-row border-b border-line">
                        <TableCell className="px-3 text-muted" colSpan={5}>
                          {treeQuery.isLoading ? "加载中…" : "无目录数据"}
                        </TableCell>
                      </TableRow>
                    )}>
                    {(row, idx, measure) => {
                      const pct = treePercent(row.size || 0);
                      return (
                        <TableRow
                          key={row.path} {...measure}
                          className="h-table-row cursor-pointer border-b border-line hover:bg-item-hover"
                          onClick={() => {
                            if (row.isDir) setTreePath(row.path);
                          }}
                        >
                          <TableCell className="px-2 text-center font-mono text-muted">
                            {idx + 1}
                          </TableCell>
                          <TableCell className="px-3">
                            {row.name}
                            {row.isDir ? (
                              <Badge className="ml-1">文件夹</Badge>
                            ) : null}
                          </TableCell>
                          <TableCell className="px-3 text-right font-mono">
                            {formatBytesSI(row.size || 0)}
                          </TableCell>
                          <TableCell className="px-3">
                            <Meter
                              value={pct}
                              valueText={`${pct}%`}
                              className="w-full"
                            />
                          </TableCell>
                          <TableCell className="px-2 text-center">
                            <Button variant="link"
                              className="text-link"
                              onClick={(e) => {
                                e.stopPropagation();
                                void reveal(row.path);
                              }}
                            >
                              显示
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    }}
                  </VirtualTableBody>
                </Table>
              </>
            ) : null}

            {tab === "large" ? (
              <div className="max-w-full overflow-x-auto">
                <div className="min-w-[900px]">
                <Table>
                  <TableHeader>
                    <TableRow className={THEAD_ROW_CLASS}>
                      <TableHead className="w-12 px-2 text-center">序</TableHead>
                      <TableHead className="px-3">路径</TableHead>
                      <TableHead className="px-3 text-right">大小</TableHead>
                      <TableHead className="px-3">修改时间</TableHead>
                      <TableHead className="w-16 px-2" />
                    </TableRow>
                  </TableHeader>
                  <VirtualTableBody rows={largeQuery.isError ? [] : filteredLarge} colSpan={5} focusableRows="all" keepMounted={fileSamples}
                    empty={largeQuery.isSuccess && (
                      <TableRow className="h-table-row border-b border-line">
                        <TableCell className="px-3 text-muted" colSpan={5}>
                          暂无大文件
                        </TableCell>
                      </TableRow>
                    )}>
                    {(file, idx, measure) => (
                      <TableRow key={file.path} {...measure} className="h-table-row border-b border-line">
                        <TableCell className="px-2 text-center font-mono text-muted">
                          {idx + 1}
                        </TableCell>
                        <TableCell className="max-w-[480px] truncate px-3 font-mono">
                          {file.path}
                        </TableCell>
                        <TableCell className="whitespace-nowrap px-3 text-right font-mono">
                          {formatBytesSI(file.size || 0)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap px-3 text-sm text-muted">
                          {formatModTime(file.modTime || 0)}
                        </TableCell>
                        <TableCell className="px-2 text-center">
                          <Button variant="link"
                            className="text-link"
                            onClick={() => void reveal(file.path)}
                          >
                            显示
                          </Button>
                        </TableCell>
                      </TableRow>
                    )}
                  </VirtualTableBody>
                </Table>
                </div>
              </div>
            ) : null}
          </>
        )}
        </section>
      </div>
      <FullDiskAccessDialog scan={scan} />
    </Page>
  );
}
