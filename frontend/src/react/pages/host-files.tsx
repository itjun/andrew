import { AptSourcesPage } from "@/react/components/apt-sources-page";
import { NginxLogDownload } from "@/react/components/nginx-log-download";
import { NginxEmptyState } from "@/react/components/nginx-empty-state";
import { HostLogContent, HostLogControls, useLogReader } from "@/react/components/host-log-viewer";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { api } from "@/api";
import { HighlightPane } from "@/react/components/local/highlight-pane";
import { Notice } from "@/react/components/page";
import { TextReader, textReaderStyles } from "@/react/components/text-reader";
import { FileWorkspace, FileWorkspacePage, NginxViewTabs, type NginxView } from "@/react/components/file-workspace";
import { SftpPage } from "@/react/pages/sftp-page";
import type { HostQueryTarget } from "@/react/lib/host-queries";
import { useSession, type Tool } from "@/react/state/session";
import { highlightFileHtml } from "@/utils/codeHighlight";
import { hostsHighlightHtml } from "@/utils/hostsHighlight";
import { nginxHighlightHtml } from "@/utils/nginxHighlight";
import { formatErr } from "@/utils/format";

export function HostFilePage({ host, tool }: { host: string; tool: Tool }) {
  const connectionId = useSession().hostsByName.get(host)?.connectionId ?? "";
  const target = { host, connectionId };
  const key = JSON.stringify([host, connectionId, tool]);
  if (tool === "files") return <SftpPage key={host} host={host} />;
  if (tool === "apt") return <AptSourcesPage key={key} target={target} />;
  if (tool === "nginx" || tool === "hosts") return <RemoteCodePage key={key} {...target} kind={tool} />;
  return null;
}

type Entry = { name: string; path: string; isDir: boolean; size?: number };

function normalizeEntries(raw: unknown[]): Entry[] {
  return raw
    .map((item) => {
      const row = item as { name?: string; path?: string; isDir?: boolean; size?: number };
      const path = row.path || row.name || "";
      return {
        name: row.name || path.split("/").pop() || path,
        path,
        isDir: !!row.isDir,
        size: row.size,
      };
    })
    .sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
}

function RemoteCodePage({ host, connectionId, kind }: HostQueryTarget & { kind: "nginx" | "hosts" }) {
  const [selected, setSelected] = useState("");
  const [nginxView, setNginxView] = useState<NginxView>("config");
  const nginxStatus = useQuery({
    queryKey: ["nginx-installed", host, connectionId],
    queryFn: () => api.isNginxInstalled(host),
    enabled: kind === "nginx",
    retry: false,
  });
  const isNginxReady = nginxStatus.data === true && !nginxStatus.isError;
  const isShowingLogs = kind === "nginx" && nginxView !== "config";
  let logKind = "nginx_access";
  if (nginxView !== "config") {
    logKind = nginxView;
  }
  const log = useLogReader({ host, connectionId, kind: logKind }, isShowingLogs && isNginxReady);

  const listing = useQuery({
    queryKey: ["code-list", host, connectionId, kind],
    enabled: !isShowingLogs && (kind !== "nginx" || isNginxReady),
    retry: false,
    queryFn: async () => {
      if (kind === "hosts") {
        const info = await api.collectHosts(host);
        return {
          files: [{ name: "hosts", path: "/etc/hosts", content: info.raw || "" }],
          hint: "/etc/hosts",
        };
      }
      const entries = normalizeEntries(await api.listDir(host, "/etc/nginx/conf.d"));
      const files = entries
        .filter((entry) => !entry.isDir && !entry.name.startsWith("."))
        .map((entry) => ({ name: entry.name, path: entry.path, content: "", size: entry.size }));
      return { files, hint: "/etc/nginx/conf.d" };
    },
  });

  const listed = listing.data?.files.find(file => file.path === selected) ?? listing.data?.files[0];
  const path = listed?.path ?? "";
  const isFileBodyNeeded = kind === "nginx" && isNginxReady && !isShowingLogs && !!path;

  const body = useQuery({
    queryKey: ["code-body", host, connectionId, path],
    queryFn: () => api.readFileText(host, path),
    enabled: isFileBodyNeeded,
    retry: false,
  });

  const loadedText = kind === "nginx" ? body.data || "" : listed?.content || "";

  const html = useMemo(() => {
    if (!loadedText) return "";
    if (kind === "nginx") {
      // conf.d 里可能混有 .json；按路径识别，其余仍按 nginx
      if (/\.jsonc?$/i.test(path)) return highlightFileHtml(loadedText, path);
      return nginxHighlightHtml(loadedText);
    }
    return hostsHighlightHtml(loadedText);
  }, [kind, loadedText, path]);

  const refresh = async () => {
    if (kind === "nginx") {
      const result = await nginxStatus.refetch({ throwOnError: true });
      // 从未安装恢复后由 enabled 自动加载，避免同一次刷新重复请求。
      if (!result.data || !isNginxReady) return true;
    }
    if (isShowingLogs) {
      await log.query.refetch({ throwOnError: true });
      return true;
    }
    await Promise.all([listing.refetch({ throwOnError: true }), ...(isFileBodyNeeded ? [body.refetch({ throwOnError: true })] : [])]);
    return true;
  };
  let refreshing = listing.isFetching || (isFileBodyNeeded && body.isFetching);
  if (isShowingLogs) {
    refreshing = log.query.isFetching;
  }

  refreshing = refreshing || (kind === "nginx" && nginxStatus.isFetching);

  const title = kind === "hosts" ? "Hosts" : "Nginx";

  let content = isShowingLogs ? <HostLogContent log={log} isWorkspace /> : (
    <>
      {listing.error ? <Notice text={formatErr(listing.error)} /> : null}
      <FileWorkspace files={listing.data?.files || []} path={path} onSelect={setSelected} isLoading={listing.isPending}>
        <TextReader path={path || (kind === "hosts" ? "/etc/hosts" : undefined)} text={loadedText}
          size={listed && "size" in listed && typeof listed.size === "number" ? listed.size : undefined}
          isLoading={listing.isPending || (isFileBodyNeeded && body.isPending)}
          isRefreshing={refreshing}
          error={body.error && isFileBodyNeeded ? `读取失败：${formatErr(body.error)}` : undefined}
          emptyText={path ? "暂无内容" : "选择左侧文件预览"}>
          <HighlightPane html={html} text={loadedText} label="文件内容" showCopy={false} />
        </TextReader>
      </FileWorkspace>
    </>
  );

  if (kind === "nginx") {
    if (nginxStatus.isPending) {
      content = <p className={textReaderStyles.note} role="status">正在检查 Nginx…</p>;
    } else if (nginxStatus.error) {
      content = <Notice text={`无法检查 Nginx：${formatErr(nginxStatus.error)}`} />;
    } else if (!isNginxReady) {
      content = <NginxEmptyState />;
    } else if (listing.isError && !isShowingLogs) {
      content = <Notice text={`无法读取配置目录：${formatErr(listing.error)}`} />;
    }
  }

  return (
    <FileWorkspacePage title={title} onRefresh={refresh} isRefreshing={refreshing}
      isRefreshVisible={!(kind === "nginx" && nginxStatus.isSuccess && nginxStatus.data === false)}
      actions={isShowingLogs && isNginxReady ? <>
        <HostLogControls log={log} />
        <NginxLogDownload key={connectionId} host={host} connectionId={connectionId} />
      </> : null}
      headerControls={kind === "nginx" && isNginxReady
        ? <NginxViewTabs value={nginxView} onChange={setNginxView} /> : undefined}>
      {content}
    </FileWorkspacePage>
  );
}
