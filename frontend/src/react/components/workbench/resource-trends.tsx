import { cn } from "@/react/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { EChartsOption } from "echarts";
import { api, type agentcli, type monitor } from "@/api";
import { ChartHost, lineOption } from "@/react/components/monitor/charts";
import { Button } from "@/react/components/ui/button";
import { Select } from "@/react/components/ui/select";
import { DateRangePicker } from "@/react/components/ui/date-range-picker";
import { useThemeKey } from "@/react/lib/use-theme-mode";
import { trendLineStyle, trendTooltip } from "@/react/lib/chart-style";
import { readThemeColor } from "@/react/lib/utils";
import { usageBands } from "@/react/lib/usage-tone";
import { percentBands, resolveAlertBands } from "@/utils/alert-bands";
import { collectionState } from "@/utils/collectionState";
import { formatErr } from "@/utils/format";
import type { TrendMetric, TrendRange } from "./state";

type TrendHistoryPoint = { at: number; cpu: number | null; memUsed: number | null };
type TrendChartPoint = [number, number | null];

function nonNegative(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** 保留真实采样时间与峰值；缺测不能变成零，也不能按索引重造时间轴。 */
function normalizeTrendHistory(points: agentcli.RangeResponse["points"], from: number, to: number): TrendHistoryPoint[] {
  const byTime = new Map<number, TrendHistoryPoint>();
  for (const point of points || []) {
    const at = point.ts * 1000;
    if (!Number.isFinite(at) || at < from || at > to) continue;
    const cpu = nonNegative(point.cpuPercent);
    byTime.set(at, { at, cpu: cpu !== null && cpu <= 100 ? cpu : null, memUsed: nonNegative(point.memUsed) });
  }
  return [...byTime.values()].sort((a, b) => a.at - b.at);
}

/** 历史先返回时，overview 到达后直接按内存总量换算，无需重发历史请求。 */
function trendHistorySeries(points: TrendHistoryPoint[], memTotal?: number) {
  const cpu: TrendChartPoint[] = [];
  const mem: TrendChartPoint[] = [];
  const intervals = points.slice(1).map((p, i) => p.at - points[i].at).sort((a, b) => a - b);
  const cadence = intervals[Math.floor(intervals.length / 2)] || 5000;
  const gapLimit = Math.max(30_000, cadence * 3);
  const hasTotal = typeof memTotal === "number" && Number.isFinite(memTotal) && memTotal > 0;
  for (let i = 0; i < points.length; i++) {
    const point = points[i];
    const previous = points[i - 1];
    if (previous && point.at - previous.at > gapLimit) {
      // 断开离线区间，避免把没有采样的时间画成平稳运行。
      cpu.push([previous.at + cadence, null]);
      mem.push([previous.at + cadence, null]);
    }
    cpu.push([point.at, point.cpu]);
    const percent = hasTotal && point.memUsed !== null ? point.memUsed / memTotal * 100 : null;
    mem.push([point.at, percent !== null && percent <= 100 ? percent : null]);
  }
  return { cpu, mem };
}

export const timeText = (at: number) =>
  new Date(at).toLocaleTimeString("zh-CN", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
  });
const dateInput = (at: number) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${timeText(at)}`;
};
export function RangeControls({
  value,
  onChange,
  from,
  to,
}: {
  value: TrendRange;
  onChange: (value: TrendRange) => void;
  from: number;
  to: number;
}) {
  return (
    <div className="workbench-range flex items-center gap-3 flex-wrap">
      <Select
        aria-label="趋势时间范围"
        value={value.custom ? "custom" : String(value.minutes)}
        options={[
          { value: "30", label: "近 30 分钟" },
          { value: "60", label: "近 1 小时" },
          { value: "360", label: "近 6 小时" },
          { value: "custom", label: "自定义时间" },
        ]}
        onChange={(v) =>
          onChange(
            v === "custom"
              ? {
                  minutes: value.minutes,
                  custom: [dateInput(from), dateInput(to)],
                }
              : { minutes: Number(v) },
          )
        }
      />
      {value.custom ? (
        <DateRangePicker
          value={value.custom}
          onChange={(custom) => onChange({ ...value, custom })}
        />
      ) : (
        <span className="text-xs text-muted">
          {new Date(from).toLocaleDateString("zh-CN")} {timeText(from)} —{" "}
          {timeText(to)}
        </span>
      )}
    </div>
  );
}
function chartOption(
  data: TrendChartPoint[],
  label: string,
  from: number,
  to: number,
  host?: string,
): EChartsOption {
  const color = (name: string) => readThemeColor(name, "");
  const pct = percentBands(resolveAlertBands(host));
  const bands = usageBands(100, pct);
  return {
    ...lineOption([], [{ name: label, data: [], bands }]),
    animation: false,
    dataZoom: [],
    grid: { left: 42, right: 20, top: 20, bottom: 30 },
    tooltip: {
      ...trendTooltip(),
      trigger: "axis",
      confine: true,
      renderMode: "richText",
      backgroundColor: color("--color-surface"),
      borderColor: color("--color-line"),
      shadowBlur: 0,
      textStyle: { color: color("--color-ink"), fontSize: 12 },
      formatter: (params) => {
        const p = Array.isArray(params) ? params[0] : params;
        const v = Array.isArray(p?.value) ? p.value : [];
        return `${timeText(Number(v[0]))}\n${label} ${typeof v[1] === "number" ? v[1].toFixed(1) + "%" : "缺少采样"}`;
      },
    },
    xAxis: {
      type: "time",
      min: from,
      max: to,
      splitNumber: 3,
      axisLabel: {
        color: color("--color-muted"),
        fontSize: 12,
        hideOverlap: true,
        alignMinLabel: "left",
        alignMaxLabel: "right",
        formatter: (v: number) => timeText(v),
      },
      axisLine: { lineStyle: { color: color("--color-line") } },
      axisTick: { show: false },
    },
    yAxis: {
      min: 0,
      max: 100,
      interval: 50,
      axisLabel: {
        color: color("--color-muted"),
        fontSize: 12,
        formatter: "{value}%",
      },
      splitLine: {
        lineStyle: { color: color("--color-line"), type: "dashed" },
      },
    },
    series: [
      {
        ...trendLineStyle({ color: color("--meter-ok"), values: data.map(p => p[1]), bands }),
        name: label,
        data,
        connectNulls: false,
        markLine: data.some((p) => p[1] !== null && p[1] >= pct.danger)
          ? {
              silent: true,
              symbol: "none",
              label: {
                formatter: `${pct.danger}%`,
                position: "insideStartTop",
                color: color("--color-danger"),
              },
              lineStyle: { color: color("--color-danger"), type: "dashed" },
              data: [{ yAxis: pct.danger }],
            }
          : undefined,
      },
    ],
  };
}
export function ResourceTrends({
  host,
  overview,
  from,
  to,
  primary,
  currentAvailable = true,
  onOpen,
}: {
  host: string;
  overview?: monitor.Overview | null;
  from: number;
  to: number;
  primary?: TrendMetric;
  currentAvailable?: boolean;
  onOpen?: (metric: TrendMetric) => void;
}) {
  const theme = useThemeKey();
  const history = useQuery({
    queryKey: ["workbench-history", host, from, to],
    queryFn: () =>
      api.agentRange(
        host,
        Math.floor(from / 1000),
        Math.floor(to / 1000),
        "auto",
      ),
    enabled: Number.isFinite(from) && Number.isFinite(to) && from < to,
    staleTime: 15000,
    gcTime: 60000,
    retry: 1,
    placeholderData: (previous, query) =>
      query?.queryKey[1] === host &&
      Number(query.queryKey[3]) - Number(query.queryKey[2]) === to - from
        ? previous
        : undefined,
  });
  const series = useMemo(
    () =>
      trendHistorySeries(
        normalizeTrendHistory(history.data?.points || [], from, to),
        overview?.memTotal,
      ),
    [history.data, from, to, overview?.memTotal],
  );
  const options = useMemo(
    () => ({
      cpu: chartOption(series.cpu, "CPU", from, to, host),
      mem: chartOption(series.mem, "内存", from, to, host),
    }),
    [series, from, to, theme, host],
  );
  const metrics: TrendMetric[] = ["cpu", "mem"];
  const hasHistory = metrics.some(metric => series[metric].some(p => p[1] !== null));
  const historyState = collectionState(history);
  return (
    <div className={cn(
      "resource-trends grid grid-cols-2 [&>section]:min-w-0 [&>section+section]:border-l [&>section+section]:border-line",
      onOpen ? "is-group gap-4 [&>section+section]:pl-4" : "gap-6 border-b border-line pb-4 [&>section+section]:pl-5",
      !hasHistory && "is-empty gap-y-2",
    )}>
      {historyState.unavailable || !hasHistory ? (
        <div className="resource-trends__notice col-span-full flex items-center gap-2 text-[12px] text-muted" role="status">
          <span title={history.error ? formatErr(history.error) : undefined}>
            {historyState.unavailable ? hasHistory ? "历史数据更新失败，保留上次曲线" : "历史数据暂不可用" : history.isPending ? "正在读取历史采样…" : "所选时段暂无采样"}
          </span>
          {historyState.unavailable && <Button size="sm" variant="ghost" disabled={history.isFetching} onClick={() => void history.refetch()}>{history.isFetching ? "重试中" : "重试"}</Button>}
        </div>
      ) : null}
      {metrics.map((metric) => {
        const label = metric === "cpu" ? "CPU" : "内存";
        const value = !currentAvailable
          ? undefined
          : metric === "cpu"
            ? overview?.cpuPercent
            : overview?.memPercent;
        return (
          <section key={metric} aria-label={`${host} ${label}趋势`} className={primary === metric ? "is-focused" : undefined}>
            <div className="resource-trends__label flex gap-3 items-center text-[14px] h-7">
              <span>{label}</span>
              {primary === metric && <span className="resource-trends__focus text-[11px] text-info bg-accent-soft rounded-control py-0.5 px-1.5" title="从分组曲线进入时选中的指标">来自分组选择</span>}
              {onOpen && (
                <strong className="text-[20px] font-semibold">{value == null ? "—" : `${value.toFixed(1)}%`}</strong>
              )}
            </div>
            <div
              className={cn("resource-trends__plot min-w-0 overflow-hidden", !hasHistory ? "h-6" : onOpen ? "h-35" : "h-47.5", onOpen && "cursor-pointer focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2")}
              role={onOpen ? "button" : "img"}
              aria-label={`${host} ${label}曲线`}
              tabIndex={onOpen ? 0 : undefined}
              onClick={() => onOpen?.(metric)}
              onKeyDown={(e) => {
                if (onOpen && ["Enter", " "].includes(e.key)) {
                  e.preventDefault();
                  onOpen(metric);
                }
              }}
            >
              {series[metric].some((p) => p[1] !== null) ? (
                <ChartHost option={options[metric]} />
              ) : (
                <div className="resource-trends__empty h-full grid place-items-center text-[12px] text-muted">
                  {hasHistory ? metric === "mem" && !overview?.memTotal ? "缺少内存容量，无法换算占比" : "该指标暂无采样" : null}
                </div>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
