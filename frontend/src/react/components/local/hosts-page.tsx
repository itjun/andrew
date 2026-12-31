import { useQuery } from "@tanstack/react-query";
import { useMemo, type ReactNode } from "react";
import { api } from "@/api";
import { CurrentTextRefresh } from "@/react/components/current-text-refresh";
import { Page } from "@/react/components/page";
import { TextReader } from "@/react/components/text-reader";
import { FileWorkspace } from "../file-workspace";
import { formatErr } from "@/utils/format";
import { hostsHighlightHtml } from "@/utils/hostsHighlight";
import { HighlightPane } from "./highlight-pane";

export function LocalHostsPage({ toolbar }: { toolbar?: ReactNode } = {}) {
  const query = useQuery({
    queryKey: ["local-hosts"],
    queryFn: () => api.localSysHosts(),
    networkMode: "always",
    retry: false,
  });
  const raw = query.data?.raw || "";
  const html = useMemo(() => hostsHighlightHtml(raw), [raw]);
  const pathLabel = query.data?.path || "";

  const refresh = async () => {
    await query.refetch({ throwOnError: true });
    return true;
  };

  return (
    <Page
      title="网络"
      toolbar={toolbar}
      flush
      actions={<CurrentTextRefresh onRefresh={() => void refresh()} refreshing={query.isFetching} />}
      onRefresh={refresh}
      refreshing={query.isFetching}
    >
      <div className="file-workspace-page text-page flex min-h-0 min-w-0 flex-1 flex-col gap-2 px-4 py-3 @container/text-page">
        <FileWorkspace files={pathLabel ? [{ path: pathLabel, name: "hosts" }] : []} path={pathLabel} onSelect={() => {}} isLoading={query.isPending}>
          <TextReader path={pathLabel} text={raw} isLoading={query.isPending} isRefreshing={query.isFetching}
            error={query.error ? `读取失败：${formatErr(query.error)}` : undefined}>
            <HighlightPane html={html} text={raw} label="Hosts 内容" showCopy={false} />
          </TextReader>
        </FileWorkspace>
      </div>
    </Page>
  );
}
