import { cn } from "@/react/lib/utils";
import { overviewLayout } from "@/react/components/overview/overview-layout";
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

// 宽屏一排六项。窄屏按概览区可用宽度逐级换行。
const systemInfo = cn(
  "overview-system-info", overviewLayout.panel, overviewLayout.facts,
  "grid grid-flow-col grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)_auto] grid-rows-[repeat(2,auto)]",
  "gap-x-[clamp(18px,3.1cqw,56px)] gap-y-[13px]",
  "@min-[1100px]/local-summary:grid-cols-[1.12fr_1.38fr_1.21fr_.78fr_1.36fr_1.14fr]",
  "@min-[1100px]/local-summary:grid-rows-[auto] @min-[1100px]/local-summary:gap-6",
  "@max-[800px]/local-summary:grid-flow-row @max-[800px]/local-summary:grid-cols-2 @max-[800px]/local-summary:gap-x-5",
  "@max-[475px]/local-summary:grid-cols-[1fr] @max-[475px]/local-summary:gap-2.5",
  "@max-[475px]/local-summary:[&_dt]:shrink-0 @max-[475px]/local-summary:[&_dd]:text-right",
);

const fact = cn(
  "grid min-w-0 grid-cols-[40px_minmax(0,1fr)] items-baseline gap-2.5 nth-last-[-n+2]:grid-cols-[65px_minmax(0,1fr)]",
  "@min-[1100px]/local-summary:flex @min-[1100px]/local-summary:flex-col",
  "@min-[1100px]/local-summary:items-stretch @min-[1100px]/local-summary:gap-[5px]",
  "@max-[800px]/local-summary:grid-cols-[65px_minmax(0,1fr)] @max-[800px]/local-summary:nth-2:[grid-area:2/1]",
  "@max-[641px]/local-summary:flex @max-[641px]/local-summary:flex-col",
  "@max-[641px]/local-summary:items-stretch @max-[641px]/local-summary:gap-0.5",
  "@max-[475px]/local-summary:flex-row @max-[475px]/local-summary:items-baseline",
  "@max-[475px]/local-summary:justify-between @max-[475px]/local-summary:gap-3",
);

export function OverviewSystemInfo({ data, osText = data?.osRelease, ssh, sampledAt, isUnavailable }: {
  data?: { osRelease: string; cpuModel: string; kernel: string; arch: string; uptime: number };
  osText?: string;
  ssh?: string;
  sampledAt: number;
  isUnavailable: boolean;
}) {
  return (
    <dl className={systemInfo} aria-label="系统信息">
      <div className={fact}><dt>系统</dt><dd>{osText || "—"}</dd></div>
      {ssh !== undefined ? <div className={fact}><dt>SSH</dt><dd>{ssh}</dd></div> : <div className={fact}><dt>CPU</dt><dd>{data?.cpuModel || "—"}</dd></div>}
      <div className={fact}><dt>内核</dt><dd>{data?.kernel || "—"}</dd></div>
      <div className={fact}><dt>架构</dt><dd>{data?.arch || "—"}</dd></div>
      <div className={fact}><dt>已运行</dt><dd>{data ? formatDurationLong(data.uptime) : "—"}</dd></div>
      <div className={fact}><dt>{isUnavailable && sampledAt ? "上次采样" : "采样时间"}</dt><dd>{sampledAt ? new Date(sampledAt).toLocaleString("zh-CN", { hour12: false }) : "—"}</dd></div>
    </dl>
  );
}
