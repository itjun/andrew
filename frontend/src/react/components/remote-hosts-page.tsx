import { useQuery } from "@tanstack/react-query";
import { useMemo, type ReactNode } from "react";
import { api } from "@/api";
import { CurrentTextRefresh } from "@/react/components/current-text-refresh";
import { HighlightPane } from "@/react/components/local/highlight-pane";
import { Notice, Page } from "@/react/components/page";
import { TextReader } from "@/react/components/text-reader";
import { FileWorkspace } from "@/react/components/file-workspace";
import type { HostQueryTarget } from "@/react/lib/host-queries";
import { hostsHighlightHtml } from "@/utils/hostsHighlight";
import { formatErr } from "@/utils/format";

export function RemoteHostsPage({
  host,
  connectionId,
  title = "Hosts",
  toolbar,
}: HostQueryTarget & {
  title?: string;
  toolbar?: ReactNode;
}) {
  const query = useQuery({
    queryKey: ["code-list", host, connectionId, "hosts"],
    retry: false,
    queryFn: async () => {
      const info = await api.collectHosts(host);
      return {
        files: [{ name: "hosts", path: "/etc/hosts", content: info.raw || "" }],
        hint: "/etc/hosts",
      };
    },
  });

  const file = query.data?.files[0];
  const path = file?.path ?? "";
  const loadedText = file?.content || "";
  const html = useMemo(() => (loadedText ? hostsHighlightHtml(loadedText) : ""), [loadedText]);

  const refresh = async () => {
    await query.refetch({ throwOnError: true });
    return true;
  };

  return (
    <Page
      title={title}
      toolbar={toolbar}
      flush
      actions={<CurrentTextRefresh onRefresh={() => void refresh()} refreshing={query.isFetching} />}
      onRefresh={refresh}
      refreshing={query.isFetching}
    >
      <div className="file-workspace-page text-page flex min-h-0 min-w-0 flex-1 flex-col gap-2 px-4 py-3 @container/text-page">
        {query.error ? <Notice text={formatErr(query.error)} /> : null}
        <FileWorkspace
          files={query.data?.files || []}
          path={path}
          onSelect={() => {}}
          isLoading={query.isPending}
        >
          <TextReader
            path={path || "/etc/hosts"}
            text={loadedText}
            isLoading={query.isPending}
            isRefreshing={query.isFetching}
            emptyText={path ? "暂无内容" : "选择左侧文件预览"}
          >
            <HighlightPane html={html} text={loadedText} label="文件内容" showCopy={false} />
          </TextReader>
        </FileWorkspace>
      </div>
    </Page>
  );
}
