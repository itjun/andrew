import { Input } from "@/react/components/ui/input";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/react/components/ui/table";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, TriangleAlert } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { api, type localsys } from "@/api";
import { OverviewTable } from "@/react/components/overview/overview-parts";
import { isMacPlatform } from "@/react/lib/platform";
import { Button } from "@/react/components/ui/button";
import { Meter } from "@/react/components/ui/meter";
import { RadioGroup } from "@/react/components/ui/radio-group";
import { Tag } from "@/react/components/ui/tag";
import { Notice, Page } from "@/react/components/page";
import { formatBytes, formatBytesSI, formatErr } from "@/utils/format";
import { diskMountPercent } from "./disk-utils";
import { LocalPhysicalDiskRows } from "./physical-disk-rows";
import { refreshLocalMetrics, useLocalMetrics } from "./use-local-metrics";
import { LocalAppIcon } from "./app-icon";

/* 表头统一：36px、12px 次文字、无底色 + 下方 1px line（docs/design/specification.md §4.4） */
const THEAD_ROW_CLASS = "h-table-head border-b border-line text-xs font-semibold text-muted";

type TabId = "apps" | "tree" | "large";

const TAB_OPTIONS: { value: TabId; label: string }[] = [
  { value: "apps", label: "应用占用" },
  { value: "tree", label: "目录" },
  { value: "large", label: "大文件" },
];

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
  const isScanPending = useRef(false);
  const [isStarting, setIsStarting] = useState(false);
  const [scanError, setScanError] = useState("");
  const [tab, setTab] = useState<TabId>("apps");
  const [keyword, setKeyword] = useState("");
  const [treePath, setTreePath] = useState("");
  const [expandedApps, setExpandedApps] = useState<Set<string>>(() => new Set());

  const statusQuery = useQuery({
    queryKey: ["local-storage"],
    queryFn: () => api.localSysStorageStatus(),
    refetchInterval: (q) => (q.state.data?.state === "running" ? 1000 : false),
  });
  const status = statusQuery.data;
  const done = status?.state === "done";
  const scanning = status?.state === "running";
  const hasRecord = (status?.finishedAt || 0) > 0 || done || scanning;

  const appsQuery = useQuery({
    queryKey: ["local-storage-apps"],
    queryFn: () => api.localSysStorageApps(),
    enabled: done,
  });
  const largeQuery = useQuery({
    queryKey: ["local-storage-large"],
    queryFn: () => api.localSysStorageLargeFiles(),
    enabled: done,
  });
  const treeQuery = useQuery({
    queryKey: ["local-storage-tree", treePath],
    queryFn: () => api.localSysStorageTree(treePath),
    enabled: (done || scanning) && tab === "tree",
  });

  useEffect(() => {
    if (status?.state === "done") {
      void appsQuery.refetch();
      void largeQuery.refetch();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.state, status?.finishedAt]);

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
    if (!q) return list;
    return list.filter(
      (a) =>
        (a.name || "").toLowerCase().includes(q) ||
        (a.path || "").toLowerCase().includes(q) ||
        (a.bundleId || "").toLowerCase().includes(q),
    );
  }, [appsQuery.data, keyword]);

  const filteredLarge = useMemo(() => {
    const list = largeQuery.data || [];
    const q = keyword.trim().toLowerCase();
    if (!q) return list;
    return list.filter((f) => (f.path || "").toLowerCase().includes(q));
  }, [keyword, largeQuery.data]);

  const crumbs = useMemo(() => {
    if (!treePath) return [] as { name: string; path: string }[];
    const parts = treePath.split("/").filter(Boolean);
    const out: { name: string; path: string }[] = [];
    let cur = "";
    for (const part of parts) {
      cur += "/" + part;
      out.push({ name: part, path: cur });
    }
    return out;
  }, [treePath]);

  const treeChildren = treeQuery.data?.children || [];
  const parentSize = treeQuery.data?.size || 0;

  function treePercent(size: number) {
    if (!parentSize || !size) return 0;
    return Math.min(100, Math.round((size / parentSize) * 100));
  }

  async function startScan() {
    if (isScanPending.current || status?.state === "running") return;
    isScanPending.current = true;
    setIsStarting(true);
    setScanError("");
    try {
      await api.localSysStorageScanStart();
      await statusQuery.refetch({ throwOnError: true });
    } catch (error) {
      setScanError(formatErr(error));
    } finally {
      isScanPending.current = false;
      setIsStarting(false);
    }
  }

  async function reveal(path: string) {
    try {
      await api.localSysStorageReveal(path);
    } catch {
      /* ignore */
    }
  }

  function toggleApp(path: string) {
    setExpandedApps((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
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
        <>
          <Button
            variant="primary"
            size="sm"
            disabled={isStarting || status?.state === "running"}
            onClick={() => void startScan()}
          >
            {isStarting ? "正在开始…" : scanButtonLabel}
          </Button>
          {isMacPlatform() ? (
            <Button size="sm" onClick={() => void api.localSysStorageOpenPrivacy()}>
              打开完全磁盘访问
            </Button>
          ) : null}
        </>
      }
      onRefresh={async () => { const [result] = await Promise.all([statusQuery.refetch({ throwOnError: true }), refreshLocalMetrics()]); if (result.data?.error) throw new Error(result.data.error); return true; }}
    >
      {metricsError ? <Notice tone={device ? "warning" : "error"} text={`${device ? "磁盘更新失败，显示上次读数：" : "磁盘采集失败："}${formatErr(metricsError)}`} /> : null}
      {statusQuery.error ? <Notice text={formatErr(statusQuery.error)} /> : null}
      {status?.error ? <Notice text={status.error} /> : null}
      {scanError ? <Notice text={scanError} /> : null}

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

        <section aria-label="扫描状态" className={`flex flex-wrap items-center justify-between gap-3 rounded-control px-3 py-3 ${(status?.deniedDirs || 0) > 0 ? "bg-warn-soft" : "bg-raised"}`}>
          {(status?.deniedDirs || 0) > 0 ? <div className="flex flex-wrap items-center gap-2 text-sm">
            <TriangleAlert aria-hidden className="size-4 text-warn" />
            <span>{status?.deniedDirs} 个目录因权限跳过</span>
            {isMacPlatform() ? <Button variant="link" onClick={() => void api.localSysStorageOpenPrivacy()}>授予完全磁盘访问</Button> : null}
          </div> : null}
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
                  <TableBody>
                    {filteredApps.length === 0 ? (
                      <TableRow className="h-table-row border-b border-line">
                        <TableCell className="px-3 text-muted" colSpan={8}>
                          暂无应用占用数据
                        </TableCell>
                      </TableRow>
                    ) : (
                      filteredApps.map((app, idx) => {
                        const open = expandedApps.has(app.path);
                        const parts = app.parts || [];
                        return (
                          <Fragment key={app.path}>
                            <TableRow className="h-table-row border-b border-line">
                              <TableCell className="px-2 text-center">
                                <Button variant="icon"
                                  aria-label={`${open ? "收起" : "展开"}${app.name}`}
                                  aria-expanded={open}
                                  className="size-5 text-inherit"
                                  onClick={() => toggleApp(app.path)}
                                >
                                  {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                                </Button>
                              </TableCell>
                              <TableCell className="px-2 text-center font-mono text-muted">
                                {idx + 1}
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
                            {open ? (
                              <TableRow className="border-b border-line bg-raised">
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
                            ) : null}
                          </Fragment>
                        );
                      })
                    )}
                  </TableBody>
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
                {treeQuery.error ? (
                  <div className="mb-3">
                    <Notice text={formatErr(treeQuery.error)} />
                  </div>
                ) : null}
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
                  <TableBody>
                    {treeChildren.length === 0 ? (
                      <TableRow className="h-table-row border-b border-line">
                        <TableCell className="px-3 text-muted" colSpan={5}>
                          {treeQuery.isLoading ? "加载中…" : "无目录数据"}
                        </TableCell>
                      </TableRow>
                    ) : (
                      treeChildren.map((row: localsys.StorageNode, idx) => {
                        const pct = treePercent(row.size || 0);
                        return (
                          <TableRow
                            key={row.path}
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
                                <Tag className="ml-1">文件夹</Tag>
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
                      })
                    )}
                  </TableBody>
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
                  <TableBody>
                    {filteredLarge.length === 0 ? (
                      <TableRow className="h-table-row border-b border-line">
                        <TableCell className="px-3 text-muted" colSpan={5}>
                          暂无大文件
                        </TableCell>
                      </TableRow>
                    ) : (
                      filteredLarge.map((file, idx) => (
                        <TableRow key={file.path} className="h-table-row border-b border-line">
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
                      ))
                    )}
                  </TableBody>
                </Table>
                </div>
              </div>
            ) : null}
          </>
        )}
        </section>
      </div>
    </Page>
  );
}
