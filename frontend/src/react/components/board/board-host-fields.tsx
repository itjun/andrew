import { cn } from "@/react/lib/utils";
import { ChartNoAxesColumnIncreasing } from "lucide-react";
import { Button } from "@/react/components/ui/button";
import { Meter } from "@/react/components/ui/meter";
import { boardHealthOf, type BoardHostCard, type BoardHealth } from "@/utils/boardModel";

export const boardNumber = "board-host__number font-mono text-[length:calc(23px*var(--board-scale))] leading-[1.3] font-semibold tabular-nums in-[.board-rack]:block in-[.board-rack]:text-[length:calc(20px*var(--board-scale))] in-[.board-rack]:leading-[calc(26px*var(--board-scale))]";

const HEALTH_LABEL: Record<BoardHealth, string> = {
  healthy: "正常", attention: "注意", critical: "严重", unknown: "待采集",
};

const identityLayout = cn(
  "board-host__identity flex items-center flex-wrap gap-y-[calc(4px*var(--board-scale))] gap-x-[calc(12px*var(--board-scale))] min-w-0",
  "in-[.board-table]:grid in-[.board-table]:grid-cols-[minmax(0,1fr)_auto]",
  "in-[.board-rack]:flex-1 in-[.board-rack]:flex-nowrap in-[.board-rack]:gap-[calc(8px*var(--board-scale))]",
);

const hostName = cn(
  "board-host__name min-w-0 cursor-pointer appearance-none truncate border-0 bg-transparent p-0 text-left",
  "font-sans text-[length:calc(18px*var(--board-scale))] leading-[1.5] font-semibold text-ink normal-nums",
  "focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-accent",
  "min-[1501px]:text-[length:calc(22px*var(--board-scale))] in-[.board-rack]:flex-initial",
);

const coreCount = cn(
  "board-host__cores text-muted text-[length:calc(13px*var(--board-scale))] font-normal leading-[1.4]",
  "min-[1501px]:text-[length:calc(14px*var(--board-scale))] in-[.board-table]:col-span-full",
  "in-[.board-rack]:ml-auto in-[.board-rack]:whitespace-nowrap max-[601px]:in-[.board-rack]:hidden",
);

const trendButton = cn(
  "board-host__trend text-accent gap-1.5 p-0 text-[length:calc(14px*var(--board-scale))] leading-(--text-xs--line-height) shrink-0",
  "in-[.board-table]:h-auto in-[.board-table]:flex-wrap",
  "[&_svg]:size-[calc(18px*var(--board-scale))] max-[1501px]:in-[.board-rack]:[&_span]:hidden",
);

export function BoardHostIdentity({ host, card, now, selected, onSelect }: {
  host: string; card: BoardHostCard; now: number; selected: boolean; onSelect: (host: string) => void;
}) {
  const health = boardHealthOf(card, now);
  const ov = card.error ? null : card.overview;
  return <div className={identityLayout}>
    <Button variant="unstyled" className={hostName} onClick={() => onSelect(host)}
      title={host} aria-label={`查看 ${host} 的监控曲线`} aria-haspopup="dialog" aria-expanded={selected}>
      {host}
    </Button>
    <span className={`board-host__status inline-flex items-center gap-1.5 whitespace-nowrap text-[length:calc(13px*var(--board-scale))] font-normal min-[1501px]:text-[length:calc(14px*var(--board-scale))] health-${health}`} title={card.error || undefined}>
      <span className="board-host__dot size-2 rounded-tag bg-current shrink-0" aria-hidden="true" />{card.error ? "连接异常" : HEALTH_LABEL[health]}
    </span>
    <span className={coreCount}>{ov?.cpuCount ? `${ov.cpuCount} 核` : card.loading ? "正在采集" : "—"}</span>
  </div>;
}

export function BoardTrendButton({ host, selected, onSelect }: {
  host: string; selected: boolean; onSelect: (host: string) => void;
}) {
  return <Button variant="ghost" size="sm" className={trendButton} onClick={() => onSelect(host)}
    aria-label={`展开 ${host} 的趋势`} aria-haspopup="dialog" aria-expanded={selected}>
    <ChartNoAxesColumnIncreasing size={18} strokeWidth={1.5} /><span>趋势</span>
  </Button>;
}

export function BoardUsageCell({ value, detail, alert }: { value?: number; detail?: string; alert?: boolean }) {
  const known = typeof value === "number" && Number.isFinite(value);
  return <>
    <div className="board-host__usage flex flex-wrap justify-between items-center gap-y-1 gap-x-3 in-[.board-rack]:flex-col in-[.board-rack]:items-stretch in-[.board-rack]:gap-[calc(3px*var(--board-scale))]">
      <strong className={alert ? `${boardNumber} is-danger` : boardNumber}>{known ? `${value.toFixed(1)}%` : "—"}</strong>
      <Meter className="min-w-[62px] max-w-[100px] flex-[1_0_62px] in-[.board-rack]:m-0 in-[.board-rack]:flex in-[.board-rack]:h-[calc(6px*var(--board-scale))] in-[.board-rack]:min-w-0 in-[.board-rack]:max-w-full in-[.board-rack]:flex-none [&_.meter-track]:flex-1" value={value} showValue={false} tone={alert ? "danger" : "auto"} />
    </div>
    {detail ? <span className="board-host__secondary truncate text-muted text-[length:calc(13px*var(--board-scale))] font-normal leading-[1.4] block mt-1">{detail}</span> : null}
  </>;
}
