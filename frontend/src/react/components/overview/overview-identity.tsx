import { formatBytes, formatDurationLong, formatMemCapacity } from "@/utils/format";

export function overviewMemory(bytes: number) {
  return formatMemCapacity(bytes).replace(/(\d)G$/, "$1 GB");
}

export function capacityText(used: number, total: number, formatTotal = formatBytes) {
  const usage = formatBytes(used);
  const [amount, unit] = usage.split(" ");
  const capacity = formatTotal(total);
  return `${capacity.endsWith(" " + unit) ? amount : usage} / ${capacity}`;
}

export function OverviewSystemInfo({ data, osText = data?.osRelease, ssh, sampledAt, isUnavailable }: {
  data?: { osRelease: string; cpuModel: string; kernel: string; arch: string; uptime: number };
  osText?: string;
  ssh?: string;
  sampledAt: number;
  isUnavailable: boolean;
}) {
  return (
    <dl className="overview-system-info" aria-label="系统信息">
      <div><dt>系统</dt><dd>{osText || "—"}</dd></div>
      {ssh !== undefined ? <div><dt>SSH</dt><dd>{ssh}</dd></div> : <div><dt>CPU</dt><dd>{data?.cpuModel || "—"}</dd></div>}
      <div><dt>内核</dt><dd>{data?.kernel || "—"}</dd></div>
      <div><dt>架构</dt><dd>{data?.arch || "—"}</dd></div>
      <div><dt>已运行</dt><dd>{data ? formatDurationLong(data.uptime) : "—"}</dd></div>
      <div><dt>{isUnavailable && sampledAt ? "上次采样" : "采样时间"}</dt><dd>{sampledAt ? new Date(sampledAt).toLocaleString("zh-CN", { hour12: false }) : "—"}</dd></div>
    </dl>
  );
}
