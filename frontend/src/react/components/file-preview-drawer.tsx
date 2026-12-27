import {
  Sheet,
  SheetPanel,
  SheetHeader,
  SheetTitle,
} from "@/react/components/ui/sheet";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/api";
import { isTimeout } from "@/react/lib/host-connection-error";
import { CurrentTextRefresh } from "@/react/components/current-text-refresh";
import { Button, confirmationGuard } from "@/react/components/ui/button";
import { VirtualCodePane } from "@/react/components/virtual-code-pane";
import { formatBytes, formatErr, splitTextLines } from "@/utils/format";
import { isImageFileName } from "@/utils/textFile";

export type FilePreviewTarget = {
  path: string;
  name: string;
  source: "remote" | "local";
  pane: HTMLElement | null;
};

type Props = {
  host: string;
  connectionId: string;
  target: FilePreviewTarget | null;
  onClose: () => void;
};

export function FilePreviewDrawer({
  host,
  connectionId,
  target,
  onClose,
}: Props) {
  const [confirmNormalize, setConfirmNormalize] = useState(false);
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);
  const open = !!target;
  const path = target?.path || "";
  const isImage = isImageFileName(target?.name || "");
  const source = target?.source;
  const local = source === "local";
  const client = useQueryClient();
  const queryKey = ["file-preview", source, local ? "" : host, path, local ? "" : connectionId];
  const file = useQuery({
    queryKey, enabled: open, gcTime: 0, retry: false, networkMode: "always",
    refetchOnWindowFocus: false, refetchOnReconnect: false,
    queryFn: async () => {
      if (isImage) {
        const image = local ? await api.readLocalFileImage(path) : await api.readFileImage(host, path, connectionId);
        return { image };
      }
      const preview = local ? await api.readLocalFilePreview(path) : await api.readFilePreview(host, path, connectionId);
      return { preview };
    },
  });

  // 关闭抽屉不代表写入取消。重开同一文件仍要防重，迟到的结果只更新对应文件。
  const converting = useIsMutating({ mutationKey: queryKey }) > 0;
  const normalize = useMutation({
    mutationKey: queryKey, gcTime: 0, retry: false, networkMode: "always",
    mutationFn: async () => {
      const preview = local ? await api.normalizeLocalFileToLinux(path) : await api.normalizeFileToLinux(host, path, connectionId);
      await client.cancelQueries({ queryKey });
      client.setQueriesData({ queryKey }, { preview });
    },
    onError: async (err) => {
      if (!isTimeout(formatErr(err))) return;
      await client.cancelQueries({ queryKey });
      await client.refetchQueries({ queryKey, type: "active" });
    },
  });

  useEffect(() => {
    setConfirmNormalize(false);
    setImageSize(null);
  }, [host, source, path]);

  const loading = file.isFetching;
  const data = !loading && !file.isError ? file.data : undefined;
  const preview = data?.preview;
  const image = data?.image;
  const needsNormalize = !!preview?.needsNormalize && !!path;
  const readError = file.isError ? formatErr(file.error) : "";
  const text = readError ? `读取失败: ${readError}` : preview?.content ?? "";
  const lineCount = useMemo(() => splitTextLines(text).length, [text]);
  let error = isImage && readError ? text : readError;
  if (normalize.isError && needsNormalize) error = `转换失败: ${formatErr(normalize.error)}`;

  function refresh() {
    setConfirmNormalize(false);
    setImageSize(null);
    normalize.reset();
    void file.refetch();
  }

  function normalizeToLinux() {
    if (!needsNormalize || client.isMutating({ mutationKey: queryKey })) return;
    if (!confirmNormalize) {
      setConfirmNormalize(true);
      return;
    }
    normalize.mutate(undefined, {
      onSuccess: () => setConfirmNormalize(false),
      onError: (err) => { if (isTimeout(formatErr(err))) setConfirmNormalize(false); },
    });
  }

  // 挂到 body，避免页面动效的堆叠上下文让顶栏浮在蒙层上方。
  return (
    <Sheet open={open} onClose={onClose} returnFocus={target?.pane} label={preview?.name || target?.name || "预览"} closeLabel="关闭预览">
      <SheetPanel
        className="h-full w-1/2 min-w-[320px] border-l border-line bg-surface"
      >
        <SheetHeader>
          <SheetTitle>
            {preview?.name || target?.name || "预览"}
          </SheetTitle>
          <CurrentTextRefresh
            onRefresh={refresh}
            refreshing={loading}
            disabled={!target || converting}
          />
          <Button size="sm" onClick={onClose}>
            关闭
          </Button>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col px-3 pb-3">
          {needsNormalize ? (
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-surface bg-warn-soft px-3 py-2 text-sm text-warn">
              <span>
                当前不是 Linux 标准格式（期望 UTF-8 + LF）：编码{" "}
                <strong>{preview?.encoding || "—"}</strong>，换行{" "}
                <strong>{preview?.lineEnding || "—"}</strong>。
                {confirmNormalize
                  ? " 写前会备份为「原文件名.bak.时间戳」。确认转换？"
                  : ""}
              </span>
              <div className="flex gap-2">
                {confirmNormalize ? (
                  <Button
                    size="sm"
                    onClick={() => {
                      setConfirmNormalize(false);
                    }}
                  >
                    取消
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="primary"
                  {...confirmationGuard}
                  disabled={converting}
                  onClick={normalizeToLinux}
                >
                  {converting
                    ? "转换中"
                    : confirmNormalize
                      ? "转换并保存"
                      : "转换为 UTF-8 / LF"}
                </Button>
              </div>
            </div>
          ) : null}
          {error ? <p className="mb-2 text-sm text-danger">{error}</p> : null}
          <div className="min-h-0 flex-1 overflow-hidden bg-graphite">
            {loading ? (
              <pre className="p-4 font-mono text-sm text-graphite-text">
                加载中…
              </pre>
            ) : isImage ? (
              image ? (
                <div className="flex h-full w-full items-center justify-center overflow-auto p-4">
                  <img
                    src={image.dataUrl}
                    alt={image.name}
                    className="max-h-full max-w-full object-contain"
                    onLoad={(event) =>
                      setImageSize({
                        width: event.currentTarget.naturalWidth,
                        height: event.currentTarget.naturalHeight,
                      })
                    }
                  />
                </div>
              ) : null
            ) : (
              <VirtualCodePane
                text={text}
                path={path || preview?.name || ""}
              />
            )}
          </div>
          {isImage ? (
            <div className="mt-2 flex shrink-0 items-center justify-between gap-4 text-xs text-muted tabular-nums">
              <span>
                {imageSize ? `${imageSize.width} × ${imageSize.height}` : ""}
              </span>
              <span className="text-ink">
                {image ? `${image.mime} | ${formatBytes(image.size)}` : "—"}
              </span>
            </div>
          ) : (
            <div className="mt-2 flex shrink-0 items-center justify-between gap-4 text-xs text-muted">
              <span>{lineCount} 行</span>
              <span className="inline-flex items-center gap-2 tabular-nums">
                <span
                  className={
                    needsNormalize ? "font-semibold text-danger" : "text-ink"
                  }
                >
                  {preview?.encoding || "—"}
                </span>
                <span>|</span>
                <span
                  className={
                    needsNormalize ? "font-semibold text-danger" : "text-ink"
                  }
                >
                  {preview?.lineEnding || "—"}
                </span>
              </span>
            </div>
          )}
        </div>
      </SheetPanel>
    </Sheet>
  );
}
