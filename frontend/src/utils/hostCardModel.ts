import { fullestDisk, isDiskFull, summarizeDisks } from "@/utils/alerts";
import { percentBands, resolveAlertBands, type AlertBandsSettingsSnap } from "@/utils/alert-bands";
import { usageTone, type UsageTone } from "@/react/lib/usage-tone";
import { HOST_CARD_DETAILS_STALE_MS, HOST_CARD_STALE_MS, type HostCardEntry, type HostCardStore } from "./hostCardPoller";

type HostCardMetric = { label: string; value?: number; tone?: UsageTone; detail: string };
export type HostCardHighlight = "host-attention" | "host-unknown" | "host-unmonitored" | "agent-problem" | "agent-unknown" | "agent-outdated";
export type HostCardSurfaceTone = "warn" | "danger" | "info";

function knownPercent(value: number | undefined): number | undefined {
  return value != null && Number.isFinite(value) && value >= 0 ? Math.min(value, 100) : undefined;
}

function isAgentVersionDifferent(current: string, bundled: string): boolean {
  const currentVersion = current.trim().replace(/^v/, "");
  const bundledVersion = bundled.trim().replace(/^v/, "");
  return !!currentVersion && !!bundledVersion && currentVersion !== bundledVersion;
}

function metricTone(
  value: number | undefined,
  bands: { warn: number; danger: number },
  isForcedDanger = false,
): UsageTone | undefined {
  if (value == null) return undefined;
  return isForcedDanger ? "danger" : usageTone(value, bands);
}

function metricUsageTone(
  metric: HostCardMetric,
  bands: { warn: number; danger: number },
): UsageTone | undefined {
  if (metric.value == null) return undefined;
  return metric.tone || usageTone(metric.value, bands);
}

type HostCardSample = {
  entry?: HostCardEntry;
  isStale: boolean;
  isDetailsStale: boolean;
  isSampleStale: boolean;
};
export type HostCardView = ReturnType<typeof hostCardView>;
type HostCards = ReadonlyMap<string, HostCardView>;

// 每个视图只订阅自己的主机。时间推进和回拨只在跨过有效期时更新，未变的卡片沿用原引用。
export function createHostCardSelector(names: string[], latestAgentVersion = "", settings?: AlertBandsSettingsSnap) {
  let cards: HostCards = new Map();
  return ({ entries, now }: HostCardStore) => {
    let next: Map<string, HostCardView> | undefined;
    for (const name of names) {
      const entry = entries[name];
      const isStale = !!entry && now - entry.updatedAt > HOST_CARD_STALE_MS;
      const isDetailsStale = !entry || now - entry.detailsAt > HOST_CARD_DETAILS_STALE_MS;
      const isSampleStale = !!entry?.snapshot?.overview && now - entry.snapshot.sampledAt * 1000 > 30000;
      const previous = cards.get(name)?.sample;
      if (previous && previous.entry === entry && previous.isStale === isStale &&
        previous.isDetailsStale === isDetailsStale && previous.isSampleStale === isSampleStale) continue;
      next ??= new Map(cards);
      next.set(name, hostCardView({ entry, isStale, isDetailsStale, isSampleStale }, name, latestAgentVersion, settings));
    }
    if (next) cards = next;
    return cards;
  };
}

/** 卡片、分组计数、全页计数和高亮共用一份结果。 */
function hostCardView(
  sample: HostCardSample,
  hostName: string,
  latestAgentVersion: string,
  settings?: AlertBandsSettingsSnap,
) {
  const { entry, isStale, isDetailsStale, isSampleStale } = sample;
  const alertBands = resolveAlertBands(hostName, settings);
  const bands = percentBands(alertBands);
  const snapshot = entry?.snapshot;
  const isUnavailable = !!entry?.error || isStale;
  const error = entry?.error || (isStale ? "数据已过期，等待刷新" : snapshot?.error || "");
  const connection = isUnavailable ? "unknown" : snapshot?.connection || "unknown";
  const agentState = isUnavailable ? "unknown" : snapshot?.agentState || "unknown";
  const overview = !isUnavailable && !isSampleStale && !snapshot?.error && !snapshot?.overviewError ? snapshot?.overview : null;
  const disks = !isUnavailable && !snapshot?.error && !isDetailsStale && !snapshot?.diskError ? snapshot?.disks : null;
  const disk = summarizeDisks(disks);
  const isDiskDanger = isDiskFull(disks, alertBands);
  const fullDisk = isDiskDanger ? fullestDisk(disks) : null;
  const diskValue = knownPercent(fullDisk && fullDisk.total > 0 ? fullDisk.used / fullDisk.total * 100 : disk?.percent);
  const pending = entry ? "暂无有效读数" : "正在采集…";
  const overviewReason = error || snapshot?.overviewError || (isSampleStale ? "采样数据已过期" : pending);
  const diskReason = error || snapshot?.diskError || (isDetailsStale && entry ? "磁盘数据已过期，等待刷新" : pending);
  const cpuValue = knownPercent(overview?.cpuPercent);
  const memValue = knownPercent(overview && overview.memTotal > 0 ? overview.memPercent : undefined);
  const metrics: HostCardMetric[] = [
    { label: "CPU", value: cpuValue, tone: metricTone(cpuValue, bands), detail: overview ? `${overview.cpuCount} 核心` : overviewReason },
    { label: "内存", value: memValue, tone: metricTone(memValue, bands), detail: overview ? "内存使用率" : overviewReason },
    { label: "磁盘", value: diskValue, tone: metricTone(diskValue, bands, isDiskDanger),
      detail: fullDisk ? `挂载点：${fullDisk.mount || fullDisk.filesystem}（危险分区）` : disk ? `${disk.count} ${disk.scope === "disk" ? "块物理盘" : "个分区"}` : diskReason },
  ];
  const isSampleLive = !isUnavailable && connection === "online" && agentState !== "missing" &&
    agentState !== "stopped" && !!overview && !snapshot?.diskError;
  const isResourceDanger = metrics.some(metric => metricUsageTone(metric, bands) === "danger");
  const isResourceAlert = metrics.some(metric => {
    const tone = metricUsageTone(metric, bands);
    return tone != null && tone !== "ok";
  });
  const isMissingReadings = metrics.some(metric => metric.value == null);
  // 确认没装 Agent 的主机不纳入监控：不标需关注，也不算待确认。
  const isUnmonitored = agentState === "missing";
  const isAttention = !isStale && !!entry && !isUnmonitored && (!!error || connection === "failed" ||
    agentState === "stopped" || isSampleStale || !!snapshot?.overviewError || !!snapshot?.diskError || isResourceAlert);
  const isDanger = isAttention && (connection === "failed" || isResourceDanger);
  const isUnknown = !isAttention && !isUnmonitored && (connection !== "online" || agentState !== "running" || isMissingReadings);
  const cardTone: "warn" | "danger" | undefined = isDanger ? "danger" : isAttention ? "warn" : undefined;

  let agentLabel = "Agent 状态未知";
  if (agentState === "missing") agentLabel = "Agent 未安装";
  if (agentState === "stopped") agentLabel = "Agent 未运行";
  if (agentState === "running") {
    agentLabel = !isDetailsStale && snapshot?.agentVersion ? `Agent v${snapshot.agentVersion.replace(/^v/, "")}` : "Agent 运行中";
  }
  const isAgentOutdated = agentState === "running" && !isDetailsStale &&
    isAgentVersionDifferent(snapshot?.agentVersion || "", latestAgentVersion);
  const connectionLabel = !entry ? "正在连接…" : connection === "online" ? "在线" :
    connection === "failed" ? "连接失败" : "状态未知";
  let statusLabel = connectionLabel;
  if (isUnmonitored) statusLabel = "未监控";
  else if (connection !== "failed" && agentState !== "stopped") {
    if (isStale || isSampleStale) statusLabel = "数据过期";
    else if (error) statusLabel = "采集异常";
    else if (snapshot?.overviewError) statusLabel = snapshot.overviewError.includes("尚无采样") ? "等待采样" : "采集异常";
    else if (snapshot?.diskError) statusLabel = "磁盘异常";
  }
  return {
    sample, hostName, latestAgentVersion, metrics, agentLabel, agentState, isAgentOutdated, statusLabel, connection,
    isAttention, isDanger, isUnknown, isUnmonitored, isSampleLive, cardTone,
    tone: connection === "failed" ? "danger" : isStale || isUnknown || isUnmonitored ? "unknown" : isAttention ? "warn" : "ok",
    detail: isUnmonitored ? "未监控" : error || snapshot?.overviewError || (isSampleStale ? "采样数据已过期" : "") || snapshot?.diskError || (isResourceAlert ? "资源占用偏高" : statusLabel),
    osRelease: overview?.osRelease,
  };
}

export function summarizeHostCards(names: string[], cards: HostCards) {
  const summary = { normal: 0, attention: 0, danger: 0, unknown: 0, unmonitored: 0 };
  for (const name of new Set(names)) {
    const view = cards.get(name)!;
    if (view.isUnmonitored) {
      summary.unmonitored += 1;
    } else if (view.isAttention) {
      summary.attention += 1;
      if (view.isDanger) summary.danger += 1;
    } else if (view.isUnknown) {
      summary.unknown += 1;
    } else {
      summary.normal += 1;
    }
  }
  return summary;
}

export function hostCardHighlightTone(view: HostCardView, highlight: HostCardHighlight | null): HostCardSurfaceTone | undefined {
  if (!highlight) return undefined;
  switch (highlight) {
    case "host-attention": return view.cardTone;
    case "host-unknown": return view.isUnknown ? "info" : undefined;
    case "host-unmonitored": return view.isUnmonitored ? "info" : undefined;
    case "agent-problem": return view.agentState === "stopped" ? "warn" : undefined;
    case "agent-unknown": return view.agentState !== "running" && view.agentState !== "missing" && view.agentState !== "stopped" ? "info" : undefined;
    case "agent-outdated": return view.isAgentOutdated ? "warn" : undefined;
  }
}

/** 卡片整卡语义底色与聚焦弱化状态：默认直接按告警档位着色；开启概况筛选时聚焦匹配项。 */
export function hostCardSurfaceState(view: HostCardView, highlight: HostCardHighlight | null) {
  if (!highlight) return { tone: view.cardTone, isDimmed: false };
  const tone = hostCardHighlightTone(view, highlight);
  return { tone, isDimmed: !tone };
}

export function summarizeHostAgents(names: string[], cards: HostCards) {
  const summary = { running: 0, problem: 0, unknown: 0, outdated: 0 };
  for (const name of new Set(names)) {
    const view = cards.get(name)!;
    if (view.isUnmonitored) continue;
    if (view.agentState === "running") summary.running += 1;
    else if (view.agentState === "stopped") summary.problem += 1;
    else summary.unknown += 1;
    if (view.isAgentOutdated) summary.outdated += 1;
  }
  return summary;
}
