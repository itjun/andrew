import { LogFilters } from "./log-filters";
import { FileWorkspace } from "./file-workspace";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { api } from "@/api";
import { HighlightPane } from "@/react/components/local/highlight-pane";
import { TextReader } from "@/react/components/text-reader";
import { formatErr, splitTextLines } from "@/utils/format";
import { storagePathBaseName } from "@/utils/storagePath";
import { logHighlightHtml } from "@/utils/logHighlight";

type LogSource = { kind: string } | { kind: string; host: string; connectionId: string };

function logQuery(source: LogSource, lines: number) {
  const { kind } = source;
  if (!("host" in source)) {
    return queryOptions({
      queryKey: ["local-nginx-log", kind, lines],
      queryFn: () => api.localSysNginxLog(kind, lines),
      networkMode: "always", retry: false,
    });
  }
  return queryOptions({
    queryKey: ["logs", source.host, source.connectionId, kind, lines],
    queryFn: () => api.collectLog(source.host, kind, lines),
    retry: kind.startsWith("nginx_") ? false : undefined,
  });
}

export function useLogReader(source: LogSource, isEnabled = true) {
  const [lines, setLines] = useState(500);
  const [search, setSearch] = useState("");
  const query = useQuery({ ...logQuery(source, lines), enabled: isEnabled });
  const text = useMemo(() => {
    const raw = query.data?.content || "";
    const keyword = search.trim().toLowerCase();
    if (!keyword) {
      return raw;
    }
    const matched: string[] = [];
    for (const line of splitTextLines(raw)) {
      if (line.toLowerCase().includes(keyword)) {
        matched.push(line);
      }
    }
    return matched.join("\n");
  }, [query.data?.content, search]);
  const html = useMemo(() => logHighlightHtml(text), [text]);

  return { query, lines, setLines, search, setSearch, text, html };
}

type HostLog = ReturnType<typeof useLogReader>;

export function HostLogControls({ log }: { log: HostLog }) {
  return (
    <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2 @max-[681px]/text-page:ml-0 in-[.file-workspace-page]:ml-0 in-[.file-workspace-page]:flex-nowrap">
      <LogFilters lines={log.lines} setLines={log.setLines} search={log.search} setSearch={log.setSearch} />
    </div>
  );
}

export function HostLogContent({ log, isWorkspace = false }: { log: HostLog; isWorkspace?: boolean }) {
  const raw = log.query.data?.content || "";
  const count = raw ? splitTextLines(raw).length : 0;
  const reader = (
    <TextReader path={log.query.data?.source} sourceLabel={isWorkspace ? undefined : "来源"} text={log.text}
      isLoading={log.query.isPending} isRefreshing={log.query.isFetching}
      error={log.query.error ? `读取失败：${formatErr(log.query.error)}` : undefined}
      emptyText={log.search.trim() ? "没有匹配的日志" : !isWorkspace ? "暂无日志" : log.query.data?.source ? "日志文件为空" : "未找到日志文件"}
      footer={log.search.trim() ? <span>已过滤，本次读取 {count} 行</span> : undefined}>
      <HighlightPane html={log.html} text={log.text} pinBottom wrap label="日志内容" showCopy={false} />
    </TextReader>
  );
  if (!isWorkspace) return reader;
  const path = log.query.data?.source || "";
  return <FileWorkspace files={path ? [{ path, name: storagePathBaseName(path) }] : []}
    path={path} onSelect={() => {}} isLoading={log.query.isPending}>{reader}</FileWorkspace>;
}
