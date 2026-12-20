import { cn } from "@/react/lib/utils";
import type { BoardSummary } from "@/utils/boardModel";

const summaryItem = "board-summary__item flex items-baseline justify-center gap-4 flex-1 border-l border-line max-[1501px]:gap-2 max-[601px]:border-0 max-[601px]:justify-start [&>span]:text-muted [&_strong]:font-mono [&_strong]:text-[length:var(--board-number)] [&_strong]:leading-[1.2]";

export function BoardSummaryStrip({ summary }: { summary: BoardSummary }) {
  const appDetail = summary.appCritical ? `${summary.appCritical} 项异常`
    : summary.appUnknown ? `${summary.appUnknown} 项待确认`
    : summary.appTargets ? `${summary.appHealthy} / ${summary.appTargets} 正常` : "未配置";
  return (
    <section className={cn(
      "board-summary flex items-center min-h-16 shrink-0 gap-6",
      "max-[1501px]:min-h-13 max-[1501px]:gap-4 min-[2200px]:min-h-20 min-[3200px]:min-h-24",
      "max-[901px]:gap-3 max-[601px]:grid max-[601px]:grid-cols-[repeat(3,1fr)] max-[601px]:gap-2 max-[601px]:py-1 max-[601px]:px-0",
    )} aria-label="看板运行摘要">
      <div className={cn(
        "board-summary__online flex items-baseline gap-4 flex-[1.4] whitespace-nowrap",
        "max-[1501px]:gap-2 max-[901px]:flex-[1.5] max-[601px]:col-span-2 [&>span]:text-muted max-[901px]:[&>span]:text-[13px]",
        "[&_strong]:font-mono [&_strong]:text-[length:var(--board-readout)] [&_strong]:leading-none [&_strong]:whitespace-nowrap",
      )}>
        <strong>{summary.onlineHosts}<span> / {summary.totalHosts}</span></strong><span>主机在线</span>
      </div>
      <div className={summaryItem}><span>正常</span><strong className="health-healthy">{summary.healthyHosts}</strong></div>
      <div className={summaryItem}><span>注意</span><strong className="health-attention">{summary.attentionHosts}</strong></div>
      <div className={summaryItem}><span>严重</span><strong className="health-critical">{summary.criticalHosts}</strong></div>
      <div className={cn(
        "board-summary__apps flex justify-end items-baseline gap-2 flex-[1.5] text-[length:var(--board-small)]",
        "max-[901px]:flex-col max-[901px]:gap-0 max-[901px]:items-end",
        "max-[601px]:col-start-3 max-[601px]:[grid-row:1] max-[601px]:text-[12px] [&>span:first-child]:text-muted",
      )}><span>应用订阅</span><span className={summary.appCritical ? "health-critical" : summary.appUnknown ? "health-attention" : undefined}>{appDetail}</span></div>
    </section>
  );
}
