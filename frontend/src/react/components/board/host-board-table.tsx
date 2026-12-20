import { cn } from "@/react/lib/utils";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/react/components/ui/table";
import type { BoardHostBrief } from "@/api/board-http";
import { BoardAppList } from "./board-app-list";
import { boardNumber, BoardHostIdentity, BoardTrendButton, BoardUsageCell } from "./board-host-fields";
import { isCpuAlert, isDiskFull, isLoadAlert, isMemAlert, summarizeDisks } from "@/utils/alerts";
import type { BoardHostCard } from "@/utils/boardModel";
import { formatBytes, formatMemCapacity } from "@/utils/format";

export type BoardHostsProps = {
  hosts: BoardHostBrief[]; cards: Record<string, BoardHostCard>;
  selectedHost: string; now: number; onSelect: (name: string) => void; onApps: (name: string) => void;
};

const tableLayout = cn(
  "board-table w-full table-fixed border-separate border-spacing-0 bg-surface",
  "[&_:is(td,th)]:border-b [&_:is(td,th)]:border-line",
  "[&_:is(td,th)]:px-[calc(16px*var(--board-scale))] [&_:is(td,th)]:py-[calc(8px*var(--board-scale))]",
  "[&_:is(td,th)]:text-left [&_:is(td,th)]:align-middle",
);

export function HostBoardTable({ hosts, cards, selectedHost, now, onSelect, onApps }: BoardHostsProps) {
  return <Table variant="unstyled" className={tableLayout} aria-label="主机实时总览">
    <colgroup>
      <col className="board-table__host-col w-[21%]" /><col className="board-table__cpu-col w-[11%]" />
      <col className="board-table__memory-col w-[13%]" /><col className="board-table__load-col w-[9%]" />
      <col className="board-table__disk-col w-[13%]" /><col className="board-table__apps-col w-[27%]" /><col className="board-table__trend-col w-[6%]" />
    </colgroup>
    <TableHeader className="[&_th]:sticky [&_th]:top-0 [&_th]:z-1 [&_th]:box-border [&_th]:h-(--board-head) [&_th]:bg-surface [&_th]:text-[length:calc(16px*var(--board-scale))] [&_th]:font-semibold [&_th]:text-muted"><TableRow>
      <TableHead scope="col">主机</TableHead><TableHead scope="col">CPU</TableHead><TableHead scope="col">内存</TableHead>
      <TableHead scope="col">系统负载</TableHead><TableHead scope="col">磁盘</TableHead><TableHead scope="col">应用订阅</TableHead><TableHead scope="col">趋势</TableHead>
    </TableRow></TableHeader>
    <TableBody>{hosts.map((host) => {
      const card = cards[host.name] || { loading: true };
      const ov = card.error ? null : card.overview;
      const disk = card.error ? null : summarizeDisks(card.disks);
      const selected = selectedHost === host.name;
      return <TableRow key={host.name} className={`h-(--board-row) last:[&>*]:border-b-0 ${selected ? "is-selected bg-item-selected" : "hover:bg-item-hover"}`} data-host={host.name}>
        <TableHead scope="row"><BoardHostIdentity host={host.name} card={card} now={now} selected={selected} onSelect={onSelect} /></TableHead>
        <TableCell><BoardUsageCell value={ov?.cpuPercent} alert={isCpuAlert(ov)} /></TableCell>
        <TableCell><BoardUsageCell value={ov?.memPercent} alert={isMemAlert(ov)}
          detail={ov ? `${formatBytes(ov.memUsed)} / ${formatMemCapacity(ov.memTotal)}` : undefined} /></TableCell>
        <TableCell><strong className={`${boardNumber}${isLoadAlert(ov) ? " is-danger" : ""}`}>{ov ? ov.load1.toFixed(2) : "—"}</strong>
          <span className="board-host__secondary truncate text-muted text-[length:calc(13px*var(--board-scale))] font-normal leading-[1.4] block mt-1">核均 {ov?.cpuCount ? (ov.load1 / ov.cpuCount).toFixed(2) : "—"}</span></TableCell>
        <TableCell><BoardUsageCell value={disk?.percent} alert={!card.error && isDiskFull(card.disks)}
          detail={disk ? `${formatBytes(disk.used)} / ${formatBytes(disk.total)}` : undefined} /></TableCell>
        <TableCell><BoardAppList host={host.name} items={card.appSubItems} loading={card.appSubLoading} onExpand={() => onApps(host.name)} /></TableCell>
        <TableCell><BoardTrendButton host={host.name} selected={selected} onSelect={onSelect} /></TableCell>
      </TableRow>;
    })}</TableBody>
  </Table>;
}
