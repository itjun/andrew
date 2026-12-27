import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { isSameProcess, processDetailQuery, processIdentityHint, refreshProcesses, runtimeProcessesQuery, type ProcessRow } from "@/react/lib/process-queries";
import { processKeys, submitOnce, useIsSubmitting } from "@/react/lib/submit-once";
import { sortFn_basic, useTable } from "@tanstack/react-table";
import { SimpleRows } from "@/react/components/data-table";
import { sortedTableFeatures } from "@/utils/tableFeatures";
import { overviewLayout } from "@/react/components/overview/overview-layout";
import { Label } from "@/react/components/ui/label";
import { Input } from "@/react/components/ui/input";
import { collectionState } from "@/utils/collectionState";
import { OverviewSystemInfo } from "@/react/components/overview/overview-identity";
import { HostWorkbenchHeader } from "@/react/components/workbench/host-header";
import { agentIssue, HostAgentAlert } from "@/react/components/workbench/host-agent-alert";
import { HostOverviewNetwork } from "@/react/components/overview/host-overview-network";
import { HostWorkbenchSummary, hostOverviewMetrics } from "@/react/components/workbench/host-summary";
import { OverviewStatus, overviewStatusSentence } from "@/react/components/overview/device-overview";
import { HostOverviewProcesses } from "@/react/components/overview/host-overview-processes";
import { useSession } from "@/react/state/session";
import { readSettings } from "@/react/state/settings";
import { copyWithFeedback } from "@/react/lib/use-copy-feedback";
import { HostConnectionFailure } from "@/react/components/host-connection-failure";
import { hostConnectionError, isTimeout } from "@/react/lib/host-connection-error";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { ConfirmDialog } from "@/react/components/ui/confirm-dialog";
import { AgentCheckDialog } from "@/react/components/agent-check-dialog";
import { useAgentInstall } from "@/react/state/agent-install";
import type * as echarts from "echarts";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api } from "@/api";
import type { agentapi, monitor, sshconfig } from "@/api";
import type { CertPairCheck } from "@/api";
import {
  binaryAxis,
  ChartHost,
  lineOption,
  MonitorPanel,
  readoutTone,
  RX_TIP,
  TX_TIP,
  type MonitorReadout,
} from "@/react/components/monitor/charts";
import { Button } from "@/react/components/ui/button";
import { DateRangePicker } from "@/react/components/ui/date-range-picker";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/react/components/ui/dialog";
import { Notice, Page } from "@/react/components/page";
import { RadioGroup } from "@/react/components/ui/radio-group";
import { Select } from "@/react/components/ui/select";
import { Switch } from "@/react/components/ui/switch";
import { Badge } from "@/react/components/ui/badge";
import { ActionMenu, MenuItem, type MenuPosition } from "@/react/components/ui/action-menu";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { useThemeKey } from "@/react/lib/use-theme-mode";
import { usageBands } from "@/react/lib/usage-tone";
import { percentBands, resolveAlertBands } from "@/utils/alert-bands";
import { AppsPage } from "@/react/pages/host-apps";
import { DiskPage } from "@/react/pages/host-disk";
import { SunburstPage } from "@/react/pages/host-sunburst";
import { NetworkPage } from "@/react/pages/host-network";
import { PackagesPage } from "@/react/pages/host-packages";
import type { Tool } from "@/react/state/session";
import {
  bytesToKBps,
  formatBytes,
  formatDurationLong,
  formatErr,
  formatMemCapacity,
  formatRateKBps,
} from "@/utils/format";
import { TextPage, TextViewTabs } from "@/react/components/text-reader";
import { HostLogContent, HostLogControls, useHostLog } from "@/react/components/host-log-viewer";
import { parseCronLine } from "@/utils/cron";

export function HostToolPage({ host, tool }: { host: string; tool: Tool }) {
  if (tool === "overview") return <OverviewPage host={host} />;
  if (tool === "monitor") return <MonitorPage host={host} />;
  if (tool === "disk") return <DiskPage host={host} />;
  if (tool === "sunburst") return <SunburstPage host={host} />;
  if (tool === "apps") return <AppsPage host={host} />;
  if (tool === "certs") return <CertsPage host={host} />;
  if (tool === "processes") return <ProcessesPage key={host} host={host} />;
  if (tool === "network") return <NetworkPage host={host} />;
  if (tool === "services") return <ServicesPage host={host} />;
  if (tool === "cron") return <CronPage host={host} />;
  if (tool === "logs") return <LogsPage host={host} />;
  if (tool === "packages") return <PackagesPage host={host} />;
  return null;
}

type CtxItem = { label: string; tip?: string; danger?: boolean; disabled?: boolean; onClick: () => void };
type CtxMenu = MenuPosition & { items: CtxItem[] };

function ContextMenu({ menu, onClose }: { menu: CtxMenu | null; onClose: () => void }) {
  if (!menu) return null;
  return (
    <ActionMenu x={menu.x} y={menu.y} anchor={menu.anchor} onClose={onClose} dismissOn={["scroll"]} className="min-w-[160px]">
      {menu.items.map((item, index) => (
        <MenuItem autoFocus={!!menu.anchor && index === 0} key={item.label} {...item} className="block h-auto py-2" />
      ))}
    </ActionMenu>
  );
}

function DetailPanel({
  title,
  onClose,
  children,
  actions,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent aria-describedby={undefined} className="w-[min(640px,calc(100vw-32px))]">
        <DialogTitle>{title}</DialogTitle>
        <div className="mt-4 space-y-2 text-sm">{children}</div>
        <DialogFooter>
          {actions}
          <Button onClick={onClose}>关闭</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DetailRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex gap-4">
      <span className="w-24 shrink-0 text-muted">{label}</span>
      <span className="min-w-0 break-all font-mono text-sm">{value ?? "—"}</span>
    </div>
  );
}

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function formatUnix(ts: number): string {
  if (!ts) return "—";
  const d = new Date(ts * 1000);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function liveTimeLabel(ms: number): string {
  const d = new Date(ms);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function historyTimeLabel(ts: number): string {
  const d = new Date(ts * 1000);
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/* ---------- 概览 ---------- */

function OverviewPage({ host }: { host: string }) {
  const session = useSession();
  const overview = useQuery({
    queryKey: ["overview", host],
    queryFn: () => api.collectOverview(host),
    refetchInterval: 5000,
  });
  const disks = useQuery({
    queryKey: ["disks", host],
    queryFn: () => api.collectDisks(host),
    refetchInterval: 15000,
  });
  const network = useQuery({
    queryKey: ["net", host],
    queryFn: () => api.collectNetwork(host),
    refetchInterval: 20000,
  });
  const agentStatus = useQuery({
    queryKey: ["agent-status", host],
    queryFn: () => api.agentStatus(host, true),
    refetchInterval: 15000,
  });
  const latestVer = useQuery({
    queryKey: ["agent-latest"],
    queryFn: () => api.agentLatestVersion(),
  });
  const hosts = useQuery({
    queryKey: ["hosts-list"],
    queryFn: () => api.listHosts(),
  });
  const [checkHost, setCheckHost] = useState("");
  const [menu, setMenu] = useState<CtxMenu | null>(null);
  const flash = useFlashMessage();
  useEffect(() => setMenu(null), [host]);

  function openHostMenu(event: React.MouseEvent) {
    event.preventDefault();
    setMenu({
      x: event.clientX,
      y: event.clientY,
      items: [
        { label: "打开终端", onClick: () => {
          const settings = readSettings();
          void api.openHostsInTerminal([host], settings.terminalOpenMode, settings.terminalApp)
            .catch(error => flash.showError(formatErr(error)));
        } },
        { label: "复制信息", onClick: () => {
          void copyWithFeedback(() => api.formatHostInfo(host), flash, "已复制主机信息");
        } },
      ],
    });
  }

  const installTask = useAgentInstall();
  const isInstalling = installTask.phase === "running";

  const hostConfig: sshconfig.HostConfig | null =
    (hosts.data || []).find((item) => item.name === host) || null;
  const data = overview.data;
  const agent = agentStatus.data;
  const collection = collectionState(overview, !!agent && !agent.ok);
  const isAgentMissing = !!agent && !agent.ok && !!agent.notInstalled;
  const issue = agentIssue(agent, latestVer.data, agentStatus.error || latestVer.error);
  const ssh = `${hostConfig?.user || "—"}@${hostConfig?.hostName || data?.ipAddress || "—"}:${hostConfig?.port || "22"}`;

  const privateIP = network.data?.privateIPs?.join(", ") || data?.ipAddress;
  const publicIP = network.data?.egressPublicIP || network.data?.publicIPs?.join(", ");
  const diskCollection = collectionState(disks);
  const networkCollection = collectionState(network);
  const processes = useQuery({
    queryKey: ["procs", host],
    queryFn: () => api.collectProcesses(host, 200),
    enabled: !collection.unavailable,
    refetchInterval: 5000,
  });
  const isRefreshPending = useRef(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  async function refreshAll() {
    if (isRefreshPending.current) return;
    isRefreshPending.current = true;
    setIsRefreshing(true);
    try {
      const jobs: Promise<unknown>[] = [overview.refetch({ throwOnError: true }), disks.refetch({ throwOnError: true }), network.refetch({ throwOnError: true }), agentStatus.refetch({ throwOnError: true })];
      if (latestVer.isError) jobs.push(latestVer.refetch({ throwOnError: true }));
      if (!collection.unavailable) jobs.push(processes.refetch({ throwOnError: true }));
      const results = await Promise.allSettled(jobs);
      const failed = results.find((result) => result.status === "rejected");
      if (failed?.status === "rejected") throw failed.reason;
      return true;
    } finally {
      isRefreshPending.current = false;
      setIsRefreshing(false);
    }
  }

  const connectionError = overview.error || overview.failureReason || agentStatus.error || agent?.error;
  const failureError = connectionError || (isAgentMissing ? "agent 未安装" : "主机连接异常，暂时无法获取数据");
  const status = overviewStatusSentence(hostOverviewMetrics(data, disks.data, diskCollection.unavailable, host), {
    isLoading: !data && !collection.unavailable,
    isUnavailable: collection.unavailable,
    failureTitle: hostConnectionError(failureError).title,
    bands: percentBands(resolveAlertBands(host)),
  });
  const processPhase = processes.isPending ? "loading" : processes.isError ? "error" : "ready";

  return (
    <Page heading={false} onRefresh={refreshAll} refreshing={isRefreshing}>
      <div className={`${overviewLayout.root} remote-summary`}>
        <HostWorkbenchHeader host={host} onContextMenu={openHostMenu} data={data} isUnavailable={collection.unavailable}
          status={<OverviewStatus text={status.text} tone={status.tone} />} />
        {collection.unavailable ? <HostConnectionFailure
          error={failureError}
          target={ssh}
          isRetrying={isRefreshing}
          onRetry={() => { void refreshAll().catch(() => { /* 错误保留在查询状态中供诊断区展示。 */ }); }}
          onCheck={issue ? undefined : () => setCheckHost(host)} /> : null}
        <HostWorkbenchSummary data={data} disks={disks.data} isUnavailable={collection.unavailable} isDiskUnavailable={diskCollection.unavailable} hostName={host} />
        <div className="min-w-0">
          <OverviewSystemInfo data={data} ssh={ssh} sampledAt={overview.dataUpdatedAt} isUnavailable={collection.unavailable} />
          <HostAgentAlert key={host} issue={issue} version={agent?.version} latest={latestVer.data}
            isInstalling={isInstalling} onCheck={() => setCheckHost(host)} />
        </div>
        <HostOverviewNetwork network={network.data} privateIP={privateIP} publicIP={publicIP} isUnavailable={networkCollection.unavailable} isLoading={network.isLoading} />
        {collection.unavailable ? null : (
          <HostOverviewProcesses
            phase={processPhase}
            rows={processes.data || []}
            onOpenAll={() => session.setTool("processes")}
          />
        )}
      </div>

      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
      <AgentCheckDialog host={checkHost} onClose={() => setCheckHost("")} />
    </Page>
  );
}

/* ---------- 监控 ---------- */

type RangeMode = "live" | "30m" | "1h" | "6h" | "12h" | "24h" | "7d" | "custom";
type GrainMode = "auto" | "5s" | "10s" | "15s" | "1m" | "5m" | "10m";


const RANGE_SPAN: Record<string, number> = {
  "30m": 30 * 60,
  "1h": 3600,
  "6h": 6 * 3600,
  "12h": 12 * 3600,
  "24h": 24 * 3600,
  "7d": 7 * 86400,
};

/** 与 spanel-agent -interval 默认值一致 */
const AGENT_DEFAULT_INTERVAL_SEC = 5;
/** 历史区间打开自动刷新后，重拉一轮折线的间隔 */
const HISTORY_POLL_MS = 5000;
const GRAIN_SEC: Record<Exclude<GrainMode, "auto">, number> = {
  "5s": 5,
  "10s": 10,
  "15s": 15,
  "1m": 60,
  "5m": 300,
  "10m": 600,
};
const MAX_CHART_POINTS = 2500;

type SeriesPt = { time: string; value: number };
type DualPt = { time: string; a: number; b: number };

function formatGrainSec(sec: number): string {
  if (sec < 60) return `${sec} 秒`;
  if (sec < 3600) return `${Math.round(sec / 60)} 分`;
  return `${Math.round(sec / 3600)} 时`;
}

function resolveGrainQuery(grain: GrainMode): {
  src: "auto" | "raw" | "agg";
  everySec: number | null;
} {
  if (grain === "auto") return { src: "auto", everySec: null };
  const everySec = GRAIN_SEC[grain];
  if (everySec < 300) return { src: "raw", everySec };
  return { src: "agg", everySec };
}

/** 按目标间隔把点归桶：每桶保留最后一点 */
function downsampleBySec(
  pts: agentapi.RangePoint[],
  everySec: number,
): agentapi.RangePoint[] {
  if (!pts.length || everySec <= 1) return pts;
  const out: agentapi.RangePoint[] = [];
  let bucket = Number.NaN;
  let last: agentapi.RangePoint | null = null;
  for (const p of pts) {
    const b = Math.floor(p.ts / everySec) * everySec;
    if (b !== bucket) {
      if (last) out.push(last);
      bucket = b;
    }
    last = { ...p, ts: b };
  }
  if (last) out.push(last);
  return out;
}

const EMPTY_RANGE = { points: [] as agentapi.RangePoint[], hint: "" };

async function loadMonitorRange(host: string, range: RangeMode, grain: GrainMode, start: number, end: number) {
  // 相对时间按每次请求的发起时刻计算。实时曲线仍先回填最近 15 分钟的原始返回值。
  const to = range === "custom" ? end : Math.floor(Date.now() / 1000);
  if (range === "live") {
    const result = await api.agentRange(host, to - 15 * 60, to, "auto");
    const sec = grain === "auto" ? AGENT_DEFAULT_INTERVAL_SEC : GRAIN_SEC[grain];
    return {
      points: result.points || [],
      hint: `实际：${formatGrainSec(sec)}${grain === "auto" ? "（agent 默认）" : ""}`,
    };
  }
  const from = range === "custom" ? start : to - RANGE_SPAN[range];
  const { src, everySec } = resolveGrainQuery(grain);
  const result = await api.agentRange(host, from, to, src);
  const source = result.points || [];
  let points = everySec == null ? source : downsampleBySec(source, everySec);
  let effective = everySec;
  if (points.length > MAX_CHART_POINTS) {
    effective = Math.max(everySec || 1, Math.ceil((to - from) / MAX_CHART_POINTS));
    points = downsampleBySec(source, effective);
  }
  const label = result.src === "raw" ? "细采样" : result.src === "agg" ? "5 分钟聚合" : result.src;
  let hint = `实际：${label}`;
  if (everySec != null && effective != null) {
    hint = effective > everySec
      ? `已抽稀至 ${formatGrainSec(effective)}（${label}）`
      : `实际：${formatGrainSec(effective)}，${label}`;
  }
  return { points, hint };
}

function MonitorPage({ host }: { host: string }) {
  const [range, setRange] = useState<RangeMode>("live");
  const [grain, setGrain] = useState<GrainMode>("auto");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [isAutoRefresh, setIsAutoRefresh] = useState(false);
  const isLive = range === "live";
  const start = range === "custom" ? Math.floor(Date.parse(customFrom) / 1000) : 0;
  const end = range === "custom" ? Math.floor(Date.parse(customTo) / 1000) : 0;
  const isValidRange = range !== "custom" || start < end;
  const queryClient = useQueryClient();
  const rangeKey = ["monitor-range", host, range, grain, start, end];
  const rangeQuery = useQuery({
    queryKey: rangeKey,
    queryFn: () => loadMonitorRange(host, range, grain, start, end),
    enabled: isValidRange,
    refetchInterval: !isLive && isAutoRefresh ? HISTORY_POLL_MS : false,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    networkMode: "always",
    retry: false,
    gcTime: 0,
  });
  const { points: history, hint: grainHint } = rangeQuery.data ?? EMPTY_RANGE;

  const [cpuSeries, setCpuSeries] = useState<SeriesPt[]>([]);
  const [memSeries, setMemSeries] = useState<SeriesPt[]>([]);
  const [loadSeries, setLoadSeries] = useState<SeriesPt[]>([]);
  const [traffic, setTraffic] = useState<DualPt[]>([]);
  const [ioTraffic, setIoTraffic] = useState<DualPt[]>([]);
  const lastNet = useRef<{ rx: number; tx: number; ts: number } | null>(null);
  const lastDisk = useRef<{ read: number; write: number; ts: number } | null>(null);
  const lastLiveAt = useRef(0);
  const liveInterval = (grain === "auto" ? AGENT_DEFAULT_INTERVAL_SEC : GRAIN_SEC[grain]) * 1000;

  const connectGroup = `monitor-${host}`;

  const overview = useQuery({
    queryKey: ["monitor-ov", host],
    queryFn: () => api.collectOverview(host),
    refetchInterval: range === "live" ? 2000 : false,
  });

  const pushLive = useCallback((data: monitor.Overview) => {
    const now = Date.now();
    const append = !(lastLiveAt.current > 0 && now - lastLiveAt.current < liveInterval);
    // 流量/IO 标签始终更新基准；曲线点按粒度节流
    const netPrev = lastNet.current;
    const diskPrev = lastDisk.current;
    if (append) {
      lastLiveAt.current = now;
      const time = liveTimeLabel(now);
      setCpuSeries((prev) => [...prev, { time, value: data.cpuPercent || 0 }].slice(-100));
      setMemSeries((prev) => [...prev, { time, value: data.memUsed || 0 }].slice(-100));
      setLoadSeries((prev) => [...prev, { time, value: data.load1 || 0 }].slice(-100));

      if (netPrev) {
        const dt = now - netPrev.ts;
        setTraffic((prev) =>
          [
            ...prev,
            {
              time,
              a: bytesToKBps(data.netTxBytes - netPrev.tx, dt),
              b: bytesToKBps(data.netRxBytes - netPrev.rx, dt),
            },
          ].slice(-100),
        );
      }
      if (diskPrev) {
        const dt = now - diskPrev.ts;
        setIoTraffic((prev) =>
          [
            ...prev,
            {
              time,
              a: bytesToKBps(data.diskReadBytes - diskPrev.read, dt),
              b: bytesToKBps(data.diskWriteBytes - diskPrev.write, dt),
            },
          ].slice(-100),
        );
      }
    }
    lastNet.current = { rx: data.netRxBytes, tx: data.netTxBytes, ts: now };
    lastDisk.current = {
      read: data.diskReadBytes,
      write: data.diskWriteBytes,
      ts: now,
    };
  }, [liveInterval]);

  useEffect(() => {
    if (!isLive) return;
    lastLiveAt.current = 0;
    lastNet.current = null;
    lastDisk.current = null;
  }, [host, isLive, grain]);

  useEffect(() => {
    if (isLive && overview.data) pushLive(overview.data);
  }, [overview.data, isLive, pushLive]);

  useEffect(() => {
    if (!isLive || !rangeQuery.data) return;
    const pts = rangeQuery.data.points;
    setCpuSeries(pts.map(p => ({ time: historyTimeLabel(p.ts), value: p.cpuPercent })));
    setMemSeries(pts.map(p => ({ time: historyTimeLabel(p.ts), value: p.memUsed })));
    setLoadSeries(pts.map(p => ({ time: historyTimeLabel(p.ts), value: p.load1 })));
    setTraffic(pts.map(p => ({ time: historyTimeLabel(p.ts), a: p.netTxKBps, b: p.netRxKBps })));
    setIoTraffic(pts.map(p => ({ time: historyTimeLabel(p.ts), a: p.diskReadKBps, b: p.diskWriteKBps })));
  }, [isLive, rangeQuery.data, rangeQuery.dataUpdatedAt]);

  async function refreshMonitor() {
    if (!isValidRange) throw new Error(customFrom && customTo ? "请选择有效的时间范围" : "请选择时间范围");
    const options = { throwOnError: true, cancelRefetch: false };
    if (isLive) {
      setCpuSeries([]);
      setMemSeries([]);
      setLoadSeries([]);
      setTraffic([]);
      setIoTraffic([]);
      lastNet.current = null;
      lastDisk.current = null;
      lastLiveAt.current = 0;
      await Promise.all([rangeQuery.refetch(options), overview.refetch(options)]);
    } else {
      try {
        await rangeQuery.refetch(options);
      } catch (error) {
        // 自动刷新失败时继续显示上次的曲线，用户主动刷新失败才清空当前区间。
        queryClient.setQueryData<typeof EMPTY_RANGE>(rangeKey, previous => previous && EMPTY_RANGE);
        throw error;
      }
    }
    return true;
  }

  const historyEmpty = !isLive && !rangeQuery.isLoading && !history.length;
  const data = overview.data;

  const loadPct = data?.cpuCount ? (data.load1 / data.cpuCount) * 100 : 0;
  const loadWord =
    loadPct < 30 ? "运行流畅" : loadPct < 70 ? "运行正常" : loadPct < 80 ? "运行缓慢" : "运行堵塞";

  const themeMode = useThemeKey();
  const memAxis = useMemo(() => {
    if (isLive) return binaryAxis(memSeries.map((p) => p.value), 0);
    return binaryAxis(history.map((p) => p.memUsed), 0);
  }, [isLive, memSeries, history]);
  const netAxis = useMemo(() => {
    if (isLive) return binaryAxis(traffic.flatMap((p) => [p.a, p.b]), -1);
    return binaryAxis(history.flatMap((p) => [p.netRxKBps, p.netTxKBps]), -1);
  }, [isLive, traffic, history]);
  const ioAxis = useMemo(() => {
    if (isLive) return binaryAxis(ioTraffic.flatMap((p) => [p.a, p.b]), -1);
    return binaryAxis(history.flatMap((p) => [p.diskReadKBps, p.diskWriteKBps]), -1);
  }, [isLive, ioTraffic, history]);

  const pctBands = useMemo(() => percentBands(resolveAlertBands(host)), [
    host,
    // settings 变更时 readSettings 已在 resolve 内读最新值；依赖 host 即可，再加 theme 重算
    themeMode,
  ]);
  const cpuChartBands = useMemo(() => usageBands(100, pctBands), [pctBands]);
  const loadBands = useMemo(
    () => usageBands(data?.cpuCount, pctBands),
    [data?.cpuCount, pctBands],
  );
  const memBands = useMemo(
    () => usageBands(data?.memTotal, pctBands),
    [data?.memTotal, pctBands],
  );

  const cpuOpt = useMemo(
    () =>
      lineOption(
        isLive ? cpuSeries.map((p) => p.time) : history.map((p) => historyTimeLabel(p.ts)),
        [
          {
            name: "CPU 使用率",
            data: isLive ? cpuSeries.map((p) => p.value) : history.map((p) => p.cpuPercent),
            bands: cpuChartBands,
          },
        ],
        { yMax: 100, yFormatter: (v) => `${v.toFixed(2)}%` },
      ),
    [isLive, cpuSeries, history, themeMode, cpuChartBands],
  );
  const loadOpt = useMemo(
    () =>
      lineOption(
        isLive ? loadSeries.map((p) => p.time) : history.map((p) => historyTimeLabel(p.ts)),
        [
          {
            name: "1 分钟负载",
            data: isLive ? loadSeries.map((p) => p.value) : history.map((p) => p.load1),
            bands: loadBands,
          },
        ],
        { yFormatter: (v) => v.toFixed(2) },
      ),
    [isLive, loadSeries, history, loadBands, themeMode],
  );
  const memOpt = useMemo(
    () =>
      lineOption(
        isLive ? memSeries.map((p) => p.time) : history.map((p) => historyTimeLabel(p.ts)),
        [
          {
            name: "已用内存",
            data: isLive ? memSeries.map((p) => p.value) : history.map((p) => p.memUsed),
            bands: memBands,
          },
        ],
        {
          yFormatter: (v) => formatBytes(v, 2),
          yMax: memAxis?.max,
          yInterval: memAxis?.interval,
        },
      ),
    [isLive, memSeries, history, memBands, themeMode, memAxis],
  );
  const netOpt = useMemo(
    () =>
      lineOption(
        isLive ? traffic.map((p) => p.time) : history.map((p) => historyTimeLabel(p.ts)),
        [
          {
            name: "流入",
            direction: "read",
            data: isLive ? traffic.map((p) => p.b) : history.map((p) => p.netRxKBps),
          },
          {
            name: "流出",
            direction: "write",
            data: isLive ? traffic.map((p) => p.a) : history.map((p) => p.netTxKBps),
          },
        ],
        {
          yFormatter: (v) => formatRateKBps(v),
          axisFormatter: (v) => formatRateKBps(v).replace(".00 ", " "),
          yMax: netAxis?.max,
          yInterval: netAxis?.interval,
        },
      ),
    [isLive, traffic, history, themeMode, netAxis],
  );
  const ioOpt = useMemo(
    () =>
      lineOption(
        isLive ? ioTraffic.map((p) => p.time) : history.map((p) => historyTimeLabel(p.ts)),
        [
          {
            name: "读",
            direction: "read",
            data: isLive ? ioTraffic.map((p) => p.a) : history.map((p) => p.diskReadKBps),
          },
          {
            name: "写",
            direction: "write",
            data: isLive ? ioTraffic.map((p) => p.b) : history.map((p) => p.diskWriteKBps),
          },
        ],
        {
          yFormatter: (v) => formatRateKBps(v),
          axisFormatter: (v) => formatRateKBps(v).replace(".00 ", " "),
          yMax: ioAxis?.max,
          yInterval: ioAxis?.interval,
        },
      ),
    [isLive, ioTraffic, history, themeMode, ioAxis],
  );

  const chartBody = (opt: echarts.EChartsOption) =>
    historyEmpty ? (
      <div className="flex h-full items-center justify-center text-sm text-muted">该区间暂无数据</div>
    ) : (
      <ChartHost option={opt} connectGroup={connectGroup} />
    );

  // 实时看最新一点，历史区间看峰值
  function pick(values: number[]): number | undefined {
    if (!values.length) return undefined;
    if (isLive) return values[values.length - 1]!;
    return Math.max(...values);
  }
  function readout(values: number[], format: (v: number) => string): string {
    const v = pick(values);
    if (v === undefined) return "—";
    return format(v);
  }
  let peakWord = "";
  if (!isLive) peakWord = "峰值";

  const cpuValues = isLive ? cpuSeries.map((p) => p.value) : history.map((p) => p.cpuPercent);
  const loadValues = isLive ? loadSeries.map((p) => p.value) : history.map((p) => p.load1);
  const memValues = isLive ? memSeries.map((p) => p.value) : history.map((p) => p.memUsed);
  const rxValues = isLive ? traffic.map((p) => p.b) : history.map((p) => p.netRxKBps);
  const txValues = isLive ? traffic.map((p) => p.a) : history.map((p) => p.netTxKBps);
  const readValues = isLive ? ioTraffic.map((p) => p.a) : history.map((p) => p.diskReadKBps);
  const writeValues = isLive ? ioTraffic.map((p) => p.b) : history.map((p) => p.diskWriteKBps);

  const cpuTone = readoutTone(pick(cpuValues), cpuChartBands);
  const memTone = readoutTone(pick(memValues), memBands);

  let loadReadouts: MonitorReadout[] = [
    {
      label: `1 分钟${peakWord}`,
      value: readout(loadValues, (v) => v.toFixed(2)),
      tone: readoutTone(pick(loadValues), loadBands),
    },
  ];
  if (isLive && data) {
    loadReadouts = [
      { label: "1 分钟", value: data.load1.toFixed(2), tone: readoutTone(data.load1, loadBands) },
      { label: "5 分钟", value: data.load5.toFixed(2), tone: readoutTone(data.load5, loadBands) },
      { label: "15 分钟", value: data.load15.toFixed(2), tone: readoutTone(data.load15, loadBands) },
    ];
  }

  return (
    <Page
      title="监控"
      actions={
        <>
          <RadioGroup<RangeMode>
            aria-label="时间范围"
            value={range}
            onChange={(key) => {
              if (key === "custom" && !customFrom) {
                const to = new Date();
                const from = new Date(to.getTime() - 24 * 3600 * 1000);
                const fmt = (d: Date) => {
                  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
                  return local.toISOString().slice(0, 16);
                };
                setCustomFrom(fmt(from));
                setCustomTo(fmt(to));
              }
              setRange(key);
            }}
            options={[
              { value: "live", label: "实时" },
              { value: "30m", label: "30 分" },
              { value: "1h", label: "1 时" },
              { value: "6h", label: "6 时" },
              { value: "12h", label: "12 时" },
              { value: "24h", label: "24 时" },
              { value: "7d", label: "7 天" },
              { value: "custom", label: "自定义" },
            ]}
          />
          {range === "custom" ? (
            <DateRangePicker
              value={[customFrom, customTo]}
              onChange={([from, to]) => {
                setCustomFrom(from);
                setCustomTo(to);
              }}
            />
          ) : null}
          <Label className="ml-2 inline-flex items-center gap-2 text-sm text-muted">
            粒度
            <Select<GrainMode>
              aria-label="粒度"
              value={grain}
              onChange={setGrain}
              options={[
                { value: "auto", label: "自动" },
                { value: "5s", label: "5秒" },
                { value: "10s", label: "10秒" },
                { value: "15s", label: "15秒" },
                { value: "1m", label: "1分" },
                { value: "5m", label: "5分" },
                { value: "10m", label: "10分" },
              ]}
            />
          </Label>
          {range !== "live" ? (
            <Switch checked={isAutoRefresh} onChange={next => {
              setIsAutoRefresh(next);
              if (next && isValidRange) void rangeQuery.refetch({ cancelRefetch: false });
            }}>
              每 5 秒刷新
            </Switch>
          ) : null}
          {grainHint ? <span className="text-xs text-muted">{grainHint}</span> : null}
        </>
      }
      onRefresh={refreshMonitor}
    >
      {overview.error ? <Notice text={formatErr(overview.error)} /> : null}

      {/* 固定布局：单元之间 1px 细线分隔（容器 line 底 + 1px 间隙），无外框、无悬停边框；
          宽屏时最后一行（磁盘 IO）吃掉剩余高度，窄屏单列按内容高度堆叠 */}
      <div className="grid grid-cols-1 gap-px bg-line lg:@min-[721px]/page-content:flex-1 lg:@min-[721px]/page-content:grid-cols-2 lg:@min-[721px]/page-content:grid-rows-[auto_auto_1fr] @max-[721px]/page-content:[&>section]:col-auto">
        <MonitorPanel
          isLive={isLive}
          title="CPU"
          note={data ? `${data.cpuCount} 核` : undefined}
          readouts={[
            {
              label: isLive ? "当前" : "峰值",
              value: readout(cpuValues, (v) => `${v.toFixed(1)}%`),
              tone: cpuTone,
            },
          ]}
        >
          {chartBody(cpuOpt)}
        </MonitorPanel>
        <MonitorPanel
          isLive={isLive}
          title="负载"
          note={isLive && data ? loadWord : undefined}
          readouts={loadReadouts}
        >
          {chartBody(loadOpt)}
        </MonitorPanel>
        <MonitorPanel
          isLive={isLive}
          title="内存"
          note={data ? `总量 ${formatMemCapacity(data.memTotal)}` : undefined}
          readouts={[
            {
              label: isLive ? "已用" : "已用峰值",
              value: readout(memValues, (v) => formatBytes(v)),
              tone: memTone,
            },
          ]}
        >
          {chartBody(memOpt)}
        </MonitorPanel>
        <MonitorPanel
          isLive={isLive}
          title="流量"
          readouts={[
            {
              label: `流入${peakWord}`,
              swatch: "read",
              tip: RX_TIP,
              value: readout(rxValues, (v) => formatRateKBps(v)),
            },
            {
              label: `流出${peakWord}`,
              swatch: "write",
              tip: TX_TIP,
              value: readout(txValues, (v) => formatRateKBps(v)),
            },
          ]}
        >
          {chartBody(netOpt)}
        </MonitorPanel>
        <MonitorPanel
          isLive={isLive}
          title="磁盘 IO"
          className="lg:col-span-2"
          grow
          readouts={[
            {
              label: `读${peakWord}`,
              swatch: "read",
              value: readout(readValues, (v) => formatRateKBps(v)),
            },
            {
              label: `写${peakWord}`,
              swatch: "write",
              value: readout(writeValues, (v) => formatRateKBps(v)),
            },
          ]}
        >
          {chartBody(ioOpt)}
        </MonitorPanel>
      </div>
    </Page>
  );
}

/* ---------- 进程 + Docker ---------- */

type ProcView = "all" | "java" | "bun" | "go" | "node" | "python" | "docker";

// 查询通知可能晚于缓存变更。提交前再核对一次，暂停、失效和回读中的旧列表都不可操作。
function isCurrentList(client: QueryClient, key: string[], data: unknown) {
  const state = client.getQueryState(key);
  return state?.status === "success" && state.fetchStatus === "idle" && !state.isInvalidated && state.data === data;
}

function ProcessesPage({ host }: { host: string }) {
  const qc = useQueryClient();
  const [view, setView] = useState<ProcView>("all");
  const [filter, setFilter] = useState("");
  const [menu, setMenu] = useState<(MenuPosition & { proc: ProcessRow }) | null>(null);
  const [detailTarget, setDetailTarget] = useState<ProcessRow | null>(null);
  const [killTarget, setKillTarget] = useState<(ProcessRow & { force: boolean }) | null>(null);
  const processLock = useRef(false);
  const dockerKey = ["docker", host];
  const dockerLocks = [JSON.stringify(dockerKey)];
  const isDockerBusy = useIsSubmitting(dockerLocks);
  const killKeys = [JSON.stringify(["process-list", host]), ...processKeys(host, killTarget?.pid)];
  const isKilling = useIsSubmitting(killKeys);
  const isBusy = isDockerBusy || isKilling;
  const flash = useFlashMessage();

  const procs = useQuery({
    queryKey: ["procs", host],
    queryFn: () => api.collectProcesses(host, 200),
    enabled: view === "all",
    retry: false,
    refetchInterval: 5000,
  });
  const runtime = useQuery({
    ...runtimeProcessesQuery(host, view),
    enabled: view !== "all" && view !== "docker",
    refetchInterval: 5000,
  });
  const docker = useQuery({
    queryKey: dockerKey,
    retry: false,
    queryFn: () => api.collectDocker(host),
    enabled: view === "docker",
    refetchInterval: 5000,
  });
  const counts = useQuery({
    queryKey: ["runtime-counts", host],
    queryFn: () => api.collectRuntimeCounts(host),
    refetchInterval: 10000,
  });

  const keyword = filter.trim().toLowerCase();

  const procRows = useMemo(() => {
    if (view === "docker") return [];
    const list =
      view === "all"
        ? (procs.data || []).map((p) => ({
            pid: p.pid,
            identity: p.identity,
            user: p.user,
            cpu: p.cpu,
            mem: p.mem,
            rss: p.rss,
            elapsed: p.elapsed,
            args: p.cmd,
            entry: "",
            xms: 0,
            xmx: 0,
            ports: [] as string[] | null,
            deploy: "",
            service: "",
            container: "",
            image: "",
          }))
        : runtime.data || [];
    return list.filter((p) =>
      `${p.pid} ${p.args} ${p.user} ${p.entry || ""}`.toLowerCase().includes(keyword),
    );
  }, [view, procs.data, runtime.data, keyword]);

  const table = useTable({
    features: sortedTableFeatures, data: procRows, getRowId: (row) => String(row.pid),
    enableMultiSort: false, enableSortingRemoval: false, sortDescFirst: true,
    initialState: { sorting: [{ id: "cpu", desc: true }] },
    columns: [
      { id: "cpu", accessorFn: (row) => row.cpu || 0, sortFn: sortFn_basic },
      { id: "rss", accessorFn: (row) => row.rss || 0, sortFn: sortFn_basic },
    ],
  });
  const { rows: sortedRows, rowsById } = table.getRowModel();
  const list = view === "all" ? procs : runtime;
  const isKillDisabled = isBusy || !list.isSuccess || list.fetchStatus !== "idle";
  const menuProc = menu && rowsById[menu.proc.pid]?.original;
  const isTargetCurrent = !!killTarget && list.isSuccess && isSameProcess(killTarget, rowsById[killTarget.pid]?.original);
  const current = detailTarget && rowsById[detailTarget.pid]?.original;
  const selected = detailTarget && current && isSameProcess(detailTarget, current) ? current : undefined;
  const { data: detail } = useQuery({
    ...processDetailQuery(host, selected?.pid ?? 0),
    enabled: !!selected,
  });

  useEffect(() => {
    setDetailTarget(null);
    setMenu(null);
    setKillTarget(null);
  }, [view, host]);

  useEffect(() => {
    if (detailTarget && !selected) setDetailTarget(null);
    if (!isTargetCurrent) setKillTarget(null);
    if (menu && (!menuProc || !isSameProcess(menu.proc, menuProc))) setMenu(null);
  }, [detailTarget, selected, isTargetCurrent, menu, menuProc]);

  const doKill = submitOnce(processLock, async () => {
    if (!killTarget?.identity || !isTargetCurrent || isKillDisabled) return;
    if (!isCurrentList(qc, view === "all" ? ["procs", host] : ["runtime", host, view], list.data)) {
      setKillTarget(null);
      return;
    }
    try {
      const { data } = await list.refetch({ throwOnError: true });
      const row = data?.find(item => item.pid === killTarget.pid);
      const current = row && "cmd" in row ? { ...row, args: row.cmd, entry: "", container: "" } : row;
      if (!isSameProcess(killTarget, current)) {
        setKillTarget(null);
        flash.showError("进程已变化或已退出，请重新选择");
        return;
      }
    } catch (error) {
      setKillTarget(null);
      flash.showError(formatErr(error));
      return;
    }
    try {
      await api.killProcess(host, killTarget.pid, killTarget.force, killTarget.identity);
      flash.showToast("已发送信号");
    } catch (e) {
      const message = formatErr(e);
      flash.showError(message);
      if (!isTimeout(message)) return;
    }
    // 超时也可能已经发出信号。丢弃旧 PID，重新读取进程列表后才能再次选择。
    setKillTarget(null);
    await refreshProcesses(qc, host, killTarget.pid);
  }, killKeys);

  const isDockerDisabled = isBusy || !docker.isSuccess || docker.isPaused || !docker.isFetchedAfterMount || !!qc.getQueryState(dockerKey)?.isInvalidated;
  const dockerAct = (id: string, action: "start" | "stop" | "restart") => submitOnce(processLock, async () => {
    if (!id || isDockerDisabled) return;
    const current = qc.getQueryState<typeof docker.data>(dockerKey);
    if (current?.status !== "success" || current.isInvalidated || current.fetchStatus === "paused" ||
        !current.data?.containers?.some(container => container.id === id)) return;
    flash.clear();
    try {
      // 同名容器可能被重建，使用当前卡片的容器 ID。
      await api.dockerAction(host, action, id);
    } catch (error) {
      const message = formatErr(error);
      flash.showError(message);
      if (!isTimeout(message)) return;
    }
    // 只采信操作结束后发起的读取，跨页返回时也要刷新当前视图。
    await qc.cancelQueries({ queryKey: dockerKey });
    await qc.invalidateQueries({ queryKey: dockerKey });
  }, dockerLocks);

  function tabLabel(key: ProcView, label: string) {
    if (key === "all") return label;
    const n =
      key === "docker" ? counts.data?.docker : counts.data?.[key as keyof monitor.RuntimeCounts];
    return n != null ? `${label} (${n})` : label;
  }

  return (
    <Page
      title="进程"
      actions={
        <>
          {(["all", "java", "bun", "python", "node", "go", "docker"] as const).map((item) => (
            <Button
              key={item}
              aria-pressed={view === item}
              onClick={() => setView(item)}
            >
              {tabLabel(item, item === "all" ? "全部" : item === "bun" ? "Bun" : item)}
            </Button>
          ))}
          <Input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="搜索"
            className="h-8 rounded-control px-3 text-ink"
          />
          {view !== "docker" ? (
            table.getAllLeafColumns().map((column) => {
              const direction = column.getIsSorted();
              return (
                <Button key={column.id} aria-pressed={!!direction} onClick={column.getToggleSortingHandler()}>
                  {column.id === "cpu" ? "CPU" : "内存"}{direction && (direction === "desc" ? " ↓" : " ↑")}
                </Button>
              );
            })
          ) : null}
        </>
      }
      onRefresh={async () => {
        await (view === "docker"
          ? docker.refetch({ throwOnError: true })
          : view === "all"
            ? procs.refetch({ throwOnError: true })
            : runtime.refetch({ throwOnError: true }));
        return true;
      }}
    >
      {view === "docker" ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-card">
          {(docker.data?.containers || [])
            .filter((item) =>
              `${item.name} ${item.image} ${item.state}`.toLowerCase().includes(keyword),
            )
            .map((item) => {
              const st = (docker.data?.stats || []).find((s) => s.name === item.name);
              const running = (item.state || "").toLowerCase() === "running";
              // 同类单元平铺成网格：raised 色块区分；块内 secondary 按钮与 neutral 标签换 surface 底才看得见
              return (
                <div key={item.id} className="bg-raised p-4 text-ink">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 truncate font-semibold">{item.name}</div>
                    <Badge variant={running ? "ok" : "neutral"} className={running ? "" : "bg-surface"}>
                      {item.state || "—"}
                    </Badge>
                  </div>
                  <div className="mt-1 truncate text-xs text-muted">{item.image}</div>
                  {st ? (
                    <div className="mt-2 text-xs text-muted">
                      CPU {st.cpuPercent.toFixed(1)}%，内存 {formatBytes(st.memUsage)}
                    </div>
                  ) : null}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      className="bg-surface hover:bg-item-hover"
                      disabled={isDockerDisabled || !item.id}
                      onClick={dockerAct(item.id, "start")}
                    >
                      启动
                    </Button>
                    <Button
                      className="bg-surface hover:bg-item-hover"
                      disabled={isDockerDisabled || !item.id}
                      onClick={dockerAct(item.id, "stop")}
                    >
                      停止
                    </Button>
                    <Button
                      className="bg-surface hover:bg-item-hover"
                      disabled={isDockerDisabled || !item.id}
                      onClick={dockerAct(item.id, "restart")}
                    >
                      重启
                    </Button>
                  </div>
                </div>
              );
            })}
          {docker.data && !docker.data.available ? (
            <p className="text-sm text-muted">目标机无 Docker 或不可用</p>
          ) : null}
        </div>
      ) : (
        <>
          <SimpleRows indexed
            headers={[
              { key: "pid", label: "PID" },
              { key: "user", label: "用户" },
              { key: "cpu", label: "CPU%" },
              { key: "mem", label: "内存" },
              { key: "cmd", label: view === "all" ? "命令" : "入口 / 命令" },
            ]}
            selectedId={selected && String(selected.pid)}
            rows={sortedRows.map(({ id, original: proc }) => ({
              id,
              cells: [
                String(proc.pid),
                proc.user || "—",
                proc.cpu.toFixed(1),
                formatBytes(proc.rss),
                view === "all" ? proc.args : proc.entry || proc.args,
              ],
            }))}
            onRowClick={(id) => setDetailTarget(rowsById[id]?.original ?? null)}
            onRowContextMenu={(id, position) => {
              const proc = rowsById[id]?.original;
              if (!proc) return;
              setMenu({ ...position, proc });
            }}
          />
          {selected ? (
            <DetailPanel
              title={`进程 PID ${selected.pid}`}
              onClose={() => setDetailTarget(null)}
              actions={
                <>
                  <Button onClick={() => void copyWithFeedback(selected.args || "", flash)}>复制命令行</Button>
                  <Button disabled={isKillDisabled || !selected.identity}
                    data-tip={selected.identity ? undefined : processIdentityHint}
                    className="disabled:data-tip:pointer-events-auto"
                    onClick={() => setKillTarget({ ...selected, force: false })}>
                    结束
                  </Button>
                </>
              }
            >
              <DetailRow label="用户" value={selected.user || "—"} />
              {view !== "all" ? (
                <>
                  <DetailRow label="部署" value={selected.deploy || "—"} />
                  {selected.service ? <DetailRow label="systemd" value={selected.service} /> : null}
                  {selected.container ? (
                    <DetailRow
                      label="容器"
                      value={`${selected.container}（${selected.image || "镜像未知"}）`}
                    />
                  ) : null}
                  <DetailRow label="入口" value={selected.entry || "—"} />
                  <DetailRow label="端口" value={(selected.ports || []).join("、") || "—"} />
                </>
              ) : null}
              <DetailRow
                label="CPU / 内存"
                value={`${selected.cpu.toFixed(2)}% / ${formatBytes(selected.rss)}（${selected.mem.toFixed(1)}%）`}
              />
              {view === "java" ? (
                <DetailRow
                  label="堆"
                  value={
                    selected.xms || selected.xmx
                      ? `${selected.xms ? formatBytes(selected.xms) : "默认"} ~ ${
                          selected.xmx ? formatBytes(selected.xmx) : "默认"
                        }`
                      : "未显式设置"
                  }
                />
              ) : null}
              <DetailRow label="已运行" value={formatDurationLong(selected.elapsed)} />
              {detail ? (
                <>
                  <DetailRow label="工作目录" value={detail.workDir || "—（无权限）"} />
                  <DetailRow label="可执行" value={detail.exePath || "—（无权限）"} />
                  <DetailRow
                    label="磁盘 IO"
                    value={
                      detail.readBytes || detail.writeBytes ? (
                        <span className="tabular-nums">
                          <span className="io-readout-read">
                            读 {formatBytes(detail.readBytes)}
                          </span>
                          {" / "}
                          <span className="io-readout-write">
                            写 {formatBytes(detail.writeBytes)}
                          </span>
                        </span>
                      ) : (
                        "—（无权限）"
                      )
                    }
                  />
                </>
              ) : null}
              <DetailRow label="命令行" value={selected.args || "—"} />
            </DetailPanel>
          ) : null}
        </>
      )}
      <ContextMenu menu={menu && menuProc && isSameProcess(menu.proc, menuProc) ? {
        ...menu,
        items: [
          { label: "查看详情", onClick: () => rowsById[menuProc.pid]?.toggleSelected(true) },
          { label: "复制命令行", onClick: () => void copyWithFeedback(menuProc.args || "", flash) },
          { label: "结束进程", danger: true, disabled: isKillDisabled || !menuProc.identity,
            tip: menuProc.identity ? undefined : processIdentityHint, onClick: () => setKillTarget({ ...menuProc, force: false }) },
          { label: "强制结束", danger: true, disabled: isKillDisabled || !menuProc.identity,
            tip: menuProc.identity ? undefined : processIdentityHint, onClick: () => setKillTarget({ ...menuProc, force: true }) },
        ],
      } : null} onClose={() => setMenu(null)} />
      <ConfirmDialog
        open={isTargetCurrent}
        title={killTarget?.force ? "强制结束进程" : "结束进程"}
        body={
          killTarget
            ? `确定要${killTarget.force ? "强制结束（SIGKILL）" : "结束（SIGTERM）"}进程 ${killTarget.pid} 吗？\n${(
                killTarget.args || ""
              ).slice(0, 120)}`
            : ""
        }
        confirmText={killTarget?.force ? "强制结束" : "结束进程"}
        isBusy={isBusy}
        isConfirmDisabled={isKillDisabled}
        onClose={() => { if (!processLock.current) setKillTarget(null); }}
        onConfirm={doKill}
      />
    </Page>
  );
}

/* ---------- 证书 ---------- */

// 单个 PEM 也可能同时包含证书和私钥，由本机接口识别文件内容和顺序。
const certPathsSchema = z.object({
  certPath: z.string().trim(),
  keyPath: z.string().trim(),
}).refine(({ certPath, keyPath }) => !!(certPath || keyPath), {
  message: "请填写证书或私钥路径", path: ["certPath"],
});

function CertsPage({ host }: { host: string }) {
  const [selected, setSelected] = useState<monitor.CertInfo | null>(null);
  const flash = useFlashMessage();
  const [uploadOpen, setUploadOpen] = useState(false);
  const { register, handleSubmit, formState: { isSubmitting: isChecking } } = useForm({
    resolver: zodResolver(certPathsSchema),
    defaultValues: { certPath: "", keyPath: "" },
  });
  const [pair, setPair] = useState<CertPairCheck | null>(null);
  const lock = useRef(false);
  const client = useQueryClient();
  const queryKey = ["certs", host];
  const writeKeys = [JSON.stringify(queryKey)];
  const isWriting = useIsSubmitting(writeKeys);
  const isBusy = isChecking || isWriting;
  const [menu, setMenu] = useState<(MenuPosition & { cert: monitor.CertInfo }) | null>(null);
  const [removeTarget, setRemoveTarget] = useState<monitor.CertInfo | null>(null);

  const query = useQuery({
    queryKey,
    queryFn: () => api.collectCerts(host),
    retry: false,
  });
  const certs = query.data?.certs || [];
  const isStale = !query.isSuccess || query.fetchStatus !== "idle";
  const isCurrent = !!removeTarget && certs.includes(removeTarget);

  async function refreshCerts() {
    await client.cancelQueries({ queryKey });
    await client.invalidateQueries({ queryKey });
  }

  const checkPair = submitOnce(lock, handleSubmit(async ({ certPath, keyPath }) => {
    flash.clear();
    setPair(null);
    try {
      const result = await api.checkCertPair([certPath, keyPath].filter(Boolean));
      if (result.certPath && result.keyPath) setPair(result);
      else flash.showError("未能识别证书与私钥路径");
    } catch (e) {
      flash.showError(formatErr(e));
    }
  }, (errors) => flash.showError(errors.certPath?.message || "请检查文件路径")));

  const doUpload = submitOnce(lock, async () => {
    if (!pair) return;
    try {
      await api.uploadCertPair(host, pair.certPath, pair.keyPath);
      setUploadOpen(false);
      setPair(null);
      flash.showToast("证书已上传");
    } catch (error) {
      const message = formatErr(error);
      flash.showError(message);
      if (!isTimeout(message)) return;
      setPair(null);
    }
    await refreshCerts();
  }, writeKeys);

  const doRemove = submitOnce(lock, async () => {
    if (!isCurrent || isStale || !isCurrentList(client, queryKey, query.data)) return;
    const paths = [`/etc/nginx/cert/${removeTarget.name}`];
    if (removeTarget.hasKey && removeTarget.keyName) paths.push(`/etc/nginx/cert/${removeTarget.keyName}`);
    let isRetryable = false;
    try {
      await api.deletePaths(host, paths);
      flash.showToast("已删除");
    } catch (error) {
      const message = formatErr(error);
      flash.showError(message);
      isRetryable = !isTimeout(message);
    }
    if (!isRetryable) setRemoveTarget(null);
    await refreshCerts();
    if (isRetryable && isCurrentList(client, queryKey, query.data)) return;
    setRemoveTarget(null);
    setSelected(null);
  }, writeKeys);

  function statusOf(cert: monitor.CertInfo): { text: string; tone: "ok" | "warn" | "danger" } {
    if (cert.daysLeft < 0) return { text: "已过期", tone: "danger" };
    if (cert.daysLeft <= 30) return { text: "即将到期", tone: "warn" };
    return { text: "正常", tone: "ok" };
  }

  return (
    <Page
      title="证书"
      actions={
        <Button variant="primary" disabled={isBusy} onClick={() => { setPair(null); setUploadOpen(true); }}>
          上传证书
        </Button>
      }
      onRefresh={async () => { await query.refetch({ throwOnError: true }); return true; }}
    >
      {query.error ? <Notice text={formatErr(query.error)} /> : null}
      {query.data && !query.data.installed ? (
        <Notice text="远程 /etc/nginx/cert 目录不存在" tone="warn" />
      ) : null}
      {query.data?.noOpenssl ? (
        <Notice text="远程缺少 openssl，无法解析证书内容" tone="warn" />
      ) : null}
      <SimpleRows indexed
        headers={[
          { key: "name", label: "名称" },
          { key: "domains", label: "域名" },
          { key: "issuer", label: "颁发者" },
          { key: "expire", label: "到期" },
          { key: "days", label: "剩余天数" },
          { key: "status", label: "状态" },
        ]}
        selectedId={selected?.name}
        rows={certs.map((cert) => {
          const st = statusOf(cert);
          return {
            id: cert.name,
            cells: [
              cert.name,
              (cert.domains || []).join(", ") || "—",
              cert.issuer || "—",
              formatUnix(cert.notAfter),
              String(cert.daysLeft),
              <Badge key="s" variant={st.tone}>
                {st.text}
              </Badge>,
            ],
          };
        })}
        onRowClick={(id) => setSelected(certs.find((c) => c.name === id) || null)}
        onRowContextMenu={(id, position) => {
          const cert = certs.find((c) => c.name === id);
          if (cert) setMenu({ ...position, cert });
        }}
      />
      {selected ? (
        <DetailPanel title={`证书 ${selected.name}`} onClose={() => setSelected(null)}>
          <DetailRow label="域名" value={(selected.domains || []).join(", ") || "—"} />
          <DetailRow label="颁发者" value={selected.issuer || "—"} />
          <DetailRow label="到期" value={formatUnix(selected.notAfter)} />
          <DetailRow label="剩余" value={`${selected.daysLeft} 天`} />
          <DetailRow label="自签名" value={selected.selfSigned ? "是" : "否"} />
          <DetailRow label="私钥" value={selected.hasKey ? selected.keyName || "有" : "无"} />
          <DetailRow label="大小" value={formatBytes(selected.size)} />
        </DetailPanel>
      ) : null}
      <ContextMenu menu={menu && certs.includes(menu.cert) ? {
        ...menu,
        items: [
          { label: "查看信息", onClick: () => setSelected(menu.cert) },
          { label: "删除", danger: true, disabled: isBusy || isStale, onClick: () => setRemoveTarget(menu.cert) },
        ],
      } : null} onClose={() => setMenu(null)} />

      <Dialog open={uploadOpen} onOpenChange={(v) => !v && !lock.current && setUploadOpen(false)}>
        <DialogContent aria-busy={isBusy || undefined}>
          <DialogTitle>上传证书</DialogTitle>
          <DialogDescription>
            填写本机证书与私钥绝对路径，校验配对后上传到 /etc/nginx/cert
          </DialogDescription>
          <form onSubmit={checkPair} onChange={() => setPair(null)}>
          <div className="mt-3 space-y-2">
            <Input
              className="h-8 w-full rounded-control px-3 text-sm text-ink"
              placeholder="证书路径 .crt / .pem"
              {...register("certPath")}
              readOnly={isBusy}
            />
            <Input
              className="h-8 w-full rounded-control px-3 text-sm text-ink"
              placeholder="私钥路径 .key"
              {...register("keyPath")}
              readOnly={isBusy}
            />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={isBusy}>
              校验配对
            </Button>
            <Button
              variant="primary"
              disabled={isBusy || !pair}
              onClick={doUpload}
            >
              上传
            </Button>
          </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!removeTarget}
        title="删除证书"
        body={
          removeTarget
            ? `删除 /etc/nginx/cert/${removeTarget.name}${
                removeTarget.hasKey ? ` 及其私钥 ${removeTarget.keyName}` : ""
              }？`
            : ""
        }
        confirmText="删除"
        isBusy={isBusy}
        isConfirmDisabled={!isCurrent || isStale}
        onClose={() => { if (!lock.current) setRemoveTarget(null); }}
        onConfirm={doRemove}
      />
    </Page>
  );
}

/* ---------- 服务 ---------- */

/** systemd ActiveState → 状态标签色：active 绿、failed 红、其余中性 */
function serviceActiveTone(active: string | undefined): "ok" | "danger" | "neutral" {
  const state = (active || "").toLowerCase();
  if (state === "active") return "ok";
  if (state === "failed") return "danger";
  return "neutral";
}

function ServicesPage({ host }: { host: string }) {
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const detailQuery = useQuery({
    queryKey: ["service-detail", host, selected],
    queryFn: () => api.collectServiceDetail(host, selected!),
    enabled: !!selected,
    gcTime: 0, retry: false, refetchOnWindowFocus: false,
  });
  const detail = detailQuery.data;
  const query = useQuery({
    queryKey: ["services", host],
    queryFn: () => api.collectServices(host),
  });
  const keyword = filter.trim().toLowerCase();
  const rows = (query.data || []).filter((item) =>
    `${item.name} ${item.description || ""}`.toLowerCase().includes(keyword),
  );

  return (
    <Page
      title="服务"
      actions={
        <Input
          className="h-8 rounded-control px-3 text-ink"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="搜索服务名"
        />
      }
      onRefresh={async () => { await query.refetch({ throwOnError: true }); return true; }}
    >
      {query.error ? <Notice text={formatErr(query.error)} /> : null}
      <SimpleRows indexed
        headers={[
          { key: "name", label: "名称" },
          { key: "active", label: "状态" },
          { key: "sub", label: "子状态" },
          { key: "desc", label: "描述" },
        ]}
        selectedId={selected}
        rows={rows.map((item) => ({
          id: item.name,
          cells: [
            item.name,
            <Badge key="active" variant={serviceActiveTone(item.active)}>
              {item.active || "—"}
            </Badge>,
            item.sub || "—",
            item.description || "—",
          ],
        }))}
        onRowClick={id => {
          if (id !== selected) setSelected(id);
          else void detailQuery.refetch({ cancelRefetch: false });
        }}
      />
      {detailQuery.error ? <Notice text={formatErr(detailQuery.error)} /> : null}
      {selected && detail ? (
        <DetailPanel title={selected} onClose={() => setSelected(null)}>
          <DetailRow label="描述" value={detail.description || "—"} />
          <DetailRow label="Load" value={detail.loadState || "—"} />
          <DetailRow label="Active" value={`${detail.activeState} / ${detail.subState}`} />
          <DetailRow label="MainPID" value={detail.mainPid || "—"} />
          <DetailRow label="用户" value={detail.user || "—"} />
          <DetailRow label="内存" value={detail.memoryCurrent || "—"} />
          <DetailRow label="单元文件" value={detail.fragmentPath || "—"} />
          <DetailRow label="ExecStart" value={detail.execStart || "—"} />
        </DetailPanel>
      ) : null}
    </Page>
  );
}

/* ---------- 定时任务 ---------- */

export function CronPage({ host }: { host?: string }) {
  const [menu, setMenu] = useState<CtxMenu | null>(null);
  const flash = useFlashMessage();
  const query = useQuery({
    queryKey: ["cron", host],
    networkMode: host === undefined ? "always" : "online",
    queryFn: () => host === undefined ? api.localCrons() : api.collectCrons(host),
  });

  const rows = useMemo(() => {
    return (query.data || []).map((c, index) => {
      return {
        id: String(index),
        source: c.path || c.source,
        ...parseCronLine(c),
        line: c.line,
      };
    });
  }, [query.data]);

  return (
    <Page
      title="定时任务"
      onRefresh={async () => { await query.refetch({ throwOnError: true }); return true; }}
    >
      {query.error ? <Notice text={formatErr(query.error)} /> : null}
      <SimpleRows indexed
        headers={[
          { key: "source", label: "来源" },
          { key: "user", label: "用户" },
          { key: "schedule", label: "计划" },
          { key: "description", label: "执行时间" },
          { key: "cmd", label: "命令" },
        ]}
        rows={rows.map((item) => ({
          id: item.id,
          cells: [
            item.source || "—",
            item.user || "—",
            item.schedule || "—",
            item.description || "—",
            item.cmd || item.line || "—",
          ],
        }))}
        onRowContextMenu={(id, position) => {
          const row = rows.find((r) => r.id === id);
          if (!row) return;
          setMenu({
            ...position,
            items: [
              { label: "复制来源", onClick: () => void copyWithFeedback(row.source, flash, "已复制") },
              {
                label: "复制计划+命令",
                onClick: () => void copyWithFeedback([row.schedule, row.cmd].filter(Boolean).join(" "), flash, "已复制"),
              },
              { label: "复制整行", onClick: () => void copyWithFeedback(row.line || "", flash, "已复制") },
            ],
          });
        }}
      />
      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
    </Page>
  );
}

/* ---------- 系统日志 ---------- */

function LogsPage({ host }: { host: string }) {
  const logTypes = [
    { key: "system", label: "系统" },
    { key: "auth", label: "认证" },
    { key: "kernel", label: "内核" },
  ] as const;
  const [kind, setKind] = useState<string>("system");
  const log = useHostLog(host, kind);

  return (
    <TextPage title="系统日志"
      controls={<>
        <TextViewTabs label="日志类型" items={logTypes} value={kind} onChange={setKind} />
        <HostLogControls log={log} />
      </>}
      onRefresh={() => log.query.refetch({ throwOnError: true })} isRefreshing={log.query.isFetching}>
      <HostLogContent log={log} />
    </TextPage>
  );
}
