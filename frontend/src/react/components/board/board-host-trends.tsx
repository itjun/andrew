import { memo, useEffect, useId, useMemo, useRef, useState } from "react";
import type { EChartsOption } from "echarts";
import { ChartHost, lineOption } from "@/react/components/monitor/charts";
import { Button } from "@/react/components/ui/button";
import { trendLineStyle, trendTooltip } from "@/react/lib/chart-style";
import { readThemeColor } from "@/react/lib/utils";
import { useThemeKey } from "@/react/lib/use-theme-mode";
import { usageBands, usageTone } from "@/react/lib/usage-tone";
import { boardHistorySeries, type BoardChartPoint, type BoardHistory } from "@/utils/boardHistory";
import type { BoardHostCard } from "@/utils/boardModel";
import { formatBytes, formatMemCapacity } from "@/utils/format";

const EMPTY_POINTS: BoardHistory["points"] = [];

function timeLabel(at: number, seconds = false): string {
  return new Date(at).toLocaleTimeString("zh-CN", {
    hour12: false, hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}),
  });
}

function trendOption(data: BoardChartPoint[], label: string, from: number, to: number, fontSize: number, compact: boolean): EChartsOption {
  const base = lineOption([], [{ name: label, data: [], bands: usageBands(100) }], { colorMode: "dark" });
  const muted = readThemeColor("--color-muted", "", "dark");
  const line = readThemeColor("--color-line", "", "dark");
  return {
    ...base,
    animation: false,
    // 自动更新的大屏不捕获滚轮；窄窗口滚动时也不会意外缩放时间窗。
    dataZoom: [],
    grid: { left: compact ? 0 : 8, right: fontSize * 2, top: compact ? Math.ceil(fontSize / 2) + 2 : 16, bottom: compact ? 0 : 8, containLabel: true },
    tooltip: {
      ...trendTooltip("dark"),
      trigger: "axis", confine: true, renderMode: "richText",
      backgroundColor: readThemeColor("--color-surface", "", "dark"), borderColor: line,
      borderWidth: 1, shadowBlur: 0, padding: [8, 12],
      textStyle: { color: readThemeColor("--color-ink", "", "dark"), fontSize },
      axisPointer: { type: "line", lineStyle: { color: muted, type: "dashed" } },
      formatter: (params) => {
        const point = Array.isArray(params) ? params[0] : params;
        const values = Array.isArray(point?.value) ? point.value : [];
        const at = Number(values[0]);
        const value = values[1];
        return `${timeLabel(at, true)}\n${label}  ${typeof value === "number" ? `${value.toFixed(1)}%` : "缺少采样"}`;
      },
    },
    xAxis: {
      type: "time", min: from, max: to, splitNumber: compact ? 2 : 4,
      axisLabel: { color: muted, fontSize, hideOverlap: true, alignMinLabel: "left", alignMaxLabel: "right", formatter: (value: number) => timeLabel(value) },
      axisLine: { lineStyle: { color: line } }, axisTick: { show: false },
      splitLine: { show: false },
    },
    yAxis: {
      type: "value", min: 0, max: 100, interval: compact ? 50 : 25,
      axisLabel: { color: muted, fontSize, formatter: "{value}%" },
      splitLine: { lineStyle: { color: line, type: "dashed" } },
    },
    series: [{
      ...trendLineStyle({ mode: "dark", color: readThemeColor("--meter-ok", "", "dark"), values: data.map(p => p[1]), bands: usageBands(100) }),
      name: label, data,
      lineStyle: { width: Math.max(2.4, fontSize / 8), cap: "round", join: "round" },
    }],
  };
}

const TrendPanel = memo(function TrendPanel({ label, host, value, detail, data, from, to, emptyText, compact = false }: {
  label: string; host: string; value?: number; detail: string; data: BoardChartPoint[];
  from: number; to: number; emptyText: string;
  compact?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [fontSize, setFontSize] = useState(14);
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver(([entry]) => {
      const scale = Number.parseFloat(getComputedStyle(container).getPropertyValue("--board-scale")) || 1;
      setFontSize(compact ? Math.round(14 * scale) : Math.min(32, Math.max(14, Math.round(entry.contentRect.width / 60))));
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [compact]);
  const theme = useThemeKey();
  const option = useMemo(() => trendOption(data, label, from, to, fontSize, compact), [data, label, from, to, fontSize, compact, theme]);
  const hasData = data.some((p) => p[1] !== null);
  return (
    <section className={`board-trends__panel flex min-h-0 min-w-0 flex-col not-first:border-l not-first:border-line ${compact ? "first:pr-[calc(8px*var(--board-scale))] not-first:pl-[calc(8px*var(--board-scale))]" : "first:pr-6 not-first:pl-6 max-[601px]:first:pr-0 max-[601px]:not-first:border-0 max-[601px]:not-first:pl-0"}`} aria-label={`${host} ${label}`}>
      <div className="board-trends__readout">
        <span className={`board-trends__label text-muted ${compact ? "text-[length:calc(13px*var(--board-scale))]" : "text-[length:var(--board-text)]"}`}>{label}</span>
        {!compact ? <div className="board-trends__values flex items-baseline gap-6 flex-wrap mt-1 [&>span]:text-[length:var(--board-small)] [&>span]:text-muted [&_strong]:font-mono [&_strong]:text-[length:var(--board-readout)] [&_strong]:leading-[1.3] [&_strong]:font-semibold">
          <strong className={value !== undefined && usageTone(value) === "danger" ? "is-danger" : undefined}>
            {value !== undefined && Number.isFinite(value) ? `${value.toFixed(1)}%` : "—"}
          </strong>
          <span>{detail}</span>
        </div> : null}
      </div>
      <div ref={containerRef} className={`board-trends__plot flex-1 ${compact ? "min-h-0" : "mt-2 min-h-[120px] max-[601px]:min-h-[180px]"}`} role="img"
        aria-label={`${host} 最近一小时${label}曲线，${hasData ? "鼠标悬停查看采样时间与数值" : emptyText}`}>
        {hasData ? <ChartHost option={option} /> : <div className={`board-trends__empty flex h-full items-center justify-center text-muted ${compact ? "min-h-0 text-center text-[length:calc(13px*var(--board-scale))]" : "min-h-[120px] text-[length:var(--board-text)]"}`}>{emptyText}</div>}
      </div>
    </section>
  );
});

export const BoardHostTrends = memo(function BoardHostTrends({ host, card, history, onRetry, compact = false }: {
  host: string; card: BoardHostCard; history?: BoardHistory; onRetry: () => void;
  compact?: boolean;
}) {
  const titleId = useId();
  const points = history?.points || EMPTY_POINTS;
  const series = useMemo(() => boardHistorySeries(points, card.overview?.memTotal), [points, card.overview?.memTotal]);
  const ov = card.error ? null : card.overview;
  const from = history?.from || 0;
  const to = history?.to || 0;
  const emptyText = history?.loading || !history ? "正在读取历史采样…" : history.error ? "历史数据暂不可用" : "最近一小时暂无采样";
  return (
    <section className={`board-trends flex min-h-0 flex-1 flex-col ${compact ? "board-trends--compact" : "pt-4"}`} aria-labelledby={titleId} data-host={host}>
      {compact ? <h2 id={titleId} className="sr-only m-0 flex flex-wrap items-baseline gap-4 text-[24px] leading-[1.3] max-[601px]:text-[20px]">{host} · 近 1 小时趋势</h2> :
      <header className="board-trends__header flex items-center gap-6 pb-4 border-b border-line shrink-0 max-[601px]:flex-wrap max-[601px]:gap-2">
        <h2 id={titleId} className="m-0 flex flex-wrap items-baseline gap-4 text-[24px] leading-[1.3] max-[601px]:text-[20px]"><span>{host}</span><span className="board-trends__period text-[length:var(--board-text)]">近 1 小时趋势</span></h2>
        <span className="board-trends__freshness text-muted text-[length:var(--board-small)] ml-auto whitespace-nowrap max-[601px]:ml-0">
          {history?.loading ? "正在更新…" : history?.updatedAt ? `曲线更新 ${timeLabel(history.updatedAt, true)}` : "等待采样"}
        </span>
      </header>}
      {card.error || history?.error ? (
        <div className={`board-trends__notice flex items-center justify-between wrap-anywhere text-warn ${compact ? "gap-2 text-[length:calc(12px*var(--board-scale))] [&>span]:truncate [&_button]:shrink-0" : "gap-4 pt-2 text-[length:var(--board-small)]"}`} role="status">
          <span title={card.error || history?.error}>{compact ? (card.error ? "主机连接异常" : "历史更新失败") : card.error ? `主机连接异常：${card.error}` : `历史数据更新失败：${history?.error}`}
            {points.length ? "；下方保留最近一次成功采样" : ""}</span>
          {history?.error ? <Button size="sm" variant="ghost" onClick={onRetry} disabled={history.loading}>重试</Button> : null}
        </div>
      ) : null}
      <div className={`board-trends__charts grid min-h-0 flex-1 grid-cols-2 ${compact ? "" : "pt-4 max-[601px]:flex-none max-[601px]:grid-cols-[1fr] max-[601px]:gap-4"}`}>
        <TrendPanel compact={compact} host={host} label="CPU 使用率" value={ov?.cpuPercent}
          detail={ov?.cpuCount ? `${ov.cpuCount} 核` : "等待主机指标"}
          data={series.cpu} from={from} to={to} emptyText={emptyText} />
        <TrendPanel compact={compact} host={host} label="内存使用率" value={ov?.memPercent}
          detail={ov ? `${formatBytes(ov.memUsed)} / ${formatMemCapacity(ov.memTotal)}` : "等待主机指标"}
          data={series.mem} from={from} to={to}
          emptyText={points.length && !card.overview?.memTotal ? "等待主机内存总量" : emptyText} />
      </div>
    </section>
  );
});
