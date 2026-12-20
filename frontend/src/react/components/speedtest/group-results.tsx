import type { ReactNode } from "react";
import type { speedtest } from "@/api";
import { TrendDirectionSwatch } from "@/react/components/monitor/charts";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/react/components/ui/table";
import { Badge } from "@/react/components/ui/badge";
import { cn } from "@/react/lib/utils";
import { RELATION_LABEL, formatBps, formatMs } from "./format";
import { LiveChart, StatStrip } from "./live-chart";
import { evaluate } from "./verdict";
import { GRADE_TEXT as GRADE_CELL_TEXT, GradeTag, VerdictPanel } from "./verdict-panel";

const PAIR_STATUS: Record<string, { label: string; tone: "neutral" | "ok" | "warn" | "danger" | "accent" }> = {
  pending: { label: "等待", tone: "neutral" },
  probe: { label: "探测", tone: "accent" },
  running: { label: "测速中", tone: "accent" },
  done: { label: "完成", tone: "ok" },
  failed: { label: "失败", tone: "danger" },
  stopped: { label: "已停止", tone: "neutral" },
  nolan: { label: "内网不通", tone: "warn" },
};

export function PairStatusTag({ status }: { status: string }) {
  const s = PAIR_STATUS[status] || { label: status, tone: "neutral" as const };
  return <Badge variant={s.tone}>{s.label}</Badge>;
}

function pairVerdict(p: speedtest.PairResult, protocol: string, params?: speedtest.Params | null) {
  return p.status === "done" ? evaluate({ summary: p.summary, protocol, path: p.path, params }) : null;
}

function pathText(p?: speedtest.Candidate | null) {
  if (!p) return "—";
  return `${RELATION_LABEL[p.relation] || p.relation} ${p.target.ip}`;
}

/** 星型：中心机与每台主机一行，双向吞吐 */
export function StarTable({
  pairs,
  protocol,
  params,
  activeIndex,
  onPick,
}: {
  pairs: speedtest.PairResult[];
  protocol: string;
  params?: speedtest.Params | null;
  activeIndex: number;
  onPick: (index: number) => void;
}) {
  const udp = protocol === "udp";
  const head = ["主机", "状态", "评价", "路径", "中心→主机", "主机→中心", "RTT", udp ? "抖动 / 丢包" : "重传", "说明"];
  return (
    <div className="surface-float overflow-auto">
      <Table>
        <TableHeader className="sticky top-0 z-[1] bg-surface text-xs font-semibold text-muted">
          <TableRow className="h-table-head border-b border-line">
            {head.map((h, i) => (
              <TableHead key={h} className={cn("px-3 font-semibold", i >= 4 && i <= 7 && "text-right")}>
                {h === "中心→主机" ? (
                  <span className="inline-flex items-center gap-1.5">
                    <TrendDirectionSwatch direction="write" />
                    {h}
                  </span>
                ) : h === "主机→中心" ? (
                  <span className="inline-flex items-center gap-1.5">
                    <TrendDirectionSwatch direction="read" />
                    {h}
                  </span>
                ) : (
                  h
                )}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {pairs.map((p, i) => {
            const s = p.summary;
            return (
              <TableRow
                key={`${p.a}-${p.b}`}
                onClick={() => onPick(i)}
                className={cn(
                  "h-table-row cursor-pointer border-b border-line",
                  i === activeIndex ? "bg-item-selected" : "hover:bg-item-hover",
                )}
              >
                <TableCell className="max-w-[200px] truncate px-3 text-ink">{p.b}</TableCell>
                <TableCell className="px-3">
                  <PairStatusTag status={p.status} />
                </TableCell>
                <TableCell className="px-3">
                  <GradeTag verdict={pairVerdict(p, protocol, params)} />
                </TableCell>
                <TableCell className="max-w-[220px] truncate px-3 font-mono text-xs">{pathText(p.path)}</TableCell>
                <TableCell className="px-3 text-right tabular-nums">{formatBps(s?.ab)}</TableCell>
                <TableCell className="px-3 text-right tabular-nums">{formatBps(s?.ba)}</TableCell>
                <TableCell className="px-3 text-right tabular-nums">{formatMs(s?.rttMs || p.path?.rttMs)}</TableCell>
                <TableCell className="px-3 text-right tabular-nums">
                  {s ? (udp ? `${formatMs(s.jitterMs)} / ${s.lostPct.toFixed(2)}%` : String(s.retransmits)) : "—"}
                </TableCell>
                <TableCell className="max-w-[320px] truncate px-3 text-xs text-muted" title={p.reason}>
                  {p.reason || ""}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

/**
 * 矩阵：行是发送方、列是接收方，格内为 A→B 平均吞吐。
 * 热度只用三档已有 token：raised / accent-tint / accent-soft + accent 字。
 */
export function MatrixGrid({
  hosts,
  pairs,
  protocol,
  params,
  activeIndex,
  onPick,
}: {
  hosts: string[];
  pairs: speedtest.PairResult[];
  protocol: string;
  params?: speedtest.Params | null;
  activeIndex: number;
  onPick: (index: number) => void;
}) {
  const index = new Map<string, number>();
  pairs.forEach((p, i) => index.set(`${p.a}\u0000${p.b}`, i));
  const max = pairs.reduce((m, p) => Math.max(m, p.summary?.ab || 0), 0);

  function tier(v: number) {
    if (!v || !max) return "bg-raised text-muted";
    const r = v / max;
    if (r >= 0.75) return "bg-heat-high text-ink font-semibold";
    if (r >= 0.4) return "bg-heat-mid text-ink";
    return "bg-heat-low text-ink";
  }

  return (
    <div className="overflow-auto">
      <Table variant="unstyled" className="border-separate border-spacing-1 text-sm">
        <TableHeader>
          <TableRow>
            <TableHead className="px-2 text-left text-xs font-semibold text-muted">发送 ＼ 接收</TableHead>
            {hosts.map((h) => (
              <TableHead key={h} className="max-w-[140px] truncate px-2 text-xs font-semibold text-muted" title={h}>
                {h}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {hosts.map((a) => (
            <TableRow key={a}>
              <TableHead className="max-w-[160px] truncate px-2 text-left text-xs font-semibold text-muted" title={a}>
                {a}
              </TableHead>
              {hosts.map((b) => {
                if (a === b) {
                  return <TableCell key={b} className="h-12 min-w-[112px] rounded-control bg-canvas" aria-hidden />;
                }
                const i = index.get(`${a}\u0000${b}`);
                const p = i === undefined ? undefined : pairs[i];
                const v = p?.summary?.ab || 0;
                let body: ReactNode = "—";
                const verdict = p ? pairVerdict(p, protocol, params) : null;
                if (p?.status === "done") {
                  body = (
                    <span className="flex flex-col items-center gap-0.5">
                      <span>{formatBps(v)}</span>
                      {verdict ? (
                        <span className={cn("text-xs font-normal", GRADE_CELL_TEXT[verdict.grade])}>{verdict.label}</span>
                      ) : null}
                    </span>
                  );
                }
                else if (p?.status === "running" || p?.status === "probe") body = "测速中…";
                else if (p?.status === "failed") body = <span className="text-danger">失败</span>;
                else if (p?.status === "nolan") body = "内网不通";
                else if (p?.status === "stopped") body = "已停止";
                return (
                  <TableCell
                    key={b}
                    title={p?.reason || (p?.path ? pathText(p.path) : undefined)}
                    onClick={() => i !== undefined && onPick(i)}
                    className={cn(
                      "motion-colors h-12 min-w-[112px] rounded-control px-2 text-center tabular-nums",
                      p?.status === "done" ? tier(v) : "bg-raised text-muted",
                      i !== undefined && (i === activeIndex ? "cursor-pointer bg-item-selected text-item-selected-text font-semibold" : "cursor-pointer hover:bg-item-hover"),
                    )}
                  >
                    {body}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** 单对详情：曲线 + 指标条 */
export function PairDetail({
  pair,
  samples,
  protocol,
  params,
  title,
}: {
  pair: speedtest.PairResult;
  samples: speedtest.Sample[];
  protocol: string;
  params?: speedtest.Params | null;
  title?: string;
}) {
  const verdict = pairVerdict(pair, protocol, params);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-semibold text-ink">{title || `${pair.a} ⇄ ${pair.b}`}</h3>
        <PairStatusTag status={pair.status} />
        <span className="truncate text-xs text-muted">{pathText(pair.path)}</span>
      </div>
      {pair.reason ? <p className="text-sm text-muted">{pair.reason}</p> : null}
      {samples.length || pair.summary ? (
        <>
          {verdict ? <VerdictPanel verdict={verdict} /> : null}
          <StatStrip samples={samples} summary={pair.summary} protocol={protocol} fallbackRtt={pair.path?.rttMs} />
          {samples.length ? <LiveChart samples={samples} height={220} /> : null}
        </>
      ) : null}
    </div>
  );
}
