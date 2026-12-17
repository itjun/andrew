import { useQuery } from "@tanstack/react-query";
import { Cable, Cpu, HardDrive, Laptop, MemoryStick, Network, ShieldCheck, Thermometer, Wifi } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { api } from "@/api";
import { OverviewRing } from "@/react/components/overview/overview-ring";
import { OverviewInterface, OverviewNetwork } from "@/react/components/overview/overview-network";
import { Notice, Page } from "@/react/components/page";
import { OverviewIpList } from "@/react/components/overview/overview-ip";
import { HostOverviewProcesses, localAppsOverviewProcesses } from "@/react/components/overview/host-overview-processes";
import { TextCopy } from "@/react/components/text-reader";
import { useSession } from "@/react/state/session";
import { formatBytes, formatDurationLong, formatErr } from "@/utils/format";
import { buildDiskSummaryItems, diskParentOf, formatLocalDiskInfo, summarizeDiskItems } from "./disk-utils";
import { overviewMemory, OverviewUptime } from "@/react/components/overview/overview-identity";
import { DetailFact, OverviewDetails } from "./overview-details";
import { refreshLocalMetrics, useLocalMetrics } from "./use-local-metrics";
import "./overview-page.css";


const IFACE_KIND_LABEL: Record<string, string> = {
  wifi: "Wi-Fi", ethernet: "有线", thunderbolt: "雷雳 / 网桥", vpn: "VPN", other: "其它",
};

function percentText(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? `${value.toFixed(1)}%` : "—";
}

function formatTemp(value: number | null | undefined) {
  return value != null && Number.isFinite(value) ? `${value.toFixed(0)} °C` : "—";
}

// 与本机传感器采集范围一致；缺失值、0 和异常值都不作为有效读数。
function validTemp(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 120 ? value : undefined;
}

export function LocalOverviewPage() {
  const session = useSession();
  const [isRefreshing, setIsRefreshing] = useState(false);
  const isRefreshPending = useRef(false);
  const { overview: data, error } = useLocalMetrics();
  const network = useQuery({
    queryKey: ["local-net"],
    queryFn: () => api.localSysNetwork(),
    refetchInterval: 20000,
  });
  const processes = useQuery({
    queryKey: ["local-apps"],
    queryFn: () => api.localAppsScan(),
    refetchInterval: 5000,
  });
  const diskItems = useMemo(() => buildDiskSummaryItems(data?.disks || []), [data?.disks]);
  const diskSummary = useMemo(() => summarizeDiskItems(diskItems), [diskItems]);
  const disks = data?.disks || [];
  const mounts = disks.filter(disk => disk.kind !== "disk");
  const diskLabel = diskItems.length === 1
    ? mounts.find(disk => disk.mount === "/")?.name || diskItems[0].label
    : `${diskItems.length} ${diskItems[0]?.scope === "disk" ? "块磁盘" : "个分区"}`;
  const allIfaces = network.data?.interfaces || [];
  const shownIfaces = [...allIfaces].sort((a, b) =>
    Number(b.name === network.data?.primaryIface) - Number(a.name === network.data?.primaryIface)
    || Number(!!b.ipv4) - Number(!!a.ipv4)
    || Number(b.state === "up") - Number(a.state === "up")
    || a.name.localeCompare(b.name)
  ).slice(0, 3);
  const osText = data?.productVer ? `${data.productName || ""} ${data.productVer}`.trim() : data?.osRelease || "未知系统";
  const coresText = data ? `${data.cpuCount} 核${data.perfCores || data.effCores ? `（性能 ${data.perfCores || 0}，能效 ${data.effCores || 0}）` : ""}` : "—";
  const swapText = data?.swapTotal ? `${formatBytes(data.swapUsed || 0)} / ${formatBytes(data.swapTotal)}` : "未启用";
  const cpuTemp = validTemp(data?.cpuTempC);
  const gpuTemp = validTemp(data?.gpuTempC);
  const temperature = validTemp(data?.tempC) ?? cpuTemp ?? gpuTemp;
  const isTemperatureKnown = temperature !== undefined;
  const temperatureDetails = [];
  if (cpuTemp !== undefined) temperatureDetails.push(`CPU ${formatTemp(cpuTemp)}`);
  if (gpuTemp !== undefined) temperatureDetails.push(`GPU ${formatTemp(gpuTemp)}`);
  const processPhase = processes.isPending ? "loading" : processes.isError ? "error" : "ready";
  const processRows = useMemo(
    () => localAppsOverviewProcesses(processes.data?.apps),
    [processes.data],
  );

  async function refreshAll() {
    if (isRefreshPending.current) return;
    isRefreshPending.current = true;
    setIsRefreshing(true);
    try {
      await Promise.all([
        refreshLocalMetrics(),
        network.refetch({ throwOnError: true }),
        processes.refetch({ throwOnError: true }),
      ]);
      return true;
    } finally {
      isRefreshPending.current = false;
      setIsRefreshing(false);
    }
  }

  return <Page title="系统概览" onRefresh={refreshAll} refreshing={isRefreshing}>
    <div className="local-summary">
      {error ? <Notice tone={data ? "warning" : "error"} text={`${data ? "采集更新失败，以下为最后已知读数：" : ""}${formatErr(error)}`} /> : null}
      {data ? <>
        <header className="local-summary-identity">
          <OverviewDetails label="本机设备详情" className="local-summary-device" trigger={<Laptop size={36} strokeWidth={1.7} aria-hidden />}>
            <h2><Laptop size={20} aria-hidden />本机设备</h2>
            <p>{data.hostname || "本机"}</p>
            <dl>
              <DetailFact label="系统">{osText}</DetailFact>
              <DetailFact label="内核">{data.kernel || "—"}</DetailFact>
              <DetailFact label="架构">{data.arch || "—"}</DetailFact>
              <DetailFact label="机型">{data.modelName || "—"}</DetailFact>
              <DetailFact label="CPU 核心">{coresText}</DetailFact>
              <DetailFact label="内存">{overviewMemory(data.memTotal || 0)}</DetailFact>
              <DetailFact label="已运行">{formatDurationLong(data.uptime)}</DetailFact>
            </dl>
          </OverviewDetails>
          <div className="local-summary-host">
            <h2>{data.hostname || "本机"}</h2>
            <p><span>{osText}</span><span>{data.cpuModel || "—"}</span><span>{data.cpuCount} 核</span><span>{overviewMemory(data.memTotal)}</span></p>
          </div>
          <OverviewUptime seconds={data.uptime} />
        </header>

        <section className={`local-summary-resources${isTemperatureKnown ? " has-temperature" : ""}`} aria-label="资源状态">
          <article className="local-summary-resource">
            <OverviewDetails label="CPU 详情" trigger={<OverviewRing metric="cpu" value={data.cpuPercent} label="CPU" valueText={percentText(data.cpuPercent)} />}>
              <h2><Cpu size={20} aria-hidden />CPU</h2>
              <p>{data.cpuModel || "—"}</p>
              <dl>
                <DetailFact label="核心">{coresText}</DetailFact>
                <DetailFact label="使用率">{percentText(data.cpuPercent)}</DetailFact>
                {data.perfCores ? <DetailFact label="性能核">{percentText(data.perfCpuPercent)}</DetailFact> : null}
                {data.effCores ? <DetailFact label="能效核">{percentText(data.effCpuPercent)}</DetailFact> : null}
                <DetailFact label="1 分钟负载">{data.load1?.toFixed(2) ?? "—"}</DetailFact>
                <DetailFact label="5 分钟负载">{data.load5?.toFixed(2) ?? "—"}</DetailFact>
                <DetailFact label="15 分钟负载">{data.load15?.toFixed(2) ?? "—"}</DetailFact>
              </dl>
            </OverviewDetails>
            <p data-tip={data.cpuModel} data-tip-overflow="">{data.cpuModel || "—"} / {data.cpuCount} 核</p>
            <p className="local-summary-secondary">负载 {data.load1?.toFixed(2) ?? "—"}</p>
          </article>
          <article className="local-summary-resource">
            <OverviewDetails label="内存详情" trigger={<OverviewRing metric="memory" value={data.memPercent} label="内存" valueText={percentText(data.memPercent)} />}>
              <h2><MemoryStick size={20} aria-hidden />内存</h2>
              <dl>
                <DetailFact label="总量">{overviewMemory(data.memTotal || 0)}</DetailFact>
                <DetailFact label="已用">{formatBytes(data.memUsed || 0)}</DetailFact>
                <DetailFact label="可用">{formatBytes(Math.max(0, (data.memTotal || 0) - (data.memUsed || 0)))}</DetailFact>
                <DetailFact label="Swap">{swapText}</DetailFact>
                {data.swapTotal ? <DetailFact label="Swap 使用率">{percentText(data.swapPercent)}</DetailFact> : null}
              </dl>
            </OverviewDetails>
            <p>{formatBytes(data.memUsed || 0)} / {overviewMemory(data.memTotal || 0)}</p>
            <p className="local-summary-secondary">Swap {data.swapTotal ? formatBytes(data.swapUsed || 0) : "未启用"}</p>
          </article>
          <article className="local-summary-resource">
            <OverviewDetails label="磁盘详情" trigger={<OverviewRing metric="disk" value={diskSummary?.percent} label="磁盘" valueText={percentText(diskSummary?.percent)} />}>
              <h2><HardDrive size={20} aria-hidden />{diskItems.length > 1 ? "磁盘" : "本机磁盘"}</h2>
              {diskSummary ? <dl>
                <DetailFact label="范围">{diskLabel}</DetailFact>
                <DetailFact label="已用 / 总量">{formatBytes(diskSummary.used)} / {formatBytes(diskSummary.total)}</DetailFact>
                <DetailFact label="使用率">{percentText(diskSummary.percent)}</DetailFact>
              </dl> : null}
              {!diskItems.length ? <p>暂无磁盘数据</p> : diskItems.map(item => {
                const physical = disks.find(disk => (disk.filesystem || disk.device || disk.mount) === item.key);
                const partitions = physical?.kind === "disk" ? mounts.filter(disk => diskParentOf(disk) === diskParentOf(physical)) : physical ? [physical] : [];
                return <section key={item.key} className="local-summary-disk-details">
                  <div className="local-summary-disk-model"><p className="text-muted">{physical?.device || item.label}{physical?.kind === "disk" ? ` / ${physical.model || (physical.modelError ? "型号读取失败" : "系统未提供型号")}` : ""}</p>{physical?.kind === "disk" ? <TextCopy text={formatLocalDiskInfo(physical)} label={`复制硬盘信息（${physical.device}）`} /> : null}</div>
                  {partitions.map((disk, index) => <dl key={`${disk.device}-${disk.mount}-${index}`}>
                    <DetailFact label="分区">{disk.name || disk.device || "—"}</DetailFact>
                    <DetailFact label="挂载点">{disk.mount || "—"}</DetailFact>
                    <DetailFact label="设备">{disk.device || disk.filesystem || "—"}</DetailFact>
                    <DetailFact label="格式">{disk.fsType || "—"}</DetailFact>
                  </dl>)}
                  <dl>
                    {diskItems.length > 1 ? <DetailFact label="已用 / 总量">{formatBytes(item.used)} / {formatBytes(item.total)}</DetailFact> : null}
                    <DetailFact label="可用">{formatBytes(item.avail)}</DetailFact>
                  </dl>
                </section>;
              })}
            </OverviewDetails>
            {diskSummary ? <><p title={diskLabel}>{formatBytes(diskSummary.used)} / {formatBytes(diskSummary.total)}</p><p className="local-summary-secondary">可用 {formatBytes(diskSummary.avail)}</p></> : <p className="local-summary-secondary">暂无磁盘数据</p>}
          </article>
          {isTemperatureKnown ? <article className="local-summary-resource">
            <OverviewDetails label="温度详情" trigger={<OverviewRing metric="temperature" value={temperature} max={120} tone={temperature >= 85 ? "danger" : temperature >= 60 ? "warn" : "ok"} label="温度" valueText={formatTemp(temperature)} />}>
              <h2><Thermometer size={20} aria-hidden />温度</h2>
              <dl>
                {validTemp(data.tempC) !== undefined ? <DetailFact label="综合温度">{formatTemp(data.tempC)}</DetailFact> : null}
                {cpuTemp !== undefined ? <DetailFact label="CPU 温度">{formatTemp(cpuTemp)}</DetailFact> : null}
                {gpuTemp !== undefined ? <DetailFact label="GPU 温度">{formatTemp(gpuTemp)}</DetailFact> : null}
                <DetailFact label="圆环刻度">0–120 °C</DetailFact>
              </dl>
            </OverviewDetails>
            <p>{temperatureDetails[0] || "综合温度"}</p>
            {temperatureDetails[1] ? <p className="local-summary-secondary">{temperatureDetails[1]}</p> : null}
          </article> : null}
        </section>
      </> : !error ? <p className="text-sm text-muted">加载中…</p> : null}

      <OverviewNetwork publicIP={data?.publicIP} location={data?.publicIPLocation}
        notice={network.error ? <Notice tone="warning" text={`网络信息更新失败${network.data ? "，以下为最后已知读数" : ""}：${formatErr(network.error)}`} /> : null}
        details={<>
          <dl>
            <DetailFact label="内网 IP"><OverviewIpList values={network.data?.privateIPs?.length ? network.data.privateIPs : data?.ipAddress} /></DetailFact>
            <DetailFact label="公网 IP"><OverviewIpList values={data?.publicIP} /></DetailFact>
            <DetailFact label="公网归属地">{data?.publicIPLocation || "—"}</DetailFact>
            <DetailFact label="默认网关"><OverviewIpList values={network.data?.defaultGateway} /></DetailFact>
            <DetailFact label="出口网卡">{network.data?.primaryIface || "—"}</DetailFact>
            <DetailFact label="网卡">{network.data ? `${allIfaces.filter(iface => iface.state === "up").length} 已连接 / ${allIfaces.length} 个` : "—"}</DetailFact>
          </dl>
          {allIfaces.map(iface => <dl key={iface.name} className="local-summary-disk-details">
            <DetailFact label={iface.name}><OverviewIpList values={iface.ipv4} /></DetailFact>
            <DetailFact label="状态">{iface.state === "up" ? "已连接" : iface.state === "down" ? "未连接" : "状态未知"}</DetailFact>
          </dl>)}
        </>}>
        {shownIfaces.length ? shownIfaces.map(iface => {
          const Icon = iface.kind === "vpn" ? ShieldCheck : iface.kind === "wifi" ? Wifi : iface.kind === "ethernet" ? Cable : Network;
          const state = iface.state === "up" ? "已连接" : iface.state === "down" ? "未连接" : "状态未知";
          return (
            <OverviewInterface key={iface.name} icon={Icon} label={IFACE_KIND_LABEL[iface.kind] || iface.kind || "网卡"}
              name={iface.name} addresses={iface.ipv4} state={network.error ? "上次读数" : state}
              extra={iface.name === network.data?.primaryIface ? <span>出口</span> : null}>
              <DetailFact label="接口">{iface.display || iface.name}</DetailFact>
              <DetailFact label="类型">{IFACE_KIND_LABEL[iface.kind] || iface.kind || "—"}</DetailFact>
              <DetailFact label="状态">{state}</DetailFact>
              <DetailFact label="IPv4"><OverviewIpList values={iface.ipv4} /></DetailFact>
              <DetailFact label="MAC">{iface.mac || "—"}</DetailFact>
              <DetailFact label="接收（累计）">{formatBytes(iface.rxBytes)}</DetailFact>
              <DetailFact label="发送（累计）">{formatBytes(iface.txBytes)}</DetailFact>
            </OverviewInterface>
          );
        }) : <p className="text-sm text-muted">{network.isLoading ? "加载中…" : data?.ipAddress ? <OverviewIpList values={data.ipAddress} /> : "暂无网卡数据"}</p>}
      </OverviewNetwork>

      <HostOverviewProcesses
        phase={processPhase}
        rows={processRows}
        onOpenAll={() => session.setLocalSection("procs")}
      />
    </div>
  </Page>;
}
