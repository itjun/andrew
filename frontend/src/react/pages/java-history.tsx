import { useSession } from "@/react/state/session";
import { usePrefetchQuery, useQuery } from "@tanstack/react-query";
import { chartEngineQuery } from "@/react/lib/chart-query";
import { useState } from "react";
import { api } from "@/api";
import { ChartHost, lineOption, MonitorPanel } from "@/react/components/monitor/charts";
import { Notice } from "@/react/components/page";
import { Button } from "@/react/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/react/components/ui/dialog";
import { Select } from "@/react/components/ui/select";
import { useThemeKey } from "@/react/lib/use-theme-mode";
import { instanceKey, type Instance, type ProcessSample } from "@/utils/componentMonitor";
import { javaRun, javaSeries, type JavaGroup } from "@/utils/javaMonitor";
import { formatBytes } from "@/utils/format";
import { AppChartsDialog } from "./host-apps";

function clock(ts: number) {
  return new Date(ts * 1000).toLocaleTimeString("sv-SE", { hour12: false });
}

type Props = {
  group: JavaGroup;
  child?: Instance;
  host: string;
  history: Map<string, ProcessSample[]>;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
};

export function JavaHistory({ group, child, host, history, onClose, onCloseAutoFocus }: Props) {
  const connectionId = useSession().hostsByName.get(host)?.connectionId ?? "";
  const themeKey = useThemeKey();
  const colorMode = themeKey.startsWith("dark") ? "dark" : "light";
  const isApp = !!group.rule || group.key.startsWith("spring:");
  const selected = child ?? (!isApp ? group.rows[0] : undefined);
  const [run, setRun] = useState(selected ? javaRun(selected.bootId || "", selected) : "");
  const [legacy, setLegacy] = useState(false);
  usePrefetchQuery(chartEngineQuery);
  const query = useQuery({
    queryKey: ["java-history", host, connectionId, group.key],
    queryFn: () => api.javaFrames(host, group.key, 3600),
    retry: false, refetchInterval: 15000, gcTime: 0,
  });
  const frames = query.data ?? [];
  const runs = new Map<string, string>();
  for (const f of frames) {
    for (const p of f.processes || []) {
      const key = javaRun(f.bootId, p);
      if (!runs.has(key)) runs.set(key, "PID " + p.pid + "，" + clock(f.ts));
    }
  }
  if (selected && run && !runs.has(run)) runs.set(run, "PID " + selected.pid);
  for (const row of group.rows) {
    const key = javaRun(row.bootId || "", row);
    if (row.start && !runs.has(key)) runs.set(key, "PID " + row.pid);
  }
  const current = group.rows.find((r) => javaRun(r.bootId || "", r) === run) ?? (!run && group.rows.length === 1 ? group.rows[0] : undefined);
  const local = current && history.get(instanceKey(current));
  const isLocal = !!local?.length && !frames.some((f) => (f.processes ?? []).some((p) => !run || javaRun(f.bootId, p) === run));
  const points = isLocal ? local.map((p) => ({ ts: p.time / 1000, cpu: p.cpu, rss: p.rss, count: 1 })) : javaSeries(frames, run);
  const times = points.map((p) => clock(p.ts));
  const latest = run ? [...points].reverse().find((p) => p.count === 1) : points[points.length - 1];
  function panel(title: string, metric: "cpu" | "rss" | "count", format: (n: number) => string) {
    const value = latest?.[metric];
    return <MonitorPanel title={title} readouts={[{ label: "最近采样", value: value == null ? "—" : format(value) }]}>
      <ChartHost option={lineOption(times, [{ name: title, data: points.map((p) => p[metric]) }], { colorMode, yFormatter: format })} />
    </MonitorPanel>;
  }
  if (legacy && group.rule?.legacy) {
    return <AppChartsDialog host={host} selectedService={group.rule.legacy} endAt={group.rule.cutover} isBun={false} onClose={() => setLegacy(false)} />;
  }
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent onCloseAutoFocus={onCloseAutoFocus} aria-describedby={undefined} className="max-h-[85vh] w-[min(900px,90vw)] max-w-[90vw] overflow-auto">
      <div className="mb-3 flex items-center justify-between gap-3">
        <DialogTitle className="truncate">{group.name} 监控曲线</DialogTitle>
        {group.rule?.legacy && <Button size="sm" onClick={() => setLegacy(true)}>旧服务曲线</Button>}
        {isApp && <Select aria-label="曲线范围" className="ml-auto w-56" value={run || "all"}
          options={[{ value: "all", label: "应用合计" }, ...Array.from(runs, ([value, label]) => ({ value, label }))]}
          onChange={(value) => setRun(value === "all" ? "" : value)} />}
        <Button size="sm" variant="ghost" onClick={onClose}>关闭</Button>
      </div>
      {query.isLoading ? <p className="text-sm">正在读取采样…</p> : <>
        {(!frames.length || isLocal) && <Notice tone="warning" text={isLocal ? "没有 Agent 历史，仅显示本次查看期间的进程采样。" : "暂无历史，请检查 Agent 版本和主机上的 jps。"} />}
        {!!frames.length && (query.isError || frames[frames.length - 1].error) && <Notice tone="warning" text="最近一次采集失败，以下为历史记录。" />}
        {points.length > 0 && <>
          <p className="text-xs text-muted">{isLocal ? "本次查看" : "最近 1 小时"}，{run ? runs.get(run) : "应用合计"}
            {run && latest && "，最后采样 " + clock(latest.ts)}</p>
          {panel(isLocal ? "启动以来平均 CPU" : "CPU", "cpu", (n) => n.toFixed(1) + "%")}
          {panel("内存 RSS", "rss", (n) => formatBytes(n))}
          {!run && !isLocal && panel("运行实例数", "count", (n) => String(n))}
        </>}
      </>}
    </DialogContent>
  </Dialog>;
}
