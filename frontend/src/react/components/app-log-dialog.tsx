import { useSession } from "@/react/state/session";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { api, type agentapi, type main } from "@/api";
import { HighlightPane } from "@/react/components/local/highlight-pane";
import { Notice } from "@/react/components/page";
import { LogFilters } from "./log-filters";
import { RadioGroup } from "@/react/components/ui/radio-group";
import { Button, buttonVariants } from "@/react/components/ui/button";
import { Switch } from "@/react/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/react/components/ui/dialog";
import { formatErr } from "@/utils/format";
import { APP_LOG_LEVELS, filterAppLogRecords, parseAppLogRecords, type AppLogLevel } from "@/utils/appLogFilter";
import { logHighlightHtml } from "@/utils/logHighlight";

const levels = [
  { value: "ALL" as const, label: "全部" },
  ...APP_LOG_LEVELS.map(value => ({
    value,
    label: value === "OTHER" ? "其他" : value.charAt(0) + value.slice(1).toLowerCase(),
  })),
];

export function AppLogDialog({
  host,
  row,
  onClose,
  onCloseAutoFocus,
}: {
  host: string;
  row: agentapi.JavaAppInstance | main.ComponentInstance;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const connectionId = useSession().hostsByName.get(host)?.connectionId ?? "";
  const [lines, setLines] = useState(500);
  const [search, setSearch] = useState("");
  const [selectedLevel, setSelectedLevel] = useState<AppLogLevel | null>(null);
  const [isAutoRefresh, setAutoRefresh] = useState(false);
  const processStart = useRef("");
  const isComponent = "component" in row;
  const query = useQuery({
    queryKey: isComponent
      ? ["component-log", host, connectionId, row.pid, row.start, lines]
      : ["app-log", host, connectionId, row.pid, row.jarPath, row.port, row.screen, lines],
    queryFn: async () => {
      if (isComponent) return api.componentLog(host, { pid: row.pid, start: row.start }, lines);
      const result = await api.readAppLog(host, {
        pid: row.pid,
        jarPath: row.jarPath,
        port: row.port,
        screen: row.screen,
        processStart: processStart.current,
        lines,
      });
      processStart.current = result.processStart;
      return result;
    },
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchInterval: (current) => isAutoRefresh && !current.state.error ? 5000 : false,
  });

  const raw = query.isError ? "" : query.data?.content || "";
  const isFiltering = selectedLevel !== null || !!search.trim();
  const records = useMemo(() => isFiltering ? parseAppLogRecords(raw) : null, [isFiltering, raw]);
  const text = useMemo(() => records ? filterAppLogRecords(records, selectedLevel, search) : raw, [records, selectedLevel, search, raw]);
  const html = useMemo(() => logHighlightHtml(text), [text]);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="flex h-[80vh] max-h-[80vh] w-[80vw] max-w-[80vw] flex-col gap-3 overflow-hidden px-6 py-5">
        <div className="flex shrink-0 items-center justify-between gap-3">
          <DialogTitle>{isComponent ? row.name : row.service} 进程日志</DialogTitle>
          <Button variant="ghost" size="sm" onClick={onClose}>关闭</Button>
        </div>
        <DialogDescription className="m-0 shrink-0 text-sm text-muted">
          {host}　PID {row.pid}　端口 {isComponent ? row.ports?.join("、") || "—" : row.port || "—"}
          {isComponent ? "　" + row.launch : "　会话 " + (row.screen || "—")}
        </DialogDescription>
        <div className="flex shrink-0 flex-wrap items-center gap-3">
          <LogFilters isApp lines={lines} setLines={setLines} search={search} setSearch={setSearch} />
          <Switch checked={isAutoRefresh} onCheckedChange={setAutoRefresh}>每 5 秒刷新</Switch>
          <Button size="sm" disabled={query.isFetching} onClick={() => void query.refetch()}>
            {query.isFetching ? "读取中" : "刷新"}
          </Button>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <span className="text-xs text-muted">日志级别</span>
          <RadioGroup<AppLogLevel | "ALL"> variant="plain" aria-label="日志级别筛选"
            className="contents" itemClassName={buttonVariants({ size: "sm" })} options={levels}
            value={selectedLevel ?? "ALL"} onChange={value => setSelectedLevel(value === "ALL" ? null : value)} />
        </div>
        {query.error ? <Notice text={formatErr(query.error)} /> : null}
        {query.data?.source ? (
          <p className="m-0 shrink-0 break-all font-mono text-xs text-muted">来源 {query.data.source}</p>
        ) : null}
        <div className="surface-float min-h-0 flex-1 overflow-hidden !bg-graphite">
          <HighlightPane html={html} text={text} pinBottom wrap label="应用日志"
            emptyText={query.isPending ? "正在读取进程日志…" : query.isError ? "日志读取失败" : isFiltering ? "当前日志中没有匹配内容" : "该实例日志暂为空"} />
        </div>
        {query.data?.truncated ? <p className="m-0 shrink-0 text-xs text-muted">当前显示日志末尾片段</p> : null}
      </DialogContent>
    </Dialog>
  );
}
