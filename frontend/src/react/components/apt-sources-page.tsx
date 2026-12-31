import { useQuery } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import { api } from "@/api";
import { HighlightPane } from "@/react/components/local/highlight-pane";
import { Notice, Page } from "@/react/components/page";
import { TextFileList } from "@/react/components/text-reader";
import type { HostQueryTarget } from "@/react/lib/host-queries";
import { aptHighlightHtml } from "@/utils/aptHighlight";
import { formatErr } from "@/utils/format";

function formatSize(n: number) {
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  return (n / (1024 * 1024)).toFixed(1) + " MB";
}

export function AptSourcesPage({ target, title, toolbar }: { target?: HostQueryTarget; title?: string; toolbar?: ReactNode }) {
  const isLocal = !target;
  const query = useQuery({
    queryKey: target ? ["apt-sources", target.host, target.connectionId] : ["local-apt"],
    queryFn: () => target ? api.collectAptSources(target.host) : api.localSysAptSources(),
    ...(isLocal ? { networkMode: "always" as const } : { retry: false }),
  });
  const [selected, setSelected] = useState("");
  const files = query.data?.files;
  const current = files?.find(file => file.path === selected) ?? files?.[0];
  if (selected && query.isSuccess && selected !== current?.path) setSelected(current?.path ?? "");
  const text = current?.content || "";
  const html = useMemo(() => text ? aptHighlightHtml(text) : "", [text]);
  const distro = query.data?.distro;
  const hint = distro?.name
    ? `${distro.name}${distro.codename ? ` ${distro.codename}` : ""}`
    : "/etc/apt";
  const noticeClass = target ? "px-3 pt-3" : "px-4 pt-4";
  const items = useMemo(() => (files ?? []).map(file => ({
    name: file.name || file.path,
    path: file.path,
    detail: isLocal ? formatSize(file.size || 0) : undefined,
  })), [files, isLocal]);

  let emptyText = "选择左侧文件预览";
  if (current) emptyText = "暂无内容";
  else if (query.isLoading) emptyText = "加载中…";

  return (
    <Page
      title={title ?? (target ? "软件源" : "本机软件源")}
      toolbar={toolbar}
      flush
      actions={<span className="font-mono text-sm text-muted">{hint}</span>}
      onRefresh={async () => { await query.refetch({ throwOnError: true }); return true; }}
      refreshing={query.isFetching}
    >
      {query.error ? <div className={noticeClass}><Notice text={formatErr(query.error)} /></div> : null}
      {distro && !distro.apt ? (
        <div className={noticeClass}><Notice tone="warning" text="仅支持 apt（Debian / Ubuntu）" /></div>
      ) : null}
      <div className="gap-card m-[var(--gap-card)] grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[260px_1fr]">
        <TextFileList files={items} path={current?.path ?? ""} onSelect={setSelected}
          isLoading={query.isLoading} variant={target ? "remoteSources" : "localSources"} />
        <div className="surface-float min-h-0 overflow-hidden !bg-graphite">
          <HighlightPane html={html} text={text} label="软件源内容" emptyText={emptyText} />
        </div>
      </div>
    </Page>
  );
}
