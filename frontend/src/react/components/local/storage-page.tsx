import { StorageIssues } from "./storage-issues";
import { Input } from "@/react/components/ui/input";
import { Table, TableHeader, TableRow, TableHead, VirtualTableBody, TableCell } from "@/react/components/ui/table";
import { sizingRows } from "@/react/lib/virtual-range";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, HardDrive, RefreshCw, Shield, Square, TriangleAlert, X } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import { useTable } from "@tanstack/react-table";
import { expandedTableFeatures } from "@/utils/tableFeatures";
import { api, type localsys } from "@/api";
import { Button } from "@/react/components/ui/button";
import { Popup } from "@/react/components/ui/popup";
import { TextViewTabs } from "@/react/components/text-reader";
import { Notice, Page } from "@/react/components/page";
import { formatBytesSI, formatErr } from "@/utils/format";
import { diskMountPercent } from "./disk-utils";
import { LocalPhysicalDiskRows } from "./physical-disk-rows";
import { refreshLocalMetrics, useLocalMetrics } from "./use-local-metrics";
import { LocalAppIcon } from "./app-icon";
import { FullDiskAccessDialog } from "./full-disk-access-dialog";
import { readPendingFdaFollowUp } from "./fda-followup";
import { LocalSunburstPanel } from "./sunburst-page";
import { useLocalStorageScan } from "./use-local-storage-scan";
import { isMacPlatform } from "@/react/lib/platform";

/* 表头统一：36px、12px 次文字、无底色 + 下方 1px line（docs/design/specification.md §4.4） */
const THEAD_ROW_CLASS = "h-table-head border-b border-line text-xs font-semibold text-muted";

const TAB_ITEMS = [
  { key: "sunburst", label: "空间分析" },
  { key: "apps", label: "应用占用" },
  { key: "large", label: "大文件" },
] as const;
type TabId = (typeof TAB_ITEMS)[number]["key"];

function formatModTime(sec: number) {
  if (!sec) return "—";
  return new Date(sec * 1000).toLocaleString();
}

function LocalPhysicalDisksButton({
  physicalDisks,
  partitions,
  loading,
}: {
  physicalDisks: localsys.DiskInfo[];
  partitions: localsys.DiskInfo[];
  loading: boolean;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <>
      <Button
        ref={triggerRef}
        variant="secondary"
        size="sm"
        className="h-8 gap-1.5 px-2.5 text-[13px]"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
      >
        <HardDrive size={14} aria-hidden />
        <span>物理盘{physicalDisks.length ? ` (${physicalDisks.length})` : ""}</span>
      </Button>
      <Popup
        open={open}
        anchorRef={triggerRef}
        onClose={() => setOpen(false)}
        aria-label="本机物理磁盘与分区详情"
        className="w-[min(560px,calc(100vw-32px))] p-3.5"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-ink">物理磁盘{physicalDisks.length ? ` (${physicalDisks.length})` : ""}</h2>
          <Button variant="icon" size="icon-sm" aria-label="关闭" onClick={() => setOpen(false)}>
            <X size={14} />
          </Button>
        </div>
        {physicalDisks.length ? (
          <LocalPhysicalDiskRows disks={physicalDisks} />
        ) : (
          <p className="text-xs text-muted">{loading ? "加载中…" : "未采集到物理磁盘"}</p>
        )}
        {partitions.length > 0 ? (
          <div className="mt-3 border-t border-line pt-3">
            <h3 className="mb-2 text-xs font-semibold text-muted">分区 ({partitions.length})</h3>
            <div className="space-y-1.5 text-xs">
              {partitions.map((p) => {
                const pct = diskMountPercent(p);
                return (
                  <div key={`${p.mount}-${p.device || p.filesystem}`} className="flex items-center justify-between gap-3 rounded-control bg-raised px-2.5 py-1.5">
                    <span className="min-w-0 truncate font-mono text-ink" title={p.mount}>{p.name ? `${p.name} ${p.mount}` : p.mount || "—"}</span>
                    <span className="shrink-0 font-mono text-muted">{p.device || p.filesystem}{p.fsType ? ` · ${p.fsType}` : ""}</span>
                    <span className="shrink-0 font-mono text-ink">{formatBytesSI(p.used || 0)} / {formatBytesSI(p.total || 0)} ({pct.toFixed(1)}%)</span>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </Popup>
    </>
  );
}

export function LocalStoragePage() {
  const { overview: device, error: metricsError } = useLocalMetrics();
  const [tab, setTab] = useState<TabId>(() =>
    isMacPlatform() && readPendingFdaFollowUp()?.page === "storage" ? "apps" : "sunburst",
  );
  const scan = useLocalStorageScan(tab === "sunburst" ? "sunburst" : "storage");
  const { statusQuery, isPending: isStarting, reveal, needsAccess } = scan;
  const [keyword, setKeyword] = useState("");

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
  const activeList = tab === "sunburst" ? undefined : { apps: appsQuery, large: largeQuery }[tab];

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

  const fileSamples = useMemo(() => sizingRows(filteredLarge, file => [
    file.path, formatBytesSI(file.size || 0),
  ]), [filteredLarge]);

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

  const primaryDisk = physicalDisks[0] ?? partitions[0];
  const rootPart = partitions.find((p) => p.mount === "/") ?? partitions[0];
  const mountSubtitle = [
    primaryDisk?.device || primaryDisk?.filesystem,
    rootPart?.fsType?.toUpperCase(),
  ].filter(Boolean).join(" · ");

  const volTotal = status?.containerTotal || rootPart?.total || primaryDisk?.total || 0;
  const volUsed = status?.containerUsed || rootPart?.used || primaryDisk?.used || 0;
  const volAvail = status?.containerAvail || rootPart?.avail || primaryDisk?.avail || 0;
  const volPct = volTotal > 0 ? Math.min(100, (volUsed / volTotal) * 100) : 0;

  const hardwareButton = (
    <LocalPhysicalDisksButton
      physicalDisks={physicalDisks}
      partitions={partitions}
      loading={!device && !metricsError}
    />
  );

  const viewTabs = (
    <div className="mr-1 shrink-0">
      <TextViewTabs label="占用视图" items={TAB_ITEMS} value={tab} onChange={setTab} />
    </div>
  );

  return (
    <Page
      title="磁盘"
      heading={false}
      flush
      onRefresh={async () => {
        const [result] = await Promise.all([statusQuery.refetch({ throwOnError: true }), refreshLocalMetrics()]);
        if (result.data?.error) throw new Error(result.data.error);
        if (activeList?.isEnabled && result.data?.startedAt === status?.startedAt && result.data?.finishedAt === status?.finishedAt) {
          return (await activeList.refetch()).isSuccess;
        }
        return true;
      }}
    >
      {metricsError ? (
        <div className="px-4 pt-3">
          <Notice tone={device ? "warning" : "error"} text={`${device ? "磁盘更新失败，显示上次读数：" : "磁盘采集失败："}${formatErr(metricsError)}`} />
        </div>
      ) : null}

      {tab === "sunburst" ? (
        <LocalSunburstPanel
          scan={scan}
          inlineStatus
          mountSubtitle={mountSubtitle}
          headerExtra={hardwareButton}
          barLeft={viewTabs}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <header className="disk-space-pathbar drag-region flex h-[56px] flex-none items-center gap-4 border-b border-line px-4">
            <div className="no-drag flex min-w-0 shrink-0 items-center gap-2 text-link">
              <HardDrive size={18} className="shrink-0" />
              <span className="flex min-w-0 items-baseline gap-2 truncate">
                <strong className="truncate text-[14px] font-semibold text-ink">本机磁盘</strong>
                {mountSubtitle ? (
                  <span className="truncate font-mono text-[12px] text-muted">{mountSubtitle}</span>
                ) : null}
              </span>
            </div>
            <div className="min-w-[120px] flex-1 text-[12px] whitespace-nowrap text-muted [&_b]:font-mono [&_b]:text-ink">
              <div className="flex items-center gap-1.5">
                <span>已用 <b>{volTotal ? formatBytesSI(volUsed) : "—"}</b></span>
                <span>/ {volTotal ? formatBytesSI(volTotal) : "—"}</span>
                <em className="ml-0.5 font-mono font-semibold text-link not-italic">{volTotal ? `${volPct.toFixed(1)}%` : "—"}</em>
                <span className="ml-auto">可用 <b>{volTotal ? formatBytesSI(volAvail) : "—"}</b></span>
              </div>
              <div className="mt-1.5 h-[6px] overflow-hidden rounded-tag bg-raised">
                <div
                  className="h-full"
                  style={{
                    width: `${volPct}%`,
                    background: volPct >= 95 ? "var(--meter-danger)" : volPct >= 85 ? "var(--meter-warn)" : "var(--meter-ok)",
                  }}
                />
              </div>
            </div>
            <div className="no-drag flex shrink-0 items-center gap-2">
              {hardwareButton}
              {scanning ? (
                <Button
                  variant="plain"
                  className="ds-scan h-8 gap-1.5 rounded-control bg-primary px-3 text-[13px] font-semibold text-on-accent hover:brightness-[1.09]"
                  onClick={scan.stop}
                >
                  <Square size={13} />停止扫描
                </Button>
              ) : (
                <Button
                  variant="plain"
                  className="ds-scan h-8 gap-1.5 rounded-control bg-primary px-3 text-[13px] font-semibold text-on-accent hover:brightness-[1.09] disabled:opacity-60"
                  disabled={isStarting || statusQuery.isLoading}
                  onClick={scan.start}
                >
                  <RefreshCw size={14} />
                  {isStarting ? "正在开始…" : statusQuery.isError ? "重试" : scanButtonLabel}
                </Button>
              )}
            </div>
          </header>

          <div className="flex h-11 flex-none items-center gap-3 px-4">
            {viewTabs}
            {!idleNoRecord ? (
              <div className="flex min-w-0 items-center gap-2 border-l border-line pl-2.5 text-xs whitespace-nowrap text-muted">
                <span>已扫描 <span className="font-mono text-ink">{formatBytesSI(status?.scannedBytes || 0)}</span></span>
                {coverage != null ? <span>覆盖约 {coverage}%</span> : null}
                {scan.warning ? (
                  <span className="inline-flex items-center gap-1 text-warn">
                    <TriangleAlert size={13} aria-hidden />
                    {scan.warning}
                    {status ? <StorageIssues status={status} /> : null}
                  </span>
                ) : needsAccess ? (
                  <span className="inline-flex items-center gap-1">
                    <Shield size={13} aria-hidden />
                    {scan.accessHint}
                    <Button variant="plain" className="text-xs text-link hover:underline" disabled={isStarting} onClick={scan.manage}>设置权限</Button>
                  </span>
                ) : null}
              </div>
            ) : null}
            {!idleNoRecord ? (
              <Input
                className="ml-auto h-8 w-56 rounded-control px-3 text-sm text-ink"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜索名称 / 路径…"
              />
            ) : null}
          </div>

          <div className="flex min-h-0 flex-1 flex-col overflow-auto px-4 pb-4">
            {statusQuery.error ? <div className="mb-3"><Notice text={formatErr(statusQuery.error)} /></div> : null}
            {status?.error ? <div className="mb-3"><Notice text={status.error} /></div> : null}
            {activeList?.error ? <div className="mb-3"><Notice text={formatErr(activeList.error)} /></div> : null}

            {idleNoRecord ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-muted">
                <p>尚未扫描，点击右上角「开始扫描」分析本机空间占用。</p>
              </div>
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
          </div>
        </div>
      )}
      <FullDiskAccessDialog scan={scan} />
    </Page>
  );
}
