import type { ReactNode } from "react";
import type { monitor } from "@/api";
import { Notice } from "@/react/components/page";
import { TextCopy } from "@/react/components/text-reader";
import { Button } from "@/react/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "@/react/components/ui/dialog";
import { formatBytes, formatDurationLong } from "@/utils/format";

export function DetailPanel({
  title,
  onClose,
  children,
  actions,
  isBusy = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  actions?: ReactNode;
  isBusy?: boolean;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !isBusy) onClose();
      }}
    >
      <DialogContent aria-describedby={undefined} className="w-[min(640px,calc(100vw-32px))]">
        <DialogTitle>{title}</DialogTitle>
        <div className="mt-4 space-y-2 text-sm">{children}</div>
        <DialogFooter>
          {actions}
          <Button disabled={isBusy} onClick={onClose}>关闭</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DetailRow({ label, value, copyText }: { label: string; value: ReactNode; copyText?: string }) {
  return (
    <div className="flex gap-4">
      <span className="w-24 shrink-0 text-muted">{label}</span>
      <span className="min-w-0 break-all font-mono text-sm">
        {value ?? "—"}
        {copyText ? (
          <span className="ml-1 inline-flex align-middle text-muted">
            <TextCopy text={copyText} label={`复制${label}`} />
          </span>
        ) : null}
      </span>
    </div>
  );
}

export function ProcessDetails({ proc, runtime, detail, detailError, isCopyable }: {
  proc: monitor.RuntimeProc;
  runtime: string;
  detail?: monitor.JavaProcDetail | null;
  detailError?: string;
  isCopyable?: boolean;
}) {
  return (
    <>
      {detailError && <Notice text={`读取进程详情失败，${detailError}`} />}
      <DetailRow label="用户" value={proc.user || "—"} />
      {runtime !== "all" ? (
        <>
          <DetailRow label="部署" value={proc.deploy || "—"} />
          {proc.service ? <DetailRow label="systemd" value={proc.service} /> : null}
          {proc.container ? (
            <DetailRow
              label="容器"
              value={`${proc.container}（${proc.image || "镜像未知"}）`}
            />
          ) : null}
          <DetailRow label="入口" copyText={isCopyable ? proc.entry : undefined} value={proc.entry || "—"} />
          <DetailRow label="端口" value={(proc.ports || []).join("、") || "—"} />
        </>
      ) : null}
      <DetailRow
        label="CPU / 内存"
        value={`${proc.cpu.toFixed(2)}% / ${formatBytes(proc.rss)}（${proc.mem.toFixed(1)}%）`}
      />
      {runtime === "java" ? (
        <DetailRow
          label="堆"
          value={
            proc.xms || proc.xmx
              ? `${proc.xms ? formatBytes(proc.xms) : "默认"} ~ ${
                  proc.xmx ? formatBytes(proc.xmx) : "默认"
                }`
              : "未显式设置"
          }
        />
      ) : null}
      <DetailRow label="已运行" value={formatDurationLong(proc.elapsed)} />
      {detail && !detailError ? (
        <>
          <DetailRow label="工作目录" copyText={isCopyable ? detail.workDir : undefined} value={detail.workDir || "—（无权限）"} />
          <DetailRow label="可执行" value={detail.exePath || "—（无权限）"} />
          <DetailRow
            label="磁盘 IO"
            value={
              detail.readBytes || detail.writeBytes ? (
                <span className="tabular-nums">
                  <span className="io-readout-read">
                    读 {formatBytes(detail.readBytes)}
                  </span>
                  {" / "}
                  <span className="io-readout-write">
                    写 {formatBytes(detail.writeBytes)}
                  </span>
                </span>
              ) : (
                "—（无权限）"
              )
            }
          />
        </>
      ) : null}
      <DetailRow label="命令行" copyText={isCopyable ? proc.args : undefined} value={proc.args || "—"} />
    </>
  );
}
