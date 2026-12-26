import { Table, TableHeader, TableRow, TableHead, VirtualTableBody, TableCell } from "@/react/components/ui/table";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "@/api";
import { TH_STICKY_LINE } from "@/react/components/data-table";
import { Notice, Page } from "@/react/components/page";
import { Button } from "@/react/components/ui/button";
import { confirmDialog } from "@/react/components/ui/confirm-dialog";
import { RadioGroup } from "@/react/components/ui/radio-group";
import { Badge, type BadgeTone } from "@/react/components/ui/badge";
import { formatDateTime } from "@/react/lib/alert-incidents";
import {
  buildRunLog,
  formatDayLabel,
  formatSpan,
  startOfDay,
  type RunLogRange,
  type RunLogStatus,
} from "@/react/lib/run-log-stats";
import { submitOnce, useIsSubmitting } from "@/react/lib/submit-once";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { cn } from "@/react/lib/utils";
import { formatErr } from "@/utils/format";

const sessionKey = ["app-sessions"];

const RANGE_OPTIONS: { value: RunLogRange; label: string }[] = [
  { value: "7d", label: "近 7 天" },
  { value: "30d", label: "近 30 天" },
  { value: "all", label: "全部" },
];

const STATUS_META: Record<RunLogStatus, { label: string; tone: BadgeTone }> = {
  running: { label: "运行中", tone: "accent" },
  normal: { label: "正常退出", tone: "neutral" },
  abnormal: { label: "异常退出", tone: "warn" },
};

const TH = cn("relative px-3 font-semibold", TH_STICKY_LINE);

export function RunLogPage() {
  const [range, setRange] = useState<RunLogRange>("7d");
  const [now, setNow] = useState(() => Date.now());
  const flash = useFlashMessage();

  const client = useQueryClient();
  const clearLock = useRef(false);
  const isClearing = useIsSubmitting(sessionKey);
  const query = useQuery({
    queryKey: sessionKey,
    networkMode: "always",
    queryFn: () => api.listAppSessions(0),
  });
  const refetch = query.refetch;
  const today = startOfDay(now);
  const log = useMemo(() => buildRunLog(query.data ?? [], range, today), [query.data, range, today]);
  const { current, inRange } = log;
  // 让表格始终能按最宽的版本和时长排版，避免滚动时列宽变化。
  const sizingRows = useMemo(() => {
    let version = 0;
    let duration = 0;
    inRange.forEach((item, index) => {
      if (item.version.length > inRange[version].version.length) version = index;
      if (item.durationMs > inRange[duration].durationMs) duration = index;
    });
    return [0, version, duration];
  }, [inRange]);
  const { summary, extraMs, days } = log.at(now);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), current ? 1000 : 60_000);
    return () => window.clearInterval(timer);
  }, [current]);

  const clear = useMutation({
    networkMode: "always",
    mutationFn: () => api.clearAppSessions(),
    onSettled: () => client.invalidateQueries({ queryKey: sessionKey }),
  });

  const onClear = submitOnce(clearLock, async () => {
    const ok = await confirmDialog({
      title: "清空运行日志？",
      body: "将删除全部历史启动 / 退出记录，本次运行的记录会保留。此操作不可撤销。",
      theme: "danger",
      confirmText: "清空",
    });
    if (!ok) return;
    try {
      await clear.mutateAsync();
      flash.showToast("已清空历史运行日志");
    } catch (error) {
      flash.showError(`清空失败：${formatErr(error)}`);
    }
  }, sessionKey);

  return (
    <Page
      title="运行日志"
      actions={
        <>
          <RadioGroup aria-label="统计范围" value={range} onChange={setRange} options={RANGE_OPTIONS} />
          <Button size="sm" disabled={isClearing || !query.isSuccess || (query.data?.length ?? 0) <= 1} onClick={onClear}>
            清空
          </Button>
        </>
      }
      onRefresh={async () => { await refetch({ throwOnError: true }); return true; }}
      refreshing={query.isFetching}
    >
      {query.error ? <Notice text={formatErr(query.error)} /> : null}
      <div className="flex flex-col gap-section">
        <section className="grid grid-cols-2 gap-x-5 gap-y-4 border-b border-line pb-5 @min-[900px]:grid-cols-3 @min-[1240px]:grid-cols-6">
          <StatBlock label="启动次数" value={`${summary.launches} 次`} />
          <StatBlock label="累计在线" value={formatSpan(summary.totalMs)} />
          <StatBlock label="平均每次" value={formatSpan(summary.avgMs)} />
          <StatBlock label="最长一次" value={formatSpan(summary.maxMs)} />
          <StatBlock
            label="异常退出"
            value={`${summary.abnormal} 次`}
            valueClass={summary.abnormal > 0 ? "text-warn" : undefined}
          />
          <StatBlock
            label="本次已在线"
            value={current ? formatSpan(now - current.startAt) : "—"}
            hint={current ? `${formatDateTime(current.startAt)} 启动` : undefined}
          />
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-ink">按日汇总</h2>
          <Table>
            <TableHeader className="text-xs font-semibold text-muted">
              <TableRow className="h-table-head">
                <TableHead className={TH}>日期</TableHead>
                <TableHead className={cn(TH, "w-32 text-right")}>启动次数</TableHead>
                <TableHead className={cn(TH, "w-48 text-right")}>在线时长</TableHead>
              </TableRow>
            </TableHeader>
            <VirtualTableBody rows={days} colSpan={3} keepMounted={[days.length - 1]} empty={<EmptyRow colSpan={3} />}>
              {(d, _index, measure) => (
                <TableRow {...measure} key={d.day} className="h-table-row border-b border-line">
                  <TableCell className="px-3 font-mono tabular-nums">{formatDayLabel(d.day, now)}</TableCell>
                  <TableCell className="px-3 text-right font-mono tabular-nums">{d.launches}</TableCell>
                  <TableCell className="px-3 text-right font-mono tabular-nums">{formatSpan(d.totalMs + (d.day === today ? extraMs : 0))}</TableCell>
                </TableRow>
              )}
            </VirtualTableBody>
          </Table>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-ink">启动明细</h2>
          {/* 虚拟占位行保留数据行的边框高度，避免 WebKit 滚动时列头偏移。 */}
          <Table className="[&_tr[aria-hidden]_td]:border-b [&_tr[aria-hidden]_td]:border-transparent">
            <TableHeader className="text-xs font-semibold text-muted">
              <TableRow className="h-table-head">
                <TableHead className={cn(TH, "w-12 text-center")}>序</TableHead>
                <TableHead className={TH}>启动时间</TableHead>
                <TableHead className={TH}>退出时间</TableHead>
                <TableHead className={cn(TH, "text-right")}>在线时长</TableHead>
                <TableHead className={TH}>退出方式</TableHead>
                <TableHead className={TH}>版本</TableHead>
              </TableRow>
            </TableHeader>
            <VirtualTableBody rows={inRange} colSpan={6} keepMounted={sizingRows} empty={<EmptyRow colSpan={6} />}>
              {(e, index, measure) => (
                <TableRow {...measure} key={e.id} className="h-table-row border-b border-line">
                  <TableCell className="px-2 text-center font-mono text-xs tabular-nums text-muted">
                    {index + 1}
                  </TableCell>
                  <TableCell className="px-3 font-mono tabular-nums">{formatDateTime(e.startAt)}</TableCell>
                  <TableCell className="px-3 font-mono tabular-nums">
                    {e.status === "running" ? (
                      <span className="text-muted">—</span>
                    ) : (
                      <span data-tip={e.status === "abnormal" ? "按最后一次心跳估算" : undefined}>
                        {formatDateTime(e.endAt)}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="px-3 text-right font-mono tabular-nums">{formatSpan(e.status === "running" ? now - e.startAt : e.durationMs)}</TableCell>
                  <TableCell className="px-3">
                    <Badge variant={STATUS_META[e.status].tone}>{STATUS_META[e.status].label}</Badge>
                  </TableCell>
                  <TableCell className="px-3 font-mono text-xs text-muted">{e.version || "—"}</TableCell>
                </TableRow>
              )}
            </VirtualTableBody>
          </Table>
        </section>
      </div>
    </Page>
  );
}

function StatBlock({
  label,
  value,
  hint,
  valueClass,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  valueClass?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <span className="text-xs text-muted">{label}</span>
      <span className={cn("font-mono text-lg font-semibold tabular-nums text-ink", valueClass)}>
        {value}
      </span>
      {hint ? <span className="font-mono text-xs tabular-nums text-muted">{hint}</span> : null}
    </div>
  );
}

function EmptyRow({ colSpan }: { colSpan: number }) {
  return (
    <TableRow className="h-table-row border-b border-line">
      <TableCell className="px-3 text-muted" colSpan={colSpan}>
        所选范围内没有记录
      </TableCell>
    </TableRow>
  );
}
