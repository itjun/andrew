import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { useSession } from "@/react/state/session";
import { CONNECTION_CHANGED, useHostConnections, watchInstancesQuery } from "@/react/lib/host-queries";
import { isConnectionLost, isTimeout } from "@/react/lib/host-connection-error";
import { isSameProcess, processDetailQuery, processIdentityHint, refreshProcesses, runtimeProcessesQuery } from "@/react/lib/process-queries";
import { processKeys, submitOnce, useIsSubmitting } from "@/react/lib/submit-once";
import { sortFn_basic, useTable } from "@tanstack/react-table";
import { sortedTableFeatures } from "@/utils/tableFeatures";
import { Table, TableHeader, TableRow, TableHead, VirtualTableBody, TableCell } from "@/react/components/ui/table";
import { textWidth } from "@/react/components/data-table";
import { sizingRows, VIRTUAL_LIST_THRESHOLD } from "@/react/lib/virtual-range";
import { Textarea } from "@/react/components/ui/textarea";
import { usePrefetchQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { chartEngineQuery } from "@/react/lib/chart-query";
import type * as echarts from "echarts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { api } from "@/api";
import type { agentapi, agentcli, monitor } from "@/api";
import { AppLogDialog } from "@/react/components/app-log-dialog";
import { TextCopy } from "@/react/components/text-reader";
import { Button } from "@/react/components/ui/button";
import { Checkbox } from "@/react/components/ui/checkbox";
import { ConfirmDialog } from "@/react/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/react/components/ui/dialog";
import { Notice, Page } from "@/react/components/page";
import { Badge } from "@/react/components/ui/badge";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { ChartHost } from "@/react/components/monitor/charts";
import { chartPalette, TREND_DOT, trendLineStyle, trendTooltip } from "@/react/lib/chart-style";
import { useThemeKey } from "@/react/lib/use-theme-mode";
import { readThemeColor } from "@/react/lib/utils";
import { updateSettings, useSettings } from "@/react/state/settings";
import { ActionMenu, MenuItem, rowMenu, type MenuPosition } from "@/react/components/ui/action-menu";
import {
  formatBytes,
  formatDurationLong,
  formatErr,
  formatScaledBytes,
  pickByteScale,
} from "@/utils/format";
import { settingsAccess } from "@/utils/settingsAccess";
import {
  isWatchServiceName,
  watchServiceSortKey,
} from "@/utils/watchServices";
import { patchWatchNotify } from "@/utils/watchYaml";

type InstRow = agentapi.JavaAppInstance;
type AppProcessCard = {
  host: string;
  proc: monitor.RuntimeProc;
  detail: monitor.JavaProcDetail | null;
  runtime: string;
};

function pad(n: number) {
  return n < 10 ? "0" + n : String(n);
}

function timeLabel(ts: number) {
  const d = new Date(ts * 1000);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function canSubscribeNotify(service: string) {
  return isWatchServiceName(service);
}

function canShutdown(row: InstRow) {
  if (!row.screen) return false;
  return (row.pid || 0) > 0 || (row.port || 0) > 0;
}

/** 解析 "YYYY-MM-DD HH:mm:ss"，返回距今秒数；解析失败返回 null */
function elapsedSinceStart(startTime: string): number | null {
  const m = startTime.match(
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/,
  );
  if (!m) return null;
  const d = new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    Number(m[6]),
  );
  if (Number.isNaN(d.getTime())) return null;
  return Math.floor((Date.now() - d.getTime()) / 1000);
}

function formatStartTimeCell(startTime: string | undefined): string {
  if (!startTime) return "";
  const elapsed = elapsedSinceStart(startTime);
  if (elapsed == null || elapsed <= 0) return startTime;
  const dur = formatDurationLong(elapsed);
  if (!dur || dur === "—") return startTime;
  return `${startTime}（${dur}）`;
}

function isOnline(row: InstRow) {
  return !!row.healthUp;
}

function isAppStarted(row: InstRow) {
  return (
    (row.pid || 0) > 0 ||
    (row.port || 0) > 0 ||
    !!row.processUp ||
    !!(row.screen || "").trim()
  );
}

function canOpenCharts(row: InstRow) {
  return !!row.service && isAppStarted(row) && isOnline(row);
}

function canOpenLogs(row: InstRow) {
  return row.runtime !== "bun" && row.pid > 0 && !!row.jarPath;
}

function canOpenProcess(row: InstRow) {
  return (row.pid || 0) > 0;
}

function appRuntimeKey(row: InstRow): string {
  return row.runtime === "bun" ? "bun" : "java";
}

function compareDeployVer(a: string, b: string): number {
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  const [aDateRaw = "", aSeq = "0"] = a.split("_");
  const [bDateRaw = "", bSeq = "0"] = b.split("_");
  const aDate = aDateRaw.length === 6 ? `20${aDateRaw}` : aDateRaw;
  const bDate = bDateRaw.length === 6 ? `20${bDateRaw}` : bDateRaw;
  if (aDate !== bDate) return aDate.localeCompare(bDate);
  return (parseInt(aSeq, 10) || 0) - (parseInt(bSeq, 10) || 0);
}

function maxDeployVer(versions: Iterable<string>): string {
  let latest = "";
  for (const raw of versions) {
    const v = (raw || "").trim();
    if (!v) continue;
    if (!latest || compareDeployVer(v, latest) > 0) latest = v;
  }
  return latest;
}

function latestDeployVerInRows(rows: InstRow[]): string {
  const vers: string[] = [];
  for (const r of rows) {
    vers.push(r.deployVer || "");
    vers.push(r.latestDeployVer || "");
  }
  return maxDeployVer(vers);
}

function latestDeployVerForRow(row: InstRow, byService: Map<string, string>): string {
  return byService.get(row.service || "") || "";
}

function isLatestDeploy(deployVer: string, latest: string): boolean {
  if (!deployVer || !latest) return false;
  return compareDeployVer(deployVer.trim(), latest.trim()) === 0;
}

function buildTableRows(
  instances: InstRow[],
  status: agentcli.WatchStatus[],
): InstRow[] {
  const bySvc = new Map(status.map((s) => [s.service || "", s]));
  const seen = new Set<string>();
  const rows: InstRow[] = instances.map((r) => {
    const name = r.service || "";
    seen.add(name);
    const st = bySvc.get(name);
    const group =
      name === "ai-agent" || name === "sapi-agent" ? "other" : r.group || "pro";
    return {
      ...r,
      group,
      runtime: r.runtime || st?.runtime || "java",
    };
  });
  for (const s of status) {
    const name = s.service || "";
    if (!name || seen.has(name)) continue;
    const group =
      name === "ai-agent" || name === "sapi-agent"
        ? "other"
        : ["oss", "im", "csp", "std", "telemetry"].includes(name)
          ? "std"
          : "pro";
    rows.push({
      service: name,
      runtime: s.runtime || "java",
      pid: 0,
      port: 0,
      deployVer: "",
      latestDeployVer: "",
      startTime: "",
      screen: "",
      jarPath: "",
      healthUp: false,
      processUp: false,
      ingressOn: false,
      ingressUp: false,
      status: "DOWN",
      group,
    });
  }
  return rows;
}

function bytesAxisFormatter(values: number[]) {
  const max = Math.max(0, ...values);
  const scale = pickByteScale(max || 1);
  return {
    formatter: (v: number) => formatScaledBytes(v, scale.divisor),
    name: scale.unit,
  };
}

type AppChartMark = { name: string; x: string; down: boolean };

function lineOption(opts: {
  xData: string[];
  series: { name: string; data: number[]; tone?: "comparison" | "gc"; yAxisIndex?: number }[];
  unit?: "bytes" | "raw";
  formatStr?: string;
  markLines?: AppChartMark[];
  dualBytesOnRight?: boolean;
}): echarts.EChartsOption {
  const palette = chartPalette();
  const { muted, line } = palette;
  const danger = readThemeColor("--color-danger", palette.danger);
  const markLineData = (opts.markLines || []).map((m) => ({
    name: m.name,
    xAxis: m.x,
    lineStyle: { color: m.down ? danger : muted },
  }));
  const allY = opts.series.flatMap((s) => s.data);
  const bytesFmt =
    opts.unit === "bytes" ? bytesAxisFormatter(allY) : null;

  const yAxes: echarts.YAXisComponentOption[] = [
    {
      type: "value",
      min: 0,
      axisLabel: {
        fontSize: 12,
        color: muted,
        formatter: bytesFmt ? (v: number) => bytesFmt.formatter(v) : undefined,
      },
      name: bytesFmt?.name || opts.formatStr,
      nameTextStyle: { fontSize: 12, color: muted },
      splitLine: { lineStyle: { color: line } },
    },
  ];

  if (opts.dualBytesOnRight) {
    const rightSeries = opts.series.find((s) => s.yAxisIndex === 1);
    const rightFmt = bytesAxisFormatter(rightSeries?.data || [0]);
    yAxes.push({
      type: "value",
      min: 0,
      axisLabel: {
        fontSize: 12,
        color: muted,
        // 单位跟在刻度后，避免轴名「GB」和图例「主机 内存」挤在右上角
        formatter: (v: number) => {
          const n = rightFmt.formatter(v);
          if (n === "0") return "0";
          return `${n} ${rightFmt.name}`;
        },
      },
      splitLine: { show: false },
    });
  }

  const colors = opts.series.map((s) => palette[s.tone ?? "primary"]);
  return {
    textStyle: { fontFamily: readThemeColor("--app-font-family", readThemeColor("--font-sans", "sans-serif")) },
    color: colors,
    grid: { left: 8, right: 16, top: 28, bottom: 28, containLabel: true },
    tooltip: {
      ...trendTooltip(),
      formatter: (params) => {
        const items = Array.isArray(params) ? params : [params];
        if (!items.length) return "";
        // echarts 类型里 axis 触发时才有 axisValueLabel，CallbackDataParams 未声明，这里补上
        const first = items[0] as (typeof items)[number] & { axisValueLabel?: string };
        const head = String(first.axisValueLabel ?? first.name ?? "");
        const lines = items.map((p) => {
          const name = String(p.seriesName ?? "");
          const raw = typeof p.value === "number" ? p.value : Number(p.value);
          let text: string;
          if (!Number.isFinite(raw)) {
            text = String(p.value ?? "");
          } else if (opts.unit === "bytes") {
            text = formatBytes(raw);
          } else if (
            opts.dualBytesOnRight &&
            opts.series[p.seriesIndex ?? -1]?.yAxisIndex === 1
          ) {
            text = formatBytes(raw);
          } else if (name.includes("CPU")) {
            text = `${raw.toFixed(2)}%`;
          } else if (name === "GC pause") {
            text = `${raw.toFixed(2)} ms`;
          } else if (Number.isInteger(raw)) {
            text = String(raw);
          } else {
            text = raw.toFixed(2);
          }
          return `${p.marker}${name} ${text}`;
        });
        return [head, ...lines].join("<br/>");
      },
    },
    // 图表文字同样遵守桌面端最小 12px（docs/design/specification.md §3.2）
    legend: { top: 0, right: 0, textStyle: { fontSize: 12, color: muted } },
    xAxis: {
      type: "category",
      data: opts.xData,
      boundaryGap: false,
      axisTick: { show: false },
      axisLabel: { fontSize: 12, color: muted, hideOverlap: true, alignMinLabel: "left", alignMaxLabel: "right" },
      axisLine: { lineStyle: { color: line } },
    },
    yAxis: yAxes,
    series: opts.series.map((s, index) => ({
      ...trendLineStyle({ color: colors[index]!, values: s.data }),
      name: s.name,
      data: s.data,
      yAxisIndex: s.yAxisIndex || 0,
      z: s.tone ? 3 : 2,
      markLine:
        index === 0 && markLineData.length
          ? {
              symbol: "none",
              label: { show: false },
              lineStyle: { type: TREND_DOT, color: muted, width: 1.25 },
              data: markLineData,
            }
          : undefined,
    })),
  };
}

type ColAlign = "left" | "right" | "center";

/**
 * 三张表共用的列定义：table-layout fixed + 同一 colgroup，保证列在卡片间垂直对齐。
 * 启动时间保留足够宽度展示日期和运行时长，路径列占剩余宽度。
 */
const APP_COLUMNS: {
  key: string;
  label: string;
  width?: number;
  span?: number;
  align: ColAlign;
}[] = [
  { key: "idx", label: "序", width: 40, align: "left" },
  { key: "service", label: "标识", width: 160, align: "left" },
  { key: "port", label: "端口", width: 72, align: "right" },
  { key: "deployVer", label: "部署版本", width: 200, align: "left" },
  { key: "startTime", label: "启动时间", width: 440, align: "left" },
  { key: "screen", label: "会话", width: 140, align: "left" },
  { key: "jarPath", label: "路径", span: 2, align: "left" },
  { key: "status", label: "状态", width: 72, align: "left" },
  { key: "subscribe", label: "订阅", width: 56, align: "center" },
  { key: "action", label: "操作", width: 64, align: "right" },
];

/** 端口 ~ 路径 共 6 个物理列（路径占 2），未运行时合并成一格 */
const IDLE_SPAN_COLS = 6;

function alignClass(align: ColAlign) {
  if (align === "right") return "text-right";
  if (align === "center") return "text-center";
  return "text-left";
}

/** 首列左内边距 16px 与标题行对齐，末列右内边距 16px 与卡片边对齐 */
function cellPadClass(index: number) {
  if (index === 0) return "pl-4 pr-2";
  if (index === APP_COLUMNS.length - 1) return "pl-2 pr-4";
  return "px-3";
}

/* 服务类别色只用于名称旁的圆点。文字和状态各取自己的角色。 */
const SERVICE_COLORS = [
  "var(--color-chart-1)", "var(--color-chart-comparison)", "var(--color-chart-gc)",
  "var(--meter-warn)", "var(--color-category-yellow)", "var(--color-category-pink)",
];

export function serviceNameColors(rows: { service: string }[]): Map<string, string> {
  const names = [...new Set(rows.map((row) => row.service).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, "en"),
  );
  const colors = new Map<string, string>();
  names.forEach((name, index) => {
    colors.set(name, SERVICE_COLORS[index % SERVICE_COLORS.length]);
  });
  return colors;
}

function AppsTable({
  title,
  rows,
  latestByService,
  nameColors,
  subscribed,
  migrated,
  onToggleSubscribe,
  onRowContextMenu,
  onShutdown,
}: {
  title: string;
  rows: InstRow[];
  latestByService: Map<string, string>;
  nameColors: Map<string, string>;
  migrated: (service: string) => boolean;
  subscribed: (service: string) => boolean;
  onToggleSubscribe: (service: string, on: boolean) => void;
  onRowContextMenu: (row: InstRow, position: MenuPosition) => void;
  onShutdown: (row: InstRow) => void;
}) {
  const onlineCount = rows.filter((r) => isOnline(r)).length;
  const table = useTable({
    features: sortedTableFeatures, data: rows,
    initialState: { sorting: [{ id: "service", desc: false }, { id: "port", desc: false }] },
    columns: [
      { id: "service", accessorFn: (row) => watchServiceSortKey(row.service || ""), sortFn: sortFn_basic },
      { id: "port", accessorFn: (row) => row.port || 0, sortFn: sortFn_basic },
    ],
  });

  // 全部在线 ok，部分在线 warn，无在线 neutral
  let countTone: "ok" | "warn" | "neutral" = "neutral";
  if (onlineCount > 0 && onlineCount === rows.length) {
    countTone = "ok";
  } else if (onlineCount > 0) {
    countTone = "warn";
  }

  return (
    <section className="surface-float overflow-hidden">
      <div className="flex h-10 items-center justify-between gap-3 px-4">
        <h2 className="truncate text-sm font-semibold text-ink">{title}</h2>
        <Badge variant={countTone} className="tabular-nums">
          {onlineCount}/{rows.length} 在线
        </Badge>
      </div>
      <div className="overflow-auto">
        <div className="min-w-[1440px]">
        <Table className="table-fixed">
          <colgroup>
            {APP_COLUMNS.map((col) => (
              <col
                key={col.key}
                span={col.span}
                style={col.width ? { width: col.width } : undefined}
              />
            ))}
          </colgroup>
          <TableHeader>
            <TableRow className="h-table-head border-b border-line text-xs font-semibold text-muted">
              {APP_COLUMNS.map((col, i) => (
                <TableHead
                  key={col.key}
                  colSpan={col.span}
                  className={`${cellPadClass(i)} ${alignClass(col.align)} font-semibold whitespace-nowrap`}
                >
                  {col.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <VirtualTableBody rows={table.getRowModel().rows} colSpan={11} focusableRows="all">
            {({ original: row }, idx, measure) => {
              const latest = latestDeployVerForRow(row, latestByService);
              const latestHit = isLatestDeploy(row.deployVer || "", latest);
              const chartsAvailable = canOpenCharts(row);
              const online = isOnline(row);
              const started = isAppStarted(row);
              const nameColor = nameColors.get(row.service) || "var(--color-ink)";
              return (
                <TableRow {...measure}
                  key={`${row.service}-${row.pid}-${row.port}-${idx}`}
                  className={
                    chartsAvailable
                      ? "group h-table-row border-b border-line last:border-b-0 hover:bg-item-hover"
                      : "h-table-row border-b border-line text-muted last:border-b-0"
                  }
                  {...rowMenu(position => onRowContextMenu(row, position))}
                >
                  <TableCell className="pl-4 pr-2 text-left align-middle font-mono text-xs tabular-nums text-muted">
                    {idx + 1}
                  </TableCell>
                  <TableCell
                    className={
                      online
                        ? "px-3 align-middle font-mono text-sm font-semibold text-ink"
                        : "px-3 align-middle font-mono text-sm font-semibold text-muted"
                    }
                  >
                    <span className="inline-flex max-w-full items-center gap-1.5">
                      <span
                        className="inline-block h-2 w-2 shrink-0 rounded-full"
                        style={{ background: online ? nameColor : "var(--color-line)" }}
                        aria-hidden
                      />
                      <span className="truncate">
                        {row.service}
                      </span>
                      {row.runtime === "bun" ? <Badge>Bun</Badge> : null}
                    </span>
                  </TableCell>
                  {started ? (
                    <>
                      <TableCell
                        className={
                          latestHit && row.port
                            ? "px-3 text-right align-middle font-mono text-sm font-semibold tabular-nums text-success-text"
                            : "px-3 text-right align-middle font-mono text-sm tabular-nums"
                        }
                      >
                        {row.port || ""}
                      </TableCell>
                      <TableCell className="px-3 align-middle">
                        {row.deployVer ? (
                          <span className="inline-flex items-center gap-2 whitespace-nowrap">
                            <span
                              className={
                                latestHit
                                  ? "font-mono text-sm font-semibold tabular-nums text-success-text"
                                  : "font-mono text-sm tabular-nums"
                              }
                            >
                              {row.deployVer}
                            </span>
                            {latestHit ? <Badge variant="ok">最新</Badge> : null}
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell
                        className="truncate px-3 align-middle font-mono text-sm tabular-nums"
                        data-tip={formatStartTimeCell(row.startTime)} data-tip-overflow=""
                      >
                        {formatStartTimeCell(row.startTime)}
                      </TableCell>
                      <TableCell
                        className="truncate px-3 align-middle font-mono text-sm"
                        data-tip={row.screen || ""} data-tip-overflow=""
                      >
                        {row.screen || ""}
                      </TableCell>
                      <TableCell
                        colSpan={2}
                        className="truncate px-3 align-middle font-mono text-sm text-muted"
                        data-tip={row.jarPath || ""} data-tip-overflow=""
                      >
                        {row.jarPath || ""}
                      </TableCell>
                    </>
                  ) : (
                    // 未运行：端口 ~ 路径合并成一格，不逐格填破折号
                    <TableCell colSpan={IDLE_SPAN_COLS} className="px-3 align-middle text-xs text-muted">
                      未运行
                    </TableCell>
                  )}
                  <TableCell className="px-3 align-middle">
                    {online ? <Badge variant="ok">在线</Badge> : <Badge variant="neutral">离线</Badge>}
                  </TableCell>
                  <TableCell
                    className="px-3 text-center align-middle"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {canSubscribeNotify(row.service) ? (
                      <Checkbox
                        aria-label="通知订阅"
                        data-tip={migrated(row.service) ? "已迁移到 Java 组件" : "写入通知订阅设置"}
                        disabled={migrated(row.service)}
                        checked={subscribed(row.service)}
                        onChange={(checked) => onToggleSubscribe(row.service, checked)}
                      />
                    ) : null}
                  </TableCell>
                  <TableCell
                    className="pl-2 pr-4 text-right align-middle"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {canShutdown(row) ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-danger"
                        onClick={() => onShutdown(row)}
                      >
                        下架
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              );
            }}
          </VirtualTableBody>
        </Table>
        </div>
      </div>
    </section>
  );
}

type AppMenuTarget = MenuPosition & { row: InstRow };

export function AppMenu({
  target,
  name,
  onClose,
  onOpen,
  onOpenProcess,
  onOpenLogs,
  extra,
}: {
  extra?: ReactNode;
  target: MenuPosition;
  name: string;
  onClose: () => void;
  onOpen?: () => void;
  onOpenProcess?: () => void;
  onOpenLogs?: () => void;
}) {
  const client = useQueryClient();
  const first = target.anchor ? [onOpenProcess, onOpenLogs, onOpen].findIndex(Boolean) : -1;
  return (
    <ActionMenu x={target.x} y={target.y} anchor={target.anchor} label={`${name} 应用操作`} onClose={onClose}
      dismissOn={["scroll", "resize"]}
      className="[&_button]:h-9 [&_button:disabled]:opacity-40">
      <MenuItem autoFocus={first === 0} label="进程信息" disabled={!onOpenProcess} onClick={() => onOpenProcess?.()} />
      <MenuItem autoFocus={first === 1} label="应用日志" disabled={!onOpenLogs} onClick={() => onOpenLogs?.()} />
      <MenuItem autoFocus={first === 2} label="监控曲线" disabled={!onOpen}
        onFocus={() => { void client.prefetchQuery(chartEngineQuery); }} onClick={() => onOpen?.()} />
      {extra}
    </ActionMenu>
  );
}

function ProcessDetailRow({ label, value, copyText }: { label: string; value: ReactNode; copyText?: string }) {
  return (
    <div className="flex gap-4">
      <span className="w-24 shrink-0 text-muted">{label}</span>
      <span className="min-w-0 break-all font-mono text-sm">
        {value ?? "—"}
        {copyText ? (
          <span className="ml-1 inline-flex align-middle text-muted">
            <TextCopy text={copyText} label={`复制${label}`} />
          </span>
        ) : null}
      </span>
    </div>
  );
}

const watchSchema = z.object({
  yaml: z.string().refine((value) => !!value.trim(), "请填写监视配置"),
});

export function AppsPage({ host }: { host: string }) {
  const settings = useSettings(({ hostAppNotifySubs, javaSubscriptions }) => ({ hostAppNotifySubs, javaSubscriptions }));
  const flash = useFlashMessage();
  const connection = useSession().hostsByName.get(host);
  const connectionId = connection?.connectionId ?? "";
  const { signal, revision } = useHostConnections(connection ? [connection] : []);
  const [draft, setDraft] = useState<{ request: AbortSignal; revision: number } | null>(null);
  const isDraftStale = !!draft && draft.revision !== revision;
  const configLock = useMemo(() => ({ current: false }), [revision]);
  const client = useQueryClient();
  const watchKey = ["app-watch-config", host, connectionId];
  const configKeys = [JSON.stringify(watchKey)];
  const isConfigBusy = useIsSubmitting(configKeys);
  const pendingConfig = useRef<{ before: string; submitted: string } | null>(null);
  const config = useForm({ resolver: zodResolver(watchSchema), defaultValues: { yaml: "" } });
  const originalConfig = config.formState.defaultValues?.yaml ?? "";
  const [shutdownTarget, setShutdownTarget] = useState<(InstRow & { connectionId: string }) | null>(null);
  const shutdownLock = useRef(false);
  const shutdownKeys = processKeys(host, shutdownTarget?.pid);
  if (shutdownTarget) shutdownKeys.push(JSON.stringify(["shutdown", host, shutdownTarget.service, shutdownTarget.port, shutdownTarget.screen]));
  const isShuttingDown = useIsSubmitting(shutdownKeys);

  const [chartMenu, setChartMenu] = useState<AppMenuTarget | null>(null);
  const [logTarget, setLogTarget] = useState<{ host: string; row: InstRow } | null>(null);
  const [processCard, setProcessCard] = useState<AppProcessCard | null>(null);
  const [isConfirmingKill, setConfirmingKill] = useState(false);
  const [killError, setKillError] = useState("");
  const processLock = useRef(false);
  const killKeys = processKeys(host, processCard?.proc.pid);
  const isKilling = useIsSubmitting(killKeys);
  const [selectedService, setSelectedService] = useState("");
  const [refreshVersion, setRefreshVersion] = useState(0);

  const instances = useQuery({
    ...watchInstancesQuery(host, connectionId),
    refetchInterval: 8000,
  });
  const status = useQuery({
    queryKey: ["apps-status", host, connectionId],
    queryFn: () => api.agentWatchStatus(host),
    refetchInterval: 8000,
  });

  const tableRows = useMemo(
    () => buildTableRows(instances.data || [], status.data || []),
    [instances.data, status.data],
  );

  const stdInstances = useMemo(
    () => tableRows.filter((r) => r.group === "std"),
    [tableRows],
  );
  const proInstances = useMemo(
    () => tableRows.filter((r) => r.group === "pro"),
    [tableRows],
  );
  const otherInstances = useMemo(
    () => tableRows.filter((r) => r.group === "other"),
    [tableRows],
  );

  const nameColors = useMemo(() => serviceNameColors(tableRows), [tableRows]);

  const latestByService = useMemo(() => {
    const m = new Map<string, string>();
    const bySvc = new Map<string, InstRow[]>();
    for (const r of tableRows) {
      const name = r.service || "";
      if (!name) continue;
      let list = bySvc.get(name);
      if (!list) {
        list = [];
        bySvc.set(name, list);
      }
      list.push(r);
    }
    for (const [name, list] of bySvc) {
      m.set(name, latestDeployVerInRows(list));
    }
    return m;
  }, [tableRows]);

  const sections = [
    { key: "std", title: "标准版服务", rows: stdInstances },
    { key: "pro", title: "私有化服务", rows: proInstances },
    { key: "other", title: "云组件服务", rows: otherInstances },
  ].filter((s) => s.rows.length > 0);

  const isBun = useMemo(() => {
    const row = tableRows.find((r) => r.service === selectedService);
    if (row?.runtime === "bun") return true;
    const st = (status.data || []).find((s) => s.service === selectedService);
    return st?.runtime === "bun";
  }, [tableRows, status.data, selectedService]);

  const openProcess = (row: InstRow) => submitOnce(processLock, async () => {
    if (!canOpenProcess(row)) return;
    flash.clearError();
    try {
      const runtime = appRuntimeKey(row);
      const [procs, detail] = await Promise.all([
        client.fetchQuery(runtimeProcessesQuery(host, runtime)),
        client.fetchQuery(processDetailQuery(host, row.pid)).catch(() => null),
      ]);
      const proc = procs.find((p) => p.pid === row.pid);
      if (!proc) {
        flash.showError("未找到对应进程，可能已退出");
        return;
      }
      setProcessCard({ host, proc, detail, runtime });
    } catch (e) {
      flash.showError(formatErr(e));
    }
  });

  const killProcessFromCard = submitOnce(processLock, async () => {
    if (!isConfirmingKill || processCard?.host !== host) return;
    const { proc, runtime } = processCard;
    if (!proc.identity) return;
    setKillError("");
    // 卡片可以长时间停留。发送信号前重新核对身份，读取失败时不提交。
    try {
      const current = await client.fetchQuery(runtimeProcessesQuery(host, runtime));
      if (!isSameProcess(proc, current.find(item => item.pid === proc.pid))) {
        setConfirmingKill(false);
        setProcessCard(null);
        flash.showError("进程已变化或已退出，请重新选择");
        await refreshApps();
        return;
      }
    } catch (error) {
      setKillError(formatErr(error));
      return;
    }
    try {
      await api.killProcess(host, proc.pid, false, proc.identity);
      setConfirmingKill(false);
      setProcessCard(null);
      flash.showToast("已发送信号");
      setRefreshVersion(version => version + 1);
    } catch (e) {
      const message = formatErr(e);
      if (!isTimeout(message)) return setKillError(message);
      setConfirmingKill(false);
      setProcessCard(null);
      flash.showError(message);
      await refreshApps();
    }
    await refreshProcesses(client, host, proc.pid);
  }, killKeys);

  // 信号发出后等进程退出。只刷新数据，不能清除用户后来遇到的错误。
  const refreshInstances = instances.refetch;
  const refreshStatus = status.refetch;
  const refreshApps = useCallback((throwOnError = false) => Promise.all([
    refreshInstances({ throwOnError }), refreshStatus({ throwOnError }),
  ]), [refreshInstances, refreshStatus]);
  useEffect(() => {
    if (!refreshVersion) return;
    const timer = window.setTimeout(() => { void refreshApps(); }, 1500);
    return () => window.clearTimeout(timer);
  }, [refreshVersion, refreshApps]);

  async function readConfig() {
    if (!connectionId) throw new Error("主机不存在，请刷新主机列表");
    const { yaml } = await client.fetchQuery({
      queryKey: watchKey, queryFn: () => api.agentGetWatch(host, connectionId),
      gcTime: 0, staleTime: 0, retry: false, networkMode: "always",
    });
    if (typeof yaml !== "string") throw new Error("读取监视配置失败");
    return yaml;
  }

  const openCfg = submitOnce(configLock, async () => {
    const request = signal.current;
    if (!request || request.aborted) return;
    flash.clear();
    try {
      const yaml = await readConfig();
      if (request.aborted) return;
      pendingConfig.current = null;
      config.reset({ yaml });
      setDraft({ request, revision });
    } catch (e) {
      if (!request.aborted) flash.showError(formatErr(e));
    }
  }, configKeys);

  // Agent 按原文保存 watch.yml。超时后只核对，用户再次下发前也要防止覆盖别人的修改。
  async function verifyConfig(merged: string) {
    const pending = pendingConfig.current;
    if (!pending) return originalConfig;
    let current: string;
    try {
      current = await readConfig();
    } catch (cause) {
      throw Object.assign(new Error("无法核对监视配置，请重试读取。"), { cause });
    }
    if (current !== merged && current !== pending.before && current !== pending.submitted) {
      throw new Error("远端监视配置已变化，请重新打开后核对。");
    }
    return current;
  }

  const saveCfg = submitOnce(configLock, config.handleSubmit(async ({ yaml }) => {
    if (!draft || isDraftStale || draft.request.aborted) return;
    flash.clear();
    try {
      const merged = patchWatchNotify(yaml, {
        wecomWebhook: settingsAccess().effectiveWecomWebhook(),
      });
      config.setValue("yaml", merged);
      const before = await verifyConfig(merged);
      if (draft.request.aborted) return;
      if (!pendingConfig.current || before !== merged) {
        // 下发只有一次。原生端会区分明确拒绝和写入后没有收到完整回执。
        const receipt = await api.agentPutWatch(host, merged, connectionId).catch(error => {
          const reason = formatErr(error);
          if (!isTimeout(reason) && !isConnectionLost(error) && !/unexpected end of JSON input/i.test(reason)) throw error;
          return { isConfirmed: false, message: reason };
        });
        if (draft.request.aborted) return;
        if (receipt?.isConfirmed !== true) {
          pendingConfig.current = { before, submitted: merged };
          if (await verifyConfig(merged) !== merged) throw new Error(receipt?.message || "未收到监视配置的保存确认");
        }
      }
      if (draft.request.aborted) return;
      pendingConfig.current = null;
      setDraft(null);
      flash.showToast("监视配置已下发");
      await refreshApps();
    } catch (e) {
      if (!draft.request.aborted) flash.showError(formatErr(e));
    }
  }, (errors) => flash.showError(errors.yaml?.message || "请检查监视配置")), configKeys);

  const confirmShutdown = submitOnce(shutdownLock, async () => {
    if (!shutdownTarget) return;
    if (!connectionId || shutdownTarget.connectionId !== connectionId) {
      setShutdownTarget(null);
      flash.showError(CONNECTION_CHANGED);
      return;
    }
    try {
      const req: agentapi.AppShutdownReq = {
        service: shutdownTarget.service,
        pid: shutdownTarget.pid,
        port: shutdownTarget.port,
        screen: shutdownTarget.screen,
      };
      const r = await api.agentAppShutdown(host, req, shutdownTarget.connectionId);
      if (r.ok) {
        flash.showToast(r.msg || "已发起下架");
        setRefreshVersion(version => version + 1);
      } else {
        flash.showError(r.msg || "下架失败");
      }
      setShutdownTarget(null);
    } catch (e) {
      const message = formatErr(e);
      flash.showError(message);
      if (isTimeout(message)) {
        setShutdownTarget(null);
        await refreshApps();
      }
    }
  }, shutdownKeys);

  function isSubscribed(service: string) {
    return (settings.hostAppNotifySubs[host] || []).includes(service);
  }

  function toggleSubscribe(service: string, on: boolean) {
    const current = settings.hostAppNotifySubs;
    const list = new Set(current[host] || []);
    if (on) list.add(service);
    else list.delete(service);
    // 与「通知 → 订阅」同一套 hostAppNotifySubs / setNotifySubs
    updateSettings({ hostAppNotifySubs: { ...current, [host]: [...list] } });
  }

  useEffect(() => {
    setSelectedService("");
    setChartMenu(null);
    setLogTarget(null);
    setProcessCard(null);
    setConfirmingKill(false);
  }, [host]);

  return (
    <Page
      title="应用"
      onRefresh={async () => { await refreshApps(true); return true; }}
      actions={
        <Button variant="ghost" size="sm" disabled={isConfigBusy} onClick={openCfg}>
          监视配置
        </Button>
      }
    >
      {instances.error ? <Notice text={formatErr(instances.error)} /> : null}
      {status.error ? <Notice text={formatErr(status.error)} /> : null}

      {instances.isLoading ? (
        <div className="py-8 text-center text-sm text-muted" role="status">
          加载中…
        </div>
      ) : sections.length === 0 ? (
        <div className="py-8 text-center text-sm text-muted">暂无监视实例</div>
      ) : (
        <div className="flex flex-col gap-section">
        {sections.map((sec) => (
          <AppsTable
            key={sec.key}
            title={sec.title}
            rows={sec.rows}
            latestByService={latestByService}
            nameColors={nameColors}
            subscribed={isSubscribed}
            migrated={(name) => settings.javaSubscriptions.some((r) => r.host === host && r.legacy === name)}
            onToggleSubscribe={toggleSubscribe}
            onRowContextMenu={(row, position) => setChartMenu({ row, ...position })}
            onShutdown={row => setShutdownTarget({ ...row, connectionId })}
          />
        ))}
        </div>
      )}

      {chartMenu ? (
        <AppMenu
          target={chartMenu}
          onClose={() => setChartMenu(null)}
          name={chartMenu.row.service}
          onOpen={canOpenCharts(chartMenu.row) ? () => setSelectedService(chartMenu.row.service) : undefined}
          onOpenProcess={canOpenProcess(chartMenu.row) ? openProcess(chartMenu.row) : undefined}
          onOpenLogs={canOpenLogs(chartMenu.row) ? () => setLogTarget({ host, row: chartMenu.row }) : undefined}
        />
      ) : null}

      {logTarget?.host === host ? (
        <AppLogDialog
          key={`${host}-${logTarget.row.pid}-${logTarget.row.jarPath}`}
          host={host}
          row={logTarget.row}
          onClose={() => setLogTarget(null)}
        />
      ) : null}

      {processCard?.host === host ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !processLock.current) setProcessCard(null);
          }}
        >
          <DialogContent aria-describedby={undefined} className="w-[min(640px,calc(100vw-32px))]">
            <DialogTitle>{`进程 PID ${processCard.proc.pid}`}</DialogTitle>
            <div className="mt-4 space-y-2 text-sm">
              <ProcessDetailRow label="用户" value={processCard.proc.user || "—"} />
              <ProcessDetailRow label="部署" value={processCard.proc.deploy || "—"} />
              {processCard.proc.service ? (
                <ProcessDetailRow label="systemd" value={processCard.proc.service} />
              ) : null}
              {processCard.proc.container ? (
                <ProcessDetailRow
                  label="容器"
                  value={`${processCard.proc.container}（${processCard.proc.image || "镜像未知"}）`}
                />
              ) : null}
              <ProcessDetailRow label="入口" value={processCard.proc.entry || "—"} copyText={processCard.proc.entry} />
              <ProcessDetailRow
                label="端口"
                value={(processCard.proc.ports || []).join("、") || "—"}
              />
              <ProcessDetailRow
                label="CPU / 内存"
                value={`${processCard.proc.cpu.toFixed(2)}% / ${formatBytes(processCard.proc.rss)}（${processCard.proc.mem.toFixed(1)}%）`}
              />
              {processCard.runtime === "java" ? (
                <ProcessDetailRow
                  label="堆"
                  value={
                    processCard.proc.xms || processCard.proc.xmx
                      ? `${processCard.proc.xms ? formatBytes(processCard.proc.xms) : "默认"} ~ ${
                          processCard.proc.xmx ? formatBytes(processCard.proc.xmx) : "默认"
                        }`
                      : "未显式设置"
                  }
                />
              ) : null}
              <ProcessDetailRow
                label="已运行"
                value={formatDurationLong(processCard.proc.elapsed)}
              />
              {processCard.detail ? (
                <>
                  <ProcessDetailRow
                    label="工作目录"
                    value={processCard.detail.workDir || "—（无权限）"}
                    copyText={processCard.detail.workDir}
                  />
                  <ProcessDetailRow
                    label="可执行"
                    value={processCard.detail.exePath || "—（无权限）"}
                  />
                  <ProcessDetailRow
                    label="磁盘 IO"
                    value={
                      processCard.detail.readBytes || processCard.detail.writeBytes ? (
                        <span className="tabular-nums">
                          <span className="io-readout-read">
                            读 {formatBytes(processCard.detail.readBytes)}
                          </span>
                          {" / "}
                          <span className="io-readout-write">
                            写 {formatBytes(processCard.detail.writeBytes)}
                          </span>
                        </span>
                      ) : (
                        "—（无权限）"
                      )
                    }
                  />
                </>
              ) : null}
              <ProcessDetailRow label="命令行" value={processCard.proc.args || "—"} copyText={processCard.proc.args} />
            </div>
            <DialogFooter>
              <Button
                variant="danger"
                disabled={isKilling || !processCard.proc.identity}
                data-tip={processCard.proc.identity ? undefined : processIdentityHint}
                className="disabled:data-tip:pointer-events-auto"
                onClick={() => { setKillError(""); setConfirmingKill(true); }}
              >
                结束
              </Button>
              <Button disabled={isKilling} onClick={() => setProcessCard(null)}>关闭</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}

      <ConfirmDialog
        open={isConfirmingKill && processCard?.host === host}
        title="结束进程"
        body={processCard && `确定要结束（SIGTERM）进程 ${processCard.proc.pid} 吗？\n${(processCard.proc.args || "").slice(0, 120)}`}
        confirmText="结束进程"
        isBusy={isKilling}
        onClose={() => { if (!processLock.current) setConfirmingKill(false); }}
        onConfirm={killProcessFromCard}
      >
        {killError && <Notice text={killError} />}
      </ConfirmDialog>

      {selectedService && (
        <AppChartsDialog host={host} selectedService={selectedService} isBun={isBun} onClose={() => setSelectedService("")} />
      )}

      <Dialog open={!!draft} onOpenChange={(v) => !v && !configLock.current && setDraft(null)}>
        <DialogContent aria-busy={isConfigBusy || undefined} className="w-[min(720px,calc(100%-32px))]">
          <DialogTitle>下发 watch.yml</DialogTitle>
          <form onSubmit={saveCfg}>
          {isDraftStale && <div role="alert" className="mt-3"><Notice text="主机连接已变化。可复制原草稿，关闭后请重新打开。" /></div>}
          <Textarea
            className="mt-3 h-64 w-full rounded-control p-3 font-mono text-xs text-ink"
            {...config.register("yaml")}
            readOnly={isConfigBusy || isDraftStale}
          />
          <DialogFooter>
            <Button disabled={isConfigBusy} onClick={() => setDraft(null)}>取消</Button>
            <Button type="submit" variant="primary" disabled={isConfigBusy || isDraftStale}>
              下发
            </Button>
          </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!shutdownTarget}
        onOpenChange={(v) => !v && !shutdownLock.current && setShutdownTarget(null)}
      >
        <DialogContent aria-busy={isShuttingDown || undefined} className="w-[min(480px,calc(100%-32px))]">
          <DialogTitle>确认下架</DialogTitle>
          <DialogDescription>
            将直接终止进程并退出 screen 会话，此操作不可撤销。
          </DialogDescription>
          {shutdownTarget ? (
            <div className="mt-3 space-y-2 text-sm">
              <Kv label="服务" value={shutdownTarget.service} />
              <Kv label="PID" value={String(shutdownTarget.pid || "—")} />
              <Kv label="端口" value={String(shutdownTarget.port || "—")} />
              <Kv label="screen" value={shutdownTarget.screen || "—"} />
              <Kv label="部署版本" value={shutdownTarget.deployVer || "—"} />
            </div>
          ) : null}
          <DialogFooter>
            <Button disabled={isShuttingDown} onClick={() => setShutdownTarget(null)}>取消</Button>
            <Button
              variant="danger"
              disabled={isShuttingDown}
              onClick={confirmShutdown}
            >
              确认下架
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  );
}

function Kv({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[88px_1fr] gap-2">
      <span className="text-muted">{label}</span>
      <b className="break-all font-mono text-xs font-semibold">{value}</b>
    </div>
  );
}

export function AppChartsDialog({ host, selectedService, isBun, onClose, onCloseAutoFocus, endAt }: {
  onCloseAutoFocus?: (event: Event) => void;
  endAt?: number;
  host: string;
  selectedService: string;
  isBun: boolean;
  onClose: () => void;
}) {
  usePrefetchQuery(chartEngineQuery);
  const query = useQuery({
    queryKey: ["app-charts", host, selectedService, endAt],
    queryFn: async () => {
      const to = endAt ?? Math.floor(Date.now() / 1000);
      const from = to - 3600;
      const [jar, machine, events] = await Promise.all([
        api.agentWatchRange(host, selectedService, from, to),
        api.agentRange(host, from, to, "raw"),
        api.agentWatchEvents(host, selectedService, from, to),
      ]);
      return { jar, machine, events };
    },
    retry: false,
    gcTime: 0,
  });
  const jarPts = query.data?.jar.points ?? [];
  const hostPts = query.data?.machine.points ?? [];
  const events = query.data?.events ?? [];
  // 中英文混排时最长的字符串不一定最宽。仅在数据变化时测量，不在滚动时读布局。
  const representatives = useMemo(() => {
    if (events.length <= VIRTUAL_LIST_THRESHOLD) return;
    const style = getComputedStyle(document.body);
    const font = `${style.fontSize} ${style.fontFamily}`;
    const widths = new Map<string, number>();
    function measure(text: string) {
      const cached = widths.get(text);
      if (cached !== undefined) return cached;
      const width = textWidth(text || "—", font);
      widths.set(text, width);
      return width;
    }
    return sizingRows(events, (event, index) => [index, measure(event.layer), measure(event.kind), measure(event.msg)]);
  }, [events]);
  const marks = useMemo(() => {
    const xs = new Set(jarPts.map((p) => timeLabel(p.ts)));
    const out: AppChartMark[] = [];
    for (const e of events) {
      if (!e.ts) continue;
      const x = timeLabel(e.ts);
      if (!xs.has(x)) continue;
      out.push({ name: `${e.layer}/${e.kind}`, x, down: e.kind === "down" });
    }
    return out.slice(0, 20);
  }, [jarPts, events]);

  const jarX = useMemo(() => jarPts.map((p) => timeLabel(p.ts)), [jarPts]);
  const hostX = useMemo(() => hostPts.map((p) => timeLabel(p.ts)), [hostPts]);

  const chartTheme = useThemeKey();
  const heapOption = useMemo(() => {
    return lineOption({
      xData: jarX,
      series: [
        { name: "堆已用", data: jarPts.map((p) => p.heapUsed || 0) },
        { name: "RSS", tone: "comparison", data: jarPts.map((p) => p.rss || 0) },
      ],
      unit: "bytes",
      markLines: marks,
    });
  }, [jarX, jarPts, marks, chartTheme]);

  const rssOption = useMemo(() => {
    return lineOption({
      xData: jarX,
      series: [{ name: "RSS", tone: "comparison", data: jarPts.map((p) => p.rss || 0) }],
      unit: "bytes",
      markLines: marks,
    });
  }, [jarX, jarPts, marks, chartTheme]);

  const gcOption = useMemo(() => {
    return lineOption({
      xData: jarX,
      series: [
        { name: "GC pause", tone: "gc", data: jarPts.map((p) => p.gcPauseMs || 0) },
        { name: "进程 CPU%", data: jarPts.map((p) => p.cpuPercent || 0) },
      ],
      formatStr: "ms / %",
      unit: "raw",
    });
  }, [jarX, jarPts, chartTheme]);

  const cpuOption = useMemo(() => {
    return lineOption({
      xData: jarX,
      series: [{ name: "进程 CPU%", data: jarPts.map((p) => p.cpuPercent || 0) }],
      formatStr: "%",
      unit: "raw",
    });
  }, [jarX, jarPts, chartTheme]);

  const hostOption = useMemo(() => {
    return lineOption({
      xData: hostX,
      series: [
        { name: "主机 CPU%", data: hostPts.map((p) => p.cpuPercent || 0) },
        {
          name: "主机内存",
          tone: "comparison",
          data: hostPts.map((p) => p.memUsed || 0),
          yAxisIndex: 1,
        },
      ],
      formatStr: "%",
      unit: "raw",
      dualBytesOnRight: true,
    });
  }, [hostX, hostPts, chartTheme]);

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} aria-describedby={undefined} className="flex h-[80vh] max-h-[80vh] w-[80vw] max-w-[80vw] flex-col overflow-hidden px-6 py-5">
        <div className="flex shrink-0 items-center justify-between">
          <DialogTitle>{selectedService} 对照（{endAt ? "迁移前 1 小时" : "近 1 小时"}）</DialogTitle>
          <Button size="sm" variant="ghost" onClick={onClose}>关闭</Button>
        </div>
        {query.error && <Notice text={formatErr(query.error)} />}
        {query.isLoading && <p role="status" className="py-6 text-sm text-muted">正在读取监控曲线…</p>}
        {query.data && (
          <div className="mt-3 flex min-h-0 flex-1 flex-col gap-3">
            {!jarPts.length && <p className="text-sm text-muted">近 1 小时暂无应用采样</p>}
            <div className="flex min-h-0 flex-[1.25] flex-col">
              {isBun ? (
                <ChartHost option={rssOption} className="h-full flex-1" />
              ) : (
                <ChartHost option={heapOption} className="h-full flex-1" />
              )}
            </div>
            <div className="flex min-h-0 flex-1 flex-col">
              {isBun ? (
                <ChartHost option={cpuOption} className="h-full flex-1" />
              ) : (
                <ChartHost option={gcOption} className="h-full flex-1" />
              )}
            </div>
            <div className="flex min-h-0 flex-1 flex-col">
              <ChartHost option={hostOption} className="h-full flex-1" />
            </div>
            {events.length ? (
              <div data-table-viewport="" className="surface-float max-h-[22%] shrink-0 overflow-auto">
                <Table>
                  <TableHeader className="sticky top-0 z-[1] bg-surface text-xs font-semibold text-muted">
                    <TableRow className="h-table-head border-b border-line">
                      <TableHead className="px-3 font-semibold">序</TableHead>
                      <TableHead className="px-3 font-semibold">层</TableHead>
                      <TableHead className="px-3 font-semibold">类型</TableHead>
                      <TableHead className="px-3 font-semibold">说明</TableHead>
                    </TableRow>
                  </TableHeader>
                  <VirtualTableBody rows={events} colSpan={4} keepMounted={representatives}>
                    {(e, i, measure) => (
                      <TableRow {...measure} key={`${e.ts}-${i}`} className="h-table-row border-b border-line">
                        <TableCell className="px-3 text-center">{i + 1}</TableCell>
                        <TableCell className="px-3">{e.layer || "—"}</TableCell>
                        <TableCell className="px-3">{e.kind || "—"}</TableCell>
                        <TableCell className="px-3">{e.msg || "—"}</TableCell>
                      </TableRow>
                    )}
                  </VirtualTableBody>
                </Table>
              </div>
            ) : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
