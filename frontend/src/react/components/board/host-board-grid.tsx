import { Card } from "@/react/components/ui/card";
import { BoardAppList } from "./board-app-list";
import { boardNumber, BoardHostIdentity, BoardTrendButton, BoardUsageCell } from "./board-host-fields";
import type { BoardHostsProps } from "./host-board-table";
import { BoardHostTrends } from "./board-host-trends";
import type { BoardHistory } from "@/utils/boardHistory";
import { isCpuAlert, isDiskFull, isLoadAlert, isMemAlert, summarizeDisks } from "@/utils/alerts";

const metricLabel = "board-rack__label text-muted text-[length:calc(13px*var(--board-scale))] whitespace-nowrap min-[1501px]:text-[length:calc(14px*var(--board-scale))] block leading-[calc(16px*var(--board-scale))]";

export function HostBoardGrid({ hosts, cards, selectedHost, now, onSelect, onApps, histories, onRetry }: BoardHostsProps & {
  histories?: Record<string, BoardHistory>; onRetry: (host: string) => void;
}) {
  return <div className="board-rack grid grid-cols-[repeat(var(--board-columns),minmax(0,1fr))] gap-(--board-grid-gap) items-stretch" role="list" aria-label="主机实时总览">
    {hosts.map((host) => {
      const card = cards[host.name] || { loading: true };
      const ov = card.error ? null : card.overview;
      const disk = card.error ? null : summarizeDisks(card.disks);
      const selected = selectedHost === host.name;
      return <Card variant="plain" asChild key={host.name}>
        <section className={`board-rack__host box-border flex h-(--board-card-height) min-w-0 flex-col rounded-control p-[calc(12px*var(--board-scale))] ${histories ? "justify-start [container:board-host_/_size]" : "justify-between"} ${selected ? "is-selected bg-item-selected" : "bg-surface hover:bg-item-hover"}`} data-host={host.name} role="listitem" aria-label={host.name}>
          <header className="board-rack__header flex items-center justify-between gap-2 min-w-0 min-h-[calc(28px*var(--board-scale))]">
            <BoardHostIdentity host={host.name} card={card} now={now} selected={selected} onSelect={onSelect} />
            <BoardTrendButton host={host.name} selected={selected} onSelect={onSelect} />
          </header>
          <div className="board-rack__metrics grid shrink-0 grid-cols-4 gap-[calc(12px*var(--board-scale))] border-y border-line py-[calc(6px*var(--board-scale))] my-[calc(2px*var(--board-scale))] *:min-w-0">
            <div><span className={metricLabel}>CPU</span><BoardUsageCell value={ov?.cpuPercent} alert={isCpuAlert(ov)} /></div>
            <div><span className={metricLabel}>内存</span><BoardUsageCell value={ov?.memPercent} alert={isMemAlert(ov)} /></div>
            <div><span className={metricLabel}>磁盘</span><BoardUsageCell value={disk?.percent} alert={!card.error && isDiskFull(card.disks)} /></div>
            <div><span className={metricLabel}>负载</span><strong className={`${boardNumber}${isLoadAlert(ov) ? " is-danger" : ""}`}>{ov ? ov.load1.toFixed(2) : "—"}</strong></div>
          </div>
          <div className="board-rack__apps flex items-baseline gap-[calc(10px*var(--board-scale))] h-[calc(48px*var(--board-scale))] shrink-0 [&>.board-app-list]:min-w-0 [&>.board-app-list]:flex-1"><span className="board-rack__label text-muted text-[length:calc(13px*var(--board-scale))] whitespace-nowrap min-[1501px]:text-[length:calc(14px*var(--board-scale))] shrink-0 leading-[calc(22px*var(--board-scale))] max-[601px]:hidden">应用订阅</span>
            <BoardAppList host={host.name} items={card.appSubItems} loading={card.appSubLoading} onExpand={() => onApps(host.name)} />
          </div>
          {histories ? <BoardHostTrends compact host={host.name} card={card} history={histories[host.name]}
            onRetry={() => onRetry(host.name)} /> : null}
        </section>
      </Card>;
    })}
  </div>;
}
