import { submitOnce, useIsSubmitting } from "@/react/lib/submit-once";
import { rowMenu } from "@/react/components/ui/action-menu";
import { isTimeout } from "@/react/lib/host-connection-error";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { expandedTableFeatures, selectableTableFeatures } from "@/utils/tableFeatures";
import {
  sortFn_basic, tableFeatures, useTable, type ColumnDef, type SortingState,
} from "@tanstack/react-table";
import { TableRow, TableCell, Table, TableHeader, TableHead, VirtualTableBody, type VirtualRowProps } from "@/react/components/ui/table";
import { Input } from "@/react/components/ui/input";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type localapps } from "@/api";
import {
  LocalAppContextMenu,
  missingIdentityTip,
  type LocalAppMenuTarget,
} from "@/react/components/local-app-context-menu";
import { Button } from "@/react/components/ui/button";
import { Checkbox } from "@/react/components/ui/checkbox";
import { ConfirmDialog } from "@/react/components/ui/confirm-dialog";
import { RadioGroup } from "@/react/components/ui/radio-group";
import { Select } from "@/react/components/ui/select";
import { SortableHeader } from "@/react/components/ui/sortable-header";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/react/components/ui/dialog";
import { Badge, type BadgeTone } from "@/react/components/ui/badge";
import { Notice, Page } from "@/react/components/page";
import {
  formatBytes,
  formatDurationLong,
  formatErr,
} from "@/utils/format";
import { LOCAL_LANG_OPTIONS, localLangLabel } from "@/utils/localLang";
import { appBundlePath, LocalAppIcon } from "./app-icon";

type KillTarget = Pick<localapps.ProcNode, "pid" | "identity" | "cmd">;
type IdentifiedTarget = KillTarget & { identity: string };
type TreeRow = {
  id: string;
  kind: "app" | "proc";
  name: string;
  typeLabel: string;
  pidLabel: string;
  processCount: number;
  ports: number[];
  cpu: number;
  rss: number;
  diskReadRate: number;
  diskWriteRate: number;
  netInRate: number;
  netOutRate: number;
  rateKnown: boolean;
  elapsed: number | null;
  cmd: string;
  children?: TreeRow[];
  iconPath?: string;
  runtime?: string;
  appKind?: string;
  confidence?: string;
  evidence?: string[];
  proc?: localapps.ProcNode;
  killTargets: KillTarget[];
};

const appFeatures = tableFeatures({
  ...selectableTableFeatures,
  ...expandedTableFeatures,
});
const appCollator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });
// 只给应用提供排序值。展开的子进程始终按扫描顺序展示。
const appColumns: ColumnDef<typeof appFeatures, TreeRow>[] = [
  { id: "name", accessorFn: (r) => r.kind === "app" ? r.name : undefined, sortDescFirst: false,
    sortFn: (a, b) => appCollator.compare(a.original.name, b.original.name) },
  { id: "type", accessorFn: (r) => r.kind === "app" ? r.typeLabel : undefined, sortDescFirst: false,
    sortFn: (a, b) => appCollator.compare(a.original.typeLabel, b.original.typeLabel) },
  { id: "processes", accessorFn: (r) => r.kind === "app" ? r.processCount : undefined },
  { id: "port", accessorFn: (r) => r.kind === "app" ? r.ports[0] : undefined, sortDescFirst: false },
  { id: "cpu", accessorFn: (r) => r.kind === "app" ? r.cpu : undefined },
  { id: "memory", accessorFn: (r) => r.kind === "app" ? r.rss : undefined },
  { id: "disk", accessorFn: (r) => r.kind === "app" && r.rateKnown ? r.diskReadRate + r.diskWriteRate : undefined },
  { id: "network", accessorFn: (r) => r.kind === "app" && r.rateKnown ? r.netInRate + r.netOutRate : undefined },
  { id: "tie", accessorFn: (r) => r.kind === "app" ? r.id : undefined,
    sortFn: (a, b) => appCollator.compare(a.original.name, b.original.name) || a.id.localeCompare(b.id) },
];

function baseName(path: string | undefined) {
  if (!path) return "";
  const i = path.lastIndexOf("/");
  return i >= 0 ? path.slice(i + 1) : path;
}

function isSelfProc(p: localapps.ProcNode) {
  return p.extra?.self === "1";
}

function formatRate(bps: number) {
  return `${formatBytes(bps || 0)}/s`;
}

function formatIoPair(row: TreeRow, kind: "disk" | "net") {
  if (!row.rateKnown) return "—";
  const a = kind === "disk" ? row.diskReadRate || 0 : row.netInRate || 0;
  const b = kind === "disk" ? row.diskWriteRate || 0 : row.netOutRate || 0;
  if (a <= 0 && b <= 0) return "—";
  return (
    <span className="tabular-nums">
      <span className={a > 0 ? "io-readout-read" : undefined}>
        {a > 0 ? formatRate(a) : "—"}
      </span>
      {" / "}
      <span className={b > 0 ? "io-readout-write" : undefined}>
        {b > 0 ? formatRate(b) : "—"}
      </span>
    </span>
  );
}

function procToRow(p: localapps.ProcNode, runtime: string): TreeRow {
  return {
    id: `proc:${p.pid}:${p.identity ?? ""}`,
    kind: "proc",
    name: baseName(p.exe) || `pid-${p.pid}`,
    typeLabel: "进程",
    pidLabel: String(p.pid),
    processCount: 1,
    ports: p.ports || [],
    cpu: p.cpu || 0,
    rss: p.rss || 0,
    diskReadRate: p.diskReadRate || 0,
    diskWriteRate: p.diskWriteRate || 0,
    netInRate: p.netInRate || 0,
    netOutRate: p.netOutRate || 0,
    rateKnown: !!p.rateKnown,
    elapsed: p.elapsed != null ? Number(p.elapsed) : null,
    cmd: p.cmd || (p.args || []).join(" ") || "",
    iconPath: appBundlePath(p.exe || ""),
    runtime,
    appKind: p.kind,
    confidence: p.confidence,
    evidence: p.evidence || [],
    proc: p,
    killTargets: p.pid && !isSelfProc(p) ? [p] : [],
  };
}

function appToRow(a: localapps.AppNode): TreeRow {
  const procs = a.procs || [];
  const children = procs.map((p) => procToRow(p, a.runtime));
  const killTargets = children.flatMap(child => child.killTargets);
  const portSet = new Set<number>();
  for (const c of children) {
    for (const port of c.ports) {
      if (port > 0) portSet.add(port);
    }
  }
  const procCount = a.procCount || procs.length;
  return {
    id: `app:${a.key}`,
    kind: "app",
    name: a.name || a.key,
    typeLabel: a.kind === "service" ? "服务候选" : localLangLabel(a.runtime),
    pidLabel: `×${procCount}`,
    processCount: procCount,
    ports: [...portSet].sort((x, y) => x - y),
    cpu: a.cpu || 0,
    rss: a.rss || 0,
    diskReadRate: a.diskReadRate || 0,
    diskWriteRate: a.diskWriteRate || 0,
    netInRate: a.netInRate || 0,
    netOutRate: a.netOutRate || 0,
    rateKnown: !!a.rateKnown,
    elapsed: null,
    cmd: "",
    children: children.length ? children : undefined,
    iconPath: procs.map((p) => appBundlePath(p.exe || "")).find(Boolean),
    runtime: a.runtime,
    appKind: a.kind,
    confidence: a.confidence,
    evidence: a.evidence || [],
    killTargets,
  };
}

function rowMatchesKeyword(row: TreeRow, q: string): boolean {
  if (!q) return true;
  if ((row.name || "").toLowerCase().includes(q)) return true;
  if ((row.cmd || "").toLowerCase().includes(q)) return true;
  if ((row.proc?.exe || "").toLowerCase().includes(q)) return true;
  if ((row.proc?.cwd || "").toLowerCase().includes(q)) return true;
  if (row.ports.some((p) => String(p).includes(q))) return true;
  return false;
}

function filterTree(rows: TreeRow[], q: string): TreeRow[] {
  if (!q) return rows;
  const out: TreeRow[] = [];
  for (const row of rows) {
    const selfHit = rowMatchesKeyword(row, q);
    const filteredChildren = row.children ? filterTree(row.children, q) : [];
    if (selfHit) {
      out.push(row);
    } else if (filteredChildren.length) {
      out.push({ ...row, children: filteredChildren, killTargets: filteredChildren.flatMap(child => child.killTargets) });
    }
  }
  return out;
}

export function LocalAppsPage() {
  const [keyword, setKeyword] = useState("");
  const [runtime, setRuntime] = useState("all");
  const [sorting, setSorting] = useState<SortingState>([{ id: "name", desc: false }]);
  const [detail, setDetail] = useState<localapps.ProcNode | null>(null);
  const lastDetailRef = useRef(detail);
  if (detail) lastDetailRef.current = detail;
  const shownDetail = detail ?? lastDetailRef.current;
  const [menu, setMenu] = useState<LocalAppMenuTarget | null>(null);
  const [killTargets, setKillTargets] = useState<IdentifiedTarget[]>([]);
  const [forceKill, setForceKill] = useState(false);
  const killLock = useRef(false);
  const killKeys = killTargets.map(target => "local-process:" + target.pid);
  const isKilling = useIsSubmitting(killKeys);
  const flash = useFlashMessage();

  const query = useQuery({
    queryKey: ["local-apps"],
    queryFn: () => api.localAppsScan(),
    refetchInterval: 5000,
    networkMode: "always",
    retry: false,
  });

  const resourcesQuery = useQuery({
    queryKey: ["local-app-resources", detail?.pid, detail?.identity],
    networkMode: "always",
    queryFn: () => api.localAppsResources(detail!.pid),
    enabled: detail !== null,
    retry: false,
  });

  const runtimeCounts = useMemo(() => {
    const apps = query.data?.apps || [];
    const counts: Record<string, number> = {};
    for (const o of LOCAL_LANG_OPTIONS) counts[o.value] = 0;
    for (const a of apps) {
      if (a.kind === "service") continue;
      const rt = a.runtime || "";
      if (rt in counts) counts[rt] += 1;
    }
    return counts;
  }, [query.data]);

  const runtimes = useMemo(() => {
    const found = new Set(
      (query.data?.apps || [])
        .filter((app) => app.kind !== "service" && app.runtime !== "unknown")
        .map((app) => app.runtime)
        .filter(Boolean),
    );
    const ordered: string[] = LOCAL_LANG_OPTIONS.map((item) => item.value).filter(
      (id) => found.has(id),
    );
    for (const id of found) {
      if (!ordered.includes(id)) ordered.push(id);
    }
    return ordered;
  }, [query.data]);

  const filters = useMemo(() => {
    const apps = query.data?.apps || [];
    return [
      { value: "all", label: "全部", count: apps.length },
      {
        value: "service",
        label: "服务候选",
        count: apps.filter((app) => app.kind === "service").length,
      },
      ...runtimes.map((id) => ({
        value: id,
        label: localLangLabel(id),
        count: runtimeCounts[id] || 0,
      })),
    ];
  }, [query.data, runtimeCounts, runtimes]);

  const treeRows = useMemo(() => {
    const apps = query.data?.apps || [];
    let filtered = apps;
    if (runtime === "service") {
      filtered = apps.filter((a) => a.kind === "service");
    } else if (runtime !== "all") {
      filtered = apps.filter((a) => (a.runtime || "") === runtime);
    }
    const built = filtered.map(appToRow);
    const q = keyword.trim().toLowerCase();
    return filterTree(built, q);
  }, [keyword, query.data, runtime]);

  const appSorting = useMemo(() => [...sorting, { id: "tie", desc: false }], [sorting]);
  const table = useTable({
    features: appFeatures, columns: appColumns, data: treeRows,
    getRowId: (row) => row.id, getSubRows: (row) => row.children,
    defaultColumn: { sortFn: sortFn_basic, sortUndefined: "last" },
    sortDescFirst: true, enableMultiSort: false, enableSortingRemoval: false,
    state: { sorting: appSorting }, onSortingChange: setSorting,
    enableMultiRowSelection: false, enableSubRowSelection: false, autoResetExpanded: false,
  });
  const flatRows = table.getRowModel().rows;
  // 展开后的识别依据独占一行，和子进程一起计入滚动高度。
  const { lines, focusableRows } = useMemo(() => {
    const lines: { item: typeof flatRows[number]; isEvidence: boolean }[] = [];
    const focusableRows: number[] = [];
    for (const item of flatRows) {
      if (item.original.proc || item.getCanExpand()) focusableRows.push(lines.length);
      lines.push({ item, isEvidence: false });
      if (item.original.kind === "app" && item.getIsExpanded()) lines.push({ item, isEvidence: true });
    }
    return { lines, focusableRows };
  }, [flatRows]);
  const selectedRow = table.getCoreRowModel().rowsById[table.getSelectedRowIds()[0]]?.original;

  useEffect(() => {
    table.resetExpanded();
  }, [runtime]);

  useEffect(() => {
    const { rowsById } = table.getCoreRowModel();
    table.setExpanded((prev) => prev === true ? prev : Object.fromEntries(
      Object.entries(prev).filter(([id]) => rowsById[id]?.getCanExpand()),
    ));
  }, [treeRows]);

  function loadDetail(proc: localapps.ProcNode) {
    setDetail(proc);
  }

  const selectedTargets = selectedRow?.killTargets ?? [];
  const isMissingIdentity = selectedTargets.some(target => !target.identity);
  const isTargetBusy = useIsSubmitting((menu ? [menu.proc] : selectedTargets).map(target => "local-process:" + target.pid));
  const isKillDisabled = isTargetBusy || !query.isSuccess || !query.isFetchedAfterMount;

  function openKill(targets: KillTarget[]) {
    if (killLock.current || isKillDisabled || !targets.length) return;
    if (!targets.every((target): target is IdentifiedTarget => !!target.identity)) return;
    setForceKill(false);
    setKillTargets(targets);
  }

  function resetKill() {
    setKillTargets([]);
    table.resetRowSelection();
    setMenu(null);
    setDetail(null);
  }

  const confirmKill = submitOnce(killLock, async () => {
    if (!killTargets.length) return;
    flash.clearError();
    // 整批核对完再发第一个信号。后端在实际操作前还会核对一次。
    try {
      const { data } = await query.refetch({ throwOnError: true });
      const current = new Map<number, string>();
      for (const app of data?.apps ?? []) {
        for (const proc of app.procs ?? []) {
          if (proc.identity && !isSelfProc(proc)) current.set(proc.pid, proc.identity);
        }
      }
      if (killTargets.some(target => current.get(target.pid) !== target.identity)) {
        resetKill();
        flash.showError("进程已变化或已退出，请重新选择");
        return;
      }
    } catch (error) {
      resetKill();
      flash.showError(formatErr(error));
      return;
    }

    const failed: IdentifiedTarget[] = [];
    let lastError = "";
    for (const target of killTargets) {
      try {
        await api.localAppsKill(target.pid, forceKill, target.identity);
      } catch (error) {
        lastError = formatErr(error);
        if (isTimeout(lastError) || lastError.includes("重新选择")) {
          // 信号可能已送达，停止本批，回读完成后也必须重新选择。
          resetKill();
          flash.showError(lastError);
          await query.refetch();
          return;
        }
        failed.push(target);
      }
    }
    const completed = killTargets.length - failed.length;
    if (failed.length) {
      setKillTargets(failed);
      flash.showError(completed ? `已结束 ${completed}/${killTargets.length}。其余失败，${lastError}` : lastError);
    } else {
      resetKill();
    }
    if (completed) await query.refetch();
  }, killKeys);

  const killButtonLabel =
    selectedRow?.kind === "app" ? "结束应用" : "结束进程";

  // 选项超过 5 个时单选组只留「全部 / 服务候选」，语言收进下拉
  const filterOptions = filters.map((item) => ({
    value: item.value,
    label: item.count > 0 ? `${item.label} (${item.count})` : item.label,
  }));
  let radioOptions = filterOptions;
  let languageOptions: typeof filterOptions = [];
  if (filterOptions.length > 5) {
    radioOptions = filterOptions.slice(0, 2);
    languageOptions = filterOptions.slice(2);
  }

  const detailIsService = shownDetail?.kind === "service";
  const detailKindLabel = detailIsService ? "服务候选" : "开发运行时";
  const detailKindTone: BadgeTone = detailIsService ? "warn" : "accent";
  const detailConfidenceLabel =
    shownDetail?.confidence === "high"
      ? "高置信"
      : shownDetail?.confidence === "medium"
        ? "中置信"
        : "置信度未知";
  let detailConfidenceTone: BadgeTone = "neutral";
  if (shownDetail?.confidence === "high") {
    detailConfidenceTone = "info";
  } else if (shownDetail?.confidence === "medium") {
    detailConfidenceTone = "warn";
  }

  function renderFlatRow({ item, isEvidence }: typeof lines[number], _index: number, measure: VirtualRowProps) {
    const { original: row, depth } = item;
    if (isEvidence) {
      return (
        <TableRow {...measure} key={row.id + ":evidence"} className="border-b border-line bg-raised">
          <TableCell colSpan={9} className="px-10 py-2 text-xs text-muted">
            <span className="mr-4">置信度：{row.confidence === "high" ? "高" : row.confidence === "medium" ? "中" : "未知"}</span>
            识别依据：{row.evidence?.join("；") || "未提供"}
          </TableCell>
        </TableRow>
      );
    }
    const hasChildren = item.getCanExpand();
    const isOpen = item.getIsExpanded();
    const selected = item.getIsSelected();
    return (
      <TableRow {...measure} key={row.id}
        className={
          selected
            ? "h-table-row cursor-pointer border-b border-line bg-item-selected text-item-selected-text"
            : "h-table-row cursor-pointer border-b border-line hover:bg-item-hover"
        }
        onClick={() => { if (!killLock.current) item.toggleSelected(true); }}
        onDoubleClick={() => {
          if (hasChildren) item.toggleExpanded();
          else if (row.proc) loadDetail(row.proc);
        }}
        {...(row.proc && rowMenu(position => setMenu({
          ...position,
          appName: item.getParentRow()?.original.name || row.name,
          runtime: row.runtime || "",
          proc: row.proc!,
        })))}
      >
        <TableCell className="px-2">
          <div className="flex min-w-0 items-center gap-2">
            {depth > 0 ? <span className="inline-block w-5" /> : null}
            {hasChildren ? (
              <Button variant="icon"
                aria-label={`${isOpen ? "收起" : "展开"}${row.name}`}
                aria-expanded={isOpen}
                className="flex size-5 text-inherit"
                onClick={(e) => {
                  e.stopPropagation();
                  item.toggleExpanded();
                }}
              >
                {isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
              </Button>
            ) : (
              <span className="inline-block w-5" />
            )}
            <LocalAppIcon path={row.iconPath} runtime={row.runtime} isService={row.appKind === "service"} />
            <span className={selected ? "truncate font-semibold" : "truncate"} data-tip-overflow data-tip={row.name}>{row.name}</span>
          </div>
        </TableCell>
        <TableCell className="px-2 text-sm text-muted">
          {row.typeLabel}
        </TableCell>
        <TableCell className="px-2 text-right font-mono text-sm tabular-nums">{row.pidLabel}</TableCell>
        <TableCell className="whitespace-nowrap px-2 font-mono text-sm" data-tip={row.ports.join("、")}>
          {row.ports.length ? `${row.ports.slice(0, 2).join(", ")}${row.ports.length > 2 ? ` +${row.ports.length - 2}` : ""}` : "—"}
        </TableCell>
        <TableCell
          className={
            row.cpu > 80
              ? "px-2 text-right font-mono text-sm tabular-nums text-danger"
              : row.cpu > 30
                ? "px-2 text-right font-mono text-sm tabular-nums text-warn"
                : "px-2 text-right font-mono text-sm tabular-nums"
          }
        >
          {Number(row.cpu || 0).toFixed(1)}
        </TableCell>
        <TableCell className="whitespace-nowrap px-2 text-right font-mono text-sm tabular-nums">
          {formatBytes(row.rss || 0)}
        </TableCell>
        <TableCell className="whitespace-nowrap px-2 text-right font-mono text-sm tabular-nums">
          {formatIoPair(row, "disk")}
        </TableCell>
        <TableCell className="whitespace-nowrap px-2 text-right font-mono text-sm tabular-nums">
          {formatIoPair(row, "net")}
        </TableCell>
        <TableCell className="px-2 text-sm">
          {row.elapsed != null && row.elapsed > 0
            ? formatDurationLong(row.elapsed)
            : "—"}
        </TableCell>
      </TableRow>
    );
  }

  return (
    <Page
      title="应用进程"
      actions={
        <>
          <Button
            size="sm"
            disabled={!selectedTargets.length || isMissingIdentity || isKillDisabled}
            data-tip={isMissingIdentity ? missingIdentityTip : undefined}
            className="disabled:data-tip:pointer-events-auto"
            onClick={() => openKill(selectedTargets)}
          >
            {killButtonLabel}
          </Button>
        </>
      }
      onRefresh={async () => { await query.refetch({ throwOnError: true }); return true; }}
    >
      {(query.data?.warnings || []).length ? (
        <Notice tone="warning" text={(query.data?.warnings || []).join("；")} />
      ) : null}
      {query.error ? <Notice text={formatErr(query.error)} /> : null}

      <div className="mb-3 flex flex-wrap items-center gap-3">
          <RadioGroup
            aria-label="应用类型"
            value={runtime}
            onChange={setRuntime}
            options={radioOptions}
          />
          {languageOptions.length ? (
            <Select
              aria-label="开发语言"
              size="sm"
              className="w-36"
              placeholder="按语言筛选"
              value={runtime}
              onChange={setRuntime}
              options={languageOptions}
            />
          ) : null}
          <Input
            className="ml-auto h-8 w-72 rounded-control px-3 text-sm text-ink"
            value={keyword}
            placeholder="搜索名称 / 命令 / 路径 / 端口"
            onChange={(event) => setKeyword(event.target.value)}
          />
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* 表格直接铺在内容平面上，吸顶表头用 surface 底遮挡滚动内容 */}
        <div data-table-viewport="" className="surface-float min-h-48 flex-1 overflow-auto">
          <div className="min-w-[1180px]">
          <Table className="table-fixed">
            <TableHeader className="sticky top-0 z-10">
              <TableRow className="h-table-head border-b border-line bg-surface text-xs font-semibold text-muted">
                <SortableHeader
                  label="名称"
                  column={table.getColumn("name")}
                  className="w-[260px] px-2"
                />
                <SortableHeader
                  label="类型"
                  column={table.getColumn("type")}
                  className="w-28 px-2"
                />
                <SortableHeader
                  label="进程数/PID"
                  column={table.getColumn("processes")}
                  className="w-24 px-2 text-right"
                  align="right"
                />
                <SortableHeader
                  label="端口"
                  column={table.getColumn("port")}
                  className="w-28 px-2"
                />
                <SortableHeader
                  label="CPU%"
                  column={table.getColumn("cpu")}
                  className="w-20 px-2 text-right"
                  align="right"
                />
                <SortableHeader
                  label="内存"
                  column={table.getColumn("memory")}
                  className="w-24 px-2 text-right"
                  align="right"
                />
                <SortableHeader
                  label="磁盘读/写"
                  column={table.getColumn("disk")}
                  className="w-40 px-2 text-right"
                  align="right"
                />
                <SortableHeader
                  label="网络收/发"
                  column={table.getColumn("network")}
                  className="w-40 px-2 text-right"
                  align="right"
                />
                <TableHead className="w-24 px-2">运行时长</TableHead>
              </TableRow>
            </TableHeader>
            <VirtualTableBody rows={lines} colSpan={9} focusableRows={focusableRows}
              empty={
                <TableRow className="h-table-row border-b border-line">
                  <TableCell className="px-3 text-muted" colSpan={9}>
                    {query.isLoading
                      ? "正在读取本机进程…"
                      : keyword.trim() || runtime !== "all"
                        ? "无匹配应用"
                        : "未发现本机开发运行时或监听服务"}
                  </TableCell>
                </TableRow>
              }>
              {renderFlatRow}
            </VirtualTableBody>
          </Table>
          </div>
        </div>

      </div>

      <Dialog open={detail !== null} onOpenChange={(open) => !open && setDetail(null)}>
          {shownDetail ? (
            <DialogContent
              layerClassName="z-40"
              className={`flex max-h-[calc(100vh-48px)] w-[min(1280px,calc(100vw-64px))] flex-col overflow-hidden border-line border-t-4 bg-surface p-0 text-ink ${detailIsService ? "border-t-warn" : "border-t-accent"}`}
            >
              <div className="flex h-14 shrink-0 items-center gap-3 border-b border-line px-4">
                <div className="min-w-0 flex-1">
                  <DialogTitle className="truncate text-base font-semibold text-ink">
                    {baseName(shownDetail.exe) || `PID ${shownDetail.pid}`}
                  </DialogTitle>
                  <DialogDescription className="text-xs text-muted">
                    本机进程详情 PID {shownDetail.pid}
                  </DialogDescription>
                </div>
                <Button size="sm" onClick={() => setDetail(null)}>
                  关闭
                </Button>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto">
                <section
                  className={`border-b border-line px-4 py-4 ${detailIsService ? "bg-warn-soft" : "bg-accent-soft"}`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={detailKindTone}>{detailKindLabel}</Badge>
                    <Badge variant={detailConfidenceTone}>{detailConfidenceLabel}</Badge>
                  </div>
                  <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
                    <div>
                      <dt className="text-xs text-muted">用户</dt>
                      <dd className="mt-0.5 font-semibold">{shownDetail.user || "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted">父进程</dt>
                      <dd className="mt-0.5 font-mono font-semibold">{shownDetail.ppid || "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted">线程</dt>
                      <dd className="mt-0.5 font-mono font-semibold">{shownDetail.threadCount ?? "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted">监听端口</dt>
                      <dd className="mt-0.5 font-mono font-semibold text-info">
                        {(shownDetail.ports || []).join("、") || "—"}
                      </dd>
                    </div>
                  </dl>
                </section>

                <div className="space-y-section p-4">
                  <section>
                    <h3 className="text-sm font-semibold text-ink">监听地址</h3>
                    {(shownDetail.listenAddresses || []).length ? (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {(shownDetail.listenAddresses || []).map((address) => (
                          <code
                            key={address}
                            className="break-all rounded-tag bg-accent-soft px-2 py-1 font-mono text-xs text-accent"
                          >
                            {address}
                          </code>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-1 text-sm text-muted">未发现监听地址</p>
                    )}
                  </section>

                  {(shownDetail.evidence || []).length ? (
                    <section>
                      <h3 className="text-sm font-semibold text-ink">发现依据</h3>
                      <ul className="mt-1 space-y-1 text-sm text-muted">
                        {(shownDetail.evidence || []).map((item) => (
                          <li key={item} className="break-all">{item}</li>
                        ))}
                      </ul>
                    </section>
                  ) : null}

                  <section className="grid gap-3 border-y border-line py-3 text-sm">
                    <div className="min-w-0">
                      <div className="text-xs text-muted">可执行文件</div>
                      <div className="mt-0.5 break-all font-mono text-xs">{shownDetail.exe || "—"}</div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs text-muted">工作目录</div>
                      <div className="mt-0.5 break-all font-mono text-xs">{shownDetail.cwd || "—"}</div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs text-muted">命令</div>
                      <div className="mt-0.5 break-all font-mono text-xs">{shownDetail.cmd || "—"}</div>
                    </div>
                  </section>

                  {resourcesQuery.error ? (
                    <Notice text={formatErr(resourcesQuery.error)} />
                  ) : null}
                  {(resourcesQuery.data?.warnings || []).length ? (
                    <Notice
                      tone="warning"
                      text={(resourcesQuery.data?.warnings || []).join("；")}
                    />
                  ) : null}

                  <section>
                    <div className="mb-2 flex items-center justify-between gap-3 text-sm">
                      <h3 className="text-sm font-semibold text-ink">打开的文件与 socket</h3>
                      <span className="shrink-0 font-mono text-xs text-accent">
                        {resourcesQuery.isFetching
                          ? "读取中…"
                          : `${resourcesQuery.data?.resources?.length || 0} 项`}
                      </span>
                    </div>
                    <div data-table-viewport="" className="max-h-[min(46vh,560px)] overflow-auto">
                      {(resourcesQuery.data?.resources || []).length ? (
                        <Table className="min-w-[560px] text-xs">
                          {/* 详情弹窗内的资源 / 线程子表：数据量大且嵌在弹窗里，按 docs/design/specification.md §9 超高密特例用 32px 行 */}
                          <TableHeader className="sticky top-0 z-10 whitespace-nowrap bg-surface font-semibold text-muted">
                            <TableRow className="h-8 border-b border-line">
                              <TableHead className="w-10 px-2 text-center">序</TableHead>
                              <TableHead className="px-2">FD</TableHead>
                              <TableHead className="px-2">类型</TableHead>
                              <TableHead className="px-2">访问</TableHead>
                              <TableHead className="px-2">协议 / 状态</TableHead>
                              <TableHead className="min-w-64 px-2">名称 / 地址</TableHead>
                            </TableRow>
                          </TableHeader>
                          <VirtualTableBody rows={resourcesQuery.data?.resources || []} colSpan={6} rowHeightToken="--spacing-detail-row">
                            {(resource, index, measure) => (
                              <TableRow {...measure}
                                key={resource.fd + ":" + resource.type + ":" + resource.name}
                                className="border-b border-line align-top"
                              >
                                <TableCell className="px-2 py-1 text-center font-mono text-muted">
                                  {index + 1}
                                </TableCell>
                                <TableCell className="px-2 py-1 font-mono">{resource.fd || "—"}</TableCell>
                                <TableCell className="px-2 py-1">{resource.type || "—"}</TableCell>
                                <TableCell className="px-2 py-1 font-mono">{resource.access || "—"}</TableCell>
                                <TableCell className="px-2 py-1">
                                  {[resource.protocol, resource.state].filter(Boolean).join(" / ") || "—"}
                                </TableCell>
                                <TableCell className="break-all px-2 py-1">
                                  <div>{resource.name || "—"}</div>
                                  {resource.localAddress || resource.remoteAddress ? (
                                    <div className="text-muted">
                                      {resource.localAddress ? `本地：${resource.localAddress}` : ""}
                                      {resource.localAddress && resource.remoteAddress ? " → " : ""}
                                      {resource.remoteAddress ? `远端：${resource.remoteAddress}` : ""}
                                    </div>
                                  ) : null}
                                </TableCell>
                              </TableRow>
                            )}
                          </VirtualTableBody>
                        </Table>
                      ) : resourcesQuery.isFetching ? null : (
                        <div className="px-3 py-4 text-sm text-muted">未读取到打开资源</div>
                      )}
                    </div>
                  </section>

                  {(shownDetail.threads || []).length ? (
                    <section>
                      <h3 className="mb-2 text-sm font-semibold text-ink">线程</h3>
                      <div data-table-viewport="" className="max-h-40 overflow-auto">
                        <Table className="text-xs">
                          <TableHeader className="sticky top-0 bg-surface font-semibold text-muted">
                            <TableRow className="h-8 border-b border-line">
                              <TableHead className="w-10 px-2 text-center">序</TableHead>
                              <TableHead className="px-2">TID</TableHead>
                              <TableHead className="px-2">名称</TableHead>
                              <TableHead className="px-2">CPU</TableHead>
                              <TableHead className="px-2">状态</TableHead>
                            </TableRow>
                          </TableHeader>
                          <VirtualTableBody rows={shownDetail.threads || []} colSpan={5} rowHeightToken="--spacing-detail-row">
                            {(thread, index, measure) => (
                              <TableRow {...measure} key={thread.tid} className="h-detail-row border-b border-line">
                                <TableCell className="px-2 text-center font-mono text-muted">
                                  {index + 1}
                                </TableCell>
                                <TableCell className="px-2 font-mono">{thread.tid}</TableCell>
                                <TableCell className="px-2">{thread.name || "—"}</TableCell>
                                <TableCell className="px-2 font-mono">
                                  {Number(thread.cpu || 0).toFixed(1)}
                                </TableCell>
                                <TableCell className="px-2">{thread.state || "—"}</TableCell>
                              </TableRow>
                            )}
                          </VirtualTableBody>
                        </Table>
                      </div>
                    </section>
                  ) : null}
                </div>
              </div>
            </DialogContent>
          ) : null}
      </Dialog>

      <LocalAppContextMenu
        menu={menu}
        onClose={() => setMenu(null)}
        onDetail={loadDetail}
        isKillDisabled={isKillDisabled}
        onKill={(proc) => openKill([proc])}
      />

      <ConfirmDialog
        open={killTargets.length > 0}
        title={killTargets.length > 1 ? "结束应用" : "结束进程"}
        body={killTargets.length === 1
          ? `确定结束 PID ${killTargets[0].pid}${killTargets[0].cmd ? `（${killTargets[0].cmd.slice(0, 80)}）` : ""}？`
          : `确定结束 ${killTargets.length} 个进程（${killTargets.slice(0, 3).map(t => t.pid).join("、")}${killTargets.length > 3 ? "…" : ""}）？`}
        isBusy={isKilling}
        confirmText={isKilling ? "结束中" : killTargets.length > 1 ? "结束全部" : "结束"}
        onClose={() => { if (!killLock.current) setKillTargets([]); }}
        onConfirm={confirmKill}
      >
        <Checkbox className="mt-3" disabled={isKilling} checked={forceKill} onChange={setForceKill}>
          强制结束（SIGKILL；默认发送 SIGTERM）
        </Checkbox>
      </ConfirmDialog>
    </Page>
  );
}
