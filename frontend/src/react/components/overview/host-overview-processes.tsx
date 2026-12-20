import { cn } from "@/react/lib/utils";
import { overviewLayout } from "@/react/components/overview/overview-layout";
import { Button } from "@/react/components/ui/button";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/react/components/ui/table";
import { Activity } from "lucide-react";
import { formatBytes } from "@/utils/format";

export type OverviewProcessRow = {
  pid: number;
  cpu: number;
  rss: number;
  cmd: string;
  exe?: string;
};

/** 本机应用扫描结果压成概览进程行；同 PID 只留一条。 */
export function localAppsOverviewProcesses(
  apps: { procs?: { pid: number; cpu?: number; rss?: number; cmd?: string; args?: string[] | null; exe?: string }[] | null }[] | null | undefined,
): OverviewProcessRow[] {
  const rows: OverviewProcessRow[] = [];
  const seen = new Set<number>();
  for (const app of apps || []) {
    for (const proc of app.procs || []) {
      if (!proc.pid || seen.has(proc.pid)) continue;
      seen.add(proc.pid);
      rows.push({
        pid: proc.pid,
        cpu: proc.cpu || 0,
        rss: proc.rss || 0,
        exe: proc.exe || proc.args?.[0],
        cmd: proc.cmd || (proc.args || []).join(" ") || proc.exe || "",
      });
    }
  }
  return rows;
}

/** 命令第一个词去掉目录，作为名称。内核线程 [kworker/…] 取括号里的程序名。没有命令时为空。 */
export function processProgramName(cmd: string): string {
  const token = cmd.trim().split(/\s+/)[0] || "";
  if (!token) return "";
  const kernel = token.match(/^\[([^/\]]+)/);
  if (kernel) return kernel[1];
  return token.split(/[/\\]/).pop() || "";
}

export function HostOverviewProcesses({ phase, rows, onOpenAll }: {
  phase: "loading" | "error" | "ready";
  rows: OverviewProcessRow[];
  onOpenAll: () => void;
}) {
  const isReady = phase === "ready";
  const title = <><Activity size={19} aria-hidden />进程</>;
  return (
    <section className="overview-processes @max-[311px]/local-summary:overflow-x-auto" aria-label="进程">
      <div className={overviewLayout.sectionHeading}>
        <h2>{isReady ? <Button variant="plain" className={overviewLayout.trigger} aria-label="全部进程" onClick={onOpenAll}>{title}</Button> : title}</h2>
      </div>
      {phase === "loading" ? <p className="text-sm text-muted" role="status">采集中</p> : null}
      {phase === "error" ? <p className="text-sm text-muted" role="status">进程暂时读不到</p> : null}
      {isReady && rows.length === 0 ? <p className="text-sm text-muted" role="status">没有进程</p> : null}
      {isReady && rows.length > 0 ? (
        <Table className={cn(
          "table-fixed @max-[311px]/local-summary:min-w-[310px]",
          "[&_:is(th,td):is(:nth-child(2),:nth-child(3))]:text-right [&_:is(th,td):is(:nth-child(2),:nth-child(3))]:whitespace-nowrap",
          "@max-[601px]/local-summary:[&_:is(th,td)]:px-[5px] @max-[601px]/local-summary:[&_:is(th,td)]:text-[12px]",
        )}>
          <TableHeader className="bg-[color:var(--color-panel,var(--color-sidebar))] text-[13px] font-semibold leading-[calc(1/.75)] text-muted">
            <TableRow className="h-table-head border-b border-line">
              <TableHead className="w-[22%] px-3 font-semibold">名称</TableHead>
              <TableHead className="w-[16%] px-3 font-semibold @max-[601px]/local-summary:w-[70px]">CPU</TableHead>
              <TableHead className="w-[16%] px-3 font-semibold @max-[601px]/local-summary:w-[82px]">内存</TableHead>
              <TableHead className="px-3 font-semibold">命令</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(0, 5).map((row) => {
              // 本机提供完整可执行路径，按空格拆命令会截断带空格的应用名。
              const name = row.exe?.split(/[/\\]/).pop() || processProgramName(row.cmd) || "—";
              const command = row.cmd.trim() || "—";
              return (
                <TableRow key={row.pid} className="h-[42px] border-b border-line [&_td:last-child]:font-mono [&_td:last-child]:text-[13px] [&_td:last-child]:leading-[normal] [&_td:last-child]:text-muted">
                  <TableCell className="max-w-0 px-3">
                    <span className="block truncate" data-tip={name === "—" ? undefined : name} data-tip-overflow="">{name}</span>
                  </TableCell>
                  <TableCell className="px-3 font-mono tabular-nums">{Number.isFinite(row.cpu) ? `${row.cpu.toFixed(1)}%` : "—"}</TableCell>
                  <TableCell className="px-3 font-mono tabular-nums">{Number.isFinite(row.rss) ? formatBytes(row.rss) : "—"}</TableCell>
                  <TableCell className="max-w-0 px-3">
                    <span className="block truncate" data-tip={command === "—" ? undefined : command} data-tip-overflow="">{command}</span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      ) : null}
    </section>
  );
}
