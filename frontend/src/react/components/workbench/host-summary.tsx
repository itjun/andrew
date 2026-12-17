import type { monitor } from "@/api";
import { overviewMemory } from "@/react/components/overview/overview-identity";
import { OverviewResources, overviewStatusSentence, type OverviewMetric, type OverviewStatusTone } from "@/react/components/overview/device-overview";
import { fullestDisk, isDiskFull, summarizeDisks } from "@/utils/alerts";
import { percentBands, resolveAlertBands } from "@/utils/alert-bands";
import { formatBytes } from "@/utils/format";
import { hostCardView } from "@/utils/hostCardModel";
import { HOST_CARD_STALE_MS, type HostCardEntry } from "@/utils/hostCardPoller";

/** 侧栏主机灯。和概览主机名旁的状态同一口径。 */
export function hostSidebarLamp(
  entry: HostCardEntry | undefined,
  now: number,
  hostName?: string,
): { text: string; tone: OverviewStatusTone } {
  const bands = percentBands(resolveAlertBands(hostName));
  if (!entry) return overviewStatusSentence([], { isLoading: true, bands });
  const view = hostCardView(entry, now, "", hostName);
  const isStale = now - entry.updatedAt > HOST_CARD_STALE_MS;
  if (entry.error || view.connection === "failed" || isStale) {
    return overviewStatusSentence([], { isUnavailable: true, failureTitle: view.statusLabel || "连接或采集失败", bands });
  }
  const overview = entry.snapshot?.overview;
  if (!overview || entry.snapshot?.overviewError) {
    return overviewStatusSentence([], {
      isLoading: !entry.snapshot?.overviewError,
      isUnavailable: !!entry.snapshot?.overviewError,
      failureTitle: "采集异常",
      bands,
    });
  }
  const disks = entry.snapshot?.disks ?? undefined;
  const isDiskUnavailable = !!entry.snapshot?.diskError && !disks?.length;
  return overviewStatusSentence(hostOverviewMetrics(overview, disks, isDiskUnavailable, hostName), { bands });
}

export function hostOverviewMetrics(
  data: monitor.Overview | undefined,
  disks: monitor.DiskInfo[] | undefined,
  isDiskUnavailable: boolean,
  hostName?: string,
): OverviewMetric[] {
  const alertBands = resolveAlertBands(hostName);
  const disk = summarizeDisks(disks);
  const fullDisk = isDiskFull(disks, alertBands) ? fullestDisk(disks) : null;
  const diskPercent = fullDisk ? (fullDisk.used / fullDisk.total) * 100 : disk?.percent;
  const displayedDisk = fullDisk || disk;
  const diskScope: [string, string][] = fullDisk
    ? [["挂载点", fullDisk.mount || "—"], ["设备", fullDisk.filesystem || "—"], ["类型", fullDisk.fsType || "—"]]
    : disk ? [["范围", `${disk.count} ${disk.scope === "disk" ? "块物理盘" : "个分区"}`]] : [];
  const swapText = data && data.swapTotal > 0
    ? `${formatBytes(data.swapUsed)} / ${formatBytes(data.swapTotal)}，${data.swapPercent.toFixed(1)}%`
    : "未启用";
  const metrics: OverviewMetric[] = [
    {
      id: "load", label: "负载",
      text: data ? data.load1.toFixed(2) : "—",
      detail: data ? `1 分钟 / ${data.cpuCount} 核` : "1 分钟",
      secondary: data ? `5 分钟 ${data.load5.toFixed(2)}` : undefined,
      facts: data ? [
        ["1 分钟", data.load1.toFixed(2)], ["5 分钟", data.load5.toFixed(2)],
        ["15 分钟", data.load15.toFixed(2)], ["核心数", `${data.cpuCount} 核`],
      ] : undefined,
      percent: data?.cpuCount ? (data.load1 / data.cpuCount) * 100 : undefined,
    },
    {
      id: "cpu", label: "CPU",
      text: data ? `${data.cpuPercent.toFixed(1)}%` : "—",
      detail: data?.cpuModel || "—",
      secondary: data ? `${data.cpuCount} 核` : undefined,
      facts: data ? [
        ["型号", data.cpuModel || "—"], ["核心数", `${data.cpuCount} 核`], ["使用率", `${data.cpuPercent.toFixed(2)}%`],
      ] : undefined,
      percent: data?.cpuPercent,
    },
    {
      id: "memory", label: "内存",
      text: data ? `${data.memPercent.toFixed(1)}%` : "—",
      detail: data ? `${formatBytes(data.memUsed)} / ${formatBytes(data.memTotal)}` : undefined,
      secondary: data ? `Swap ${data.swapTotal ? formatBytes(data.swapUsed) : "未启用"}` : undefined,
      facts: data ? [
        ["标称容量（估算）", overviewMemory(data.memTotal)], ["系统容量", formatBytes(data.memTotal)],
        ["已用", formatBytes(data.memUsed)], ["可用", formatBytes(Math.max(0, data.memTotal - data.memUsed))],
        ["使用率", `${data.memPercent.toFixed(2)}%`], ["Swap", swapText],
      ] : undefined,
      percent: data?.memPercent,
    },
    {
      id: "disk", label: "磁盘",
      text: diskPercent != null ? `${diskPercent.toFixed(1)}%` : "—",
      detail: fullDisk
        ? `${fullDisk.mount || fullDisk.filesystem} ${formatBytes(fullDisk.used)} / ${formatBytes(fullDisk.total)}`
        : disk ? `${formatBytes(disk.used)} / ${formatBytes(disk.total)}` : undefined,
      secondary: displayedDisk ? `可用 ${formatBytes(displayedDisk.avail)}` : undefined,
      percent: diskPercent,
      facts: displayedDisk ? [
        ...diskScope, ["总量", formatBytes(displayedDisk.total)], ["已用", formatBytes(displayedDisk.used)],
        ["可用", formatBytes(displayedDisk.avail)], ["使用率", `${diskPercent!.toFixed(2)}%`],
      ] : undefined,
      isUnavailable: isDiskUnavailable,
    },
  ];
  return metrics;
}

export function HostWorkbenchSummary({ data, disks, isUnavailable, isDiskUnavailable, hostName }: {
  data?: monitor.Overview;
  disks?: monitor.DiskInfo[];
  isUnavailable: boolean;
  isDiskUnavailable: boolean;
  hostName?: string;
}) {
  const metrics = hostOverviewMetrics(data, disks, isDiskUnavailable, hostName);
  const bands = percentBands(resolveAlertBands(hostName));
  return (
    <OverviewResources
      metrics={metrics}
      isUnavailable={isUnavailable}
      isLoading={!data && !isUnavailable}
      bands={bands}
    />
  );
}
