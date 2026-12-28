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
  const [reviewedRevision, setReviewedRevision] = useState("");
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);
  const isOpen = !!target;
  const path = target?.path || "";
  const isImage = isImageFileName(target?.name || "");
  const source = target?.source;
  const isLocal = source === "local";
  const client = useQueryClient();
  const queryKey = ["file-preview", source, isLocal ? "" : host, path, isLocal ? "" : connectionId];
  const file = useQuery({
    queryKey, enabled: isOpen, gcTime: 0, retry: false, networkMode: "always",
    refetchOnWindowFocus: false, refetchOnReconnect: false,
    queryFn: async () => {
      if (isImage) {
        const image = isLocal ? await api.readLocalFileImage(path) : await api.readFileImage(host, path, connectionId);
        return { image };
      }
      const preview = isLocal ? await api.readLocalFilePreview(path) : await api.readFilePreview(host, path, connectionId);
      return { preview };
    },
  });

  // 关闭抽屉不代表写入取消。重开同一文件仍要防重，迟到的结果只更新对应文件。
  const isConverting = useIsMutating({ mutationKey: queryKey }) > 0;
  const normalize = useMutation({
    mutationKey: queryKey, gcTime: 0, retry: false, networkMode: "always",
    mutationFn: async (revision: string) => {
      const preview = isLocal ? await api.normalizeLocalFileToLinux(path, revision) : await api.normalizeFileToLinux(host, path, connectionId, revision);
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
    setReviewedRevision("");
    setImageSize(null);
  }, [host, source, path, connectionId]);

  const isLoading = file.isFetching;
  const data = !isLoading && !file.isError ? file.data : undefined;
  const preview = data?.preview;
  const image = data?.image;
  const isNormalizationNeeded = !!preview?.needsNormalize && !!path;
  const normalizeError = normalize.isError && isNormalizationNeeded ? formatErr(normalize.error) : "";
  const isConversionDisabled = isConverting || preview?.isTruncated || !preview?.revision || normalizeError.includes("请重新预览");
  const isNormalizeConfirmed = !!reviewedRevision && reviewedRevision === preview?.revision;
  const readError = file.isError ? formatErr(file.error) : "";
  const text = readError ? `读取失败: ${readError}` : preview?.content ?? "";
  const lines = useMemo(() => splitTextLines(text), [text]);
  let error = isImage && readError ? text : readError;
  if (normalizeError) error = `转换失败: ${normalizeError}`;

  function refresh() {
    setReviewedRevision("");
    setImageSize(null);
    normalize.reset();
    void file.refetch();
  }

  function normalizeToLinux() {
    if (!isNormalizationNeeded || isConversionDisabled || client.isMutating({ mutationKey: queryKey })) return;
    if (!isNormalizeConfirmed) {
      setReviewedRevision(preview.revision);
      return;
    }
    normalize.mutate(reviewedRevision, {
      onSuccess: () => setReviewedRevision(""),
      onError: (err) => { if (isTimeout(formatErr(err)) || formatErr(err).includes("请重新预览")) setReviewedRevision(""); },
    });
  }

  // 挂到 body，避免页面动效的堆叠上下文让顶栏浮在蒙层上方。
  return (
    <Sheet open={isOpen} onClose={onClose} returnFocus={target?.pane} label={preview?.name || target?.name || "预览"} closeLabel="关闭预览">
      <SheetPanel
        className="h-full w-1/2 min-w-[320px] border-l border-line bg-surface"
      >
        <SheetHeader>
          <SheetTitle>
            {preview?.name || target?.name || "预览"}
          </SheetTitle>
          <CurrentTextRefresh
            onRefresh={refresh}
            refreshing={isLoading}
            disabled={!target || isConverting}
          />
          <Button size="sm" onClick={onClose}>
            关闭
          </Button>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col px-3 pb-3">
          {preview?.isTruncated || isNormalizationNeeded ? (
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-surface bg-warn-soft px-3 py-2 text-sm text-warn">
              {preview?.isTruncated ? <span>文件超过 512 KiB，仅预览前 512 KiB，不能转换。</span> : (
                <span>
                  当前不是 Linux 标准格式（期望 UTF-8 + LF）：编码{" "}
                  <strong>{preview?.encoding || "—"}</strong>，换行{" "}
                  <strong>{preview?.lineEnding || "—"}</strong>。
                  {isNormalizeConfirmed
                    ? " 写前会备份为「原文件名.bak.时间戳」。确认转换？"
                    : ""}
                </span>
              )}
              <div className="flex gap-2">
                {isNormalizeConfirmed ? (
                  <Button
                    size="sm"
                    onClick={() => {
                      setReviewedRevision("");
                    }}
                  >
                    取消
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="primary"
                  {...confirmationGuard}
                  disabled={isConversionDisabled}
                  onClick={normalizeToLinux}
                >
                  {isConverting
                    ? "转换中"
                    : isNormalizeConfirmed
                      ? "转换并保存"
                      : "转换为 UTF-8 / LF"}
                </Button>
              </div>
            </div>
          ) : null}
          {error ? <p className="mb-2 text-sm text-danger">{error}</p> : null}
          <div className="min-h-0 flex-1 overflow-hidden bg-graphite">
            {isLoading ? (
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
                lines={lines}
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
              <span>{lines.length} 行</span>
              <span className="inline-flex items-center gap-2 tabular-nums">
                <span
                  className={
                    isNormalizationNeeded ? "font-semibold text-danger" : "text-ink"
                  }
                >
                  {preview?.encoding || "—"}
                </span>
                <span>|</span>
                <span
                  className={
                    isNormalizationNeeded ? "font-semibold text-danger" : "text-ink"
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
