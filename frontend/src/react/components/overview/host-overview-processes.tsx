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
    <section className="overview-processes" aria-label="进程">
      <div className="overview-section-heading">
        <h2>{isReady ? <button className="local-summary-trigger" type="button" aria-label="全部进程" onClick={onOpenAll}>{title}</button> : title}</h2>
      </div>
      {phase === "loading" ? <p className="text-sm text-muted" role="status">采集中</p> : null}
      {phase === "error" ? <p className="text-sm text-muted" role="status">进程暂时读不到</p> : null}
      {isReady && rows.length === 0 ? <p className="text-sm text-muted" role="status">没有进程</p> : null}
      {isReady && rows.length > 0 ? (
        <table className="w-full table-fixed border-collapse text-left text-sm">
          <thead className="text-xs font-semibold text-muted">
            <tr className="h-table-head border-b border-line">
              <th className="w-[22%] px-3 font-semibold">名称</th>
              <th className="w-[16%] px-3 font-semibold">CPU</th>
              <th className="w-[16%] px-3 font-semibold">内存</th>
              <th className="px-3 font-semibold">命令</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 5).map((row) => {
              // 本机提供完整可执行路径，按空格拆命令会截断带空格的应用名。
              const name = row.exe?.split(/[/\\]/).pop() || processProgramName(row.cmd) || "—";
              const command = row.cmd.trim() || "—";
              return (
                <tr key={row.pid} className="h-table-row border-b border-line">
                  <td className="max-w-0 px-3">
                    <span className="block truncate" data-tip={name === "—" ? undefined : name} data-tip-overflow="">{name}</span>
                  </td>
                  <td className="px-3 font-mono tabular-nums">{Number.isFinite(row.cpu) ? `${row.cpu.toFixed(1)}%` : "—"}</td>
                  <td className="px-3 font-mono tabular-nums">{Number.isFinite(row.rss) ? formatBytes(row.rss) : "—"}</td>
                  <td className="max-w-0 px-3">
                    <span className="block truncate" data-tip={command === "—" ? undefined : command} data-tip-overflow="">{command}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}
