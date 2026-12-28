import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { submitOnce } from "@/react/lib/submit-once";
import { Progress } from "@/react/components/ui/progress";
import { Label } from "@/react/components/ui/label";
import { Input } from "@/react/components/ui/input";
import { useQuery } from "@tanstack/react-query";
import { Events, type CancellablePromise } from "@wailsio/runtime";
import { Download, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { flushSync } from "react-dom";
import { api } from "@/api";
import { Button } from "@/react/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "@/react/components/ui/dialog";
import { Notice } from "@/react/components/page";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { formatErr } from "@/utils/format";

type ExportProgress = {
  phase: string;
  date?: string;
  done: number;
  total: number;
  files: number;
  skipped: number;
  available: number;
  required: number;
  reserve: number;
};
type ExportEvent = { scope?: "local"; host: string; requestID: string; progress: ExportProgress };

function bytes(value: number): string {
  return value >= 1024 ** 3
    ? `${(value / 1024 ** 3).toFixed(2)} GiB`
    : `${(value / 1024 ** 2).toFixed(1)} MiB`;
}

const localPath = z.string().trim().regex(/^(?:\/|[A-Za-z]:[\\/]|\\\\)/);
const remotePath = z.string().trim().startsWith("/");
const localDirectories = z.object({ logDir: localPath, temporaryDir: localPath });
const remoteDirectories = z.object({ logDir: remotePath, temporaryDir: remotePath });

type ExportTarget =
  | { isLocal: true; logPath?: string; host?: never; connectionId?: never }
  | { isLocal?: false; host: string; connectionId: string; logPath?: never };

export function NginxLogDownload({ host = "", connectionId = "", isLocal = false, logPath }: ExportTarget) {
  const [open, setOpen] = useState(false);
  const submitLock = useRef(false);
  const initialLog = isLocal ? logPath?.replace(/[\\/][^\\/]*$/, "") ?? "" : "/var/log/nginx";
  const { register, setValue, handleSubmit, formState: { isValid, touchedFields } } = useForm({
    resolver: zodResolver(isLocal ? localDirectories : remoteDirectories),
    defaultValues: { logDir: initialLog, temporaryDir: isLocal ? "" : "/var/tmp" },
    mode: "onChange",
  });
  const isUsingDefaults = isLocal && !touchedFields.temporaryDir;
  const defaults = useQuery({
    queryKey: ["local-nginx-log-export-defaults"],
    queryFn: () => api.localSysNginxLogExportDefaults(),
    enabled: isUsingDefaults,
    staleTime: Infinity, retry: false, networkMode: "always",
  });
  const [busy, setBusy] = useState(false);
  const [cancelRequested, setCancelRequested] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [checked, setChecked] = useState<ExportProgress | null>(null);
  const [exportMessage, setMessage] = useState<string | null>(null);
  const message = exportMessage ?? (isUsingDefaults && defaults.error ? formatErr(defaults.error) : null);
  const flash = useFlashMessage();
  const dialog = useRef<HTMLDivElement>(null);
  const task = useRef<CancellablePromise<string> | null>(null);
  const requestID = useRef("");
  const cancelling = useRef(false);
  useEffect(() => {
    if (isLocal && initialLog && !open && !touchedFields.logDir) {
      setValue("logDir", initialLog, { shouldValidate: true });
    }
  }, [initialLog, isLocal, open, setValue, touchedFields.logDir]);

  useEffect(() => {
    if (isUsingDefaults && defaults.data) {
      setValue("temporaryDir", defaults.data.temporaryDir ?? "", { shouldValidate: true });
    }
  }, [defaults.data, isUsingDefaults, setValue]);

  // 只有手动输入才算编辑。单纯移开焦点仍可接收系统默认值，主动清空则保留空值。
  function directory(name: "logDir" | "temporaryDir") {
    const { ref } = register(name);
    return {
      name, ref,
      onChange(event: ChangeEvent<HTMLInputElement>) {
        setValue(name, event.currentTarget.value, { shouldTouch: true, shouldValidate: true });
        setChecked(null);
        setMessage(null);
      },
    };
  }

  useEffect(() => {
    const off = Events.On("nginx-log-progress", (event: { data?: ExportEvent }) => {
      const data = event.data;
      if (!data || (data.scope === "local") !== isLocal || data.host !== host || data.requestID !== requestID.current) return;
      setProgress(data.progress);
      if (data.progress.phase === "checked") setChecked(data.progress);
    });
    return () => {
      off();
      requestID.current = "";
      task.current?.cancel();
      task.current = null;
    };
  }, [host, connectionId, isLocal]);

  function showDialog() {
    if (requestID.current) return;
    flushSync(() => {
      setOpen(true);
      setMessage(null);
      setProgress(null);
      setChecked(null);
      flash.clear();
    });
  }

  const start = submitOnce(submitLock, handleSubmit(async ({ logDir, temporaryDir }) => {
    // 先同步占住这次请求，再绘制界面或打开系统保存窗口。
    if (requestID.current) return;
    const id = crypto.randomUUID();
    requestID.current = id;
    cancelling.current = false;
    flushSync(() => {
      setBusy(true);
      setCancelRequested(false);
      setMessage(null);
      setProgress(null);
      setChecked(null);
      flash.clear();
    });
    dialog.current?.scrollTo({ top: 0 });
    dialog.current?.focus({ preventScroll: true });
    try {
      // 先让忙碌蒙层画出来，再打开可能卡住 webview 的系统窗口。
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      if (requestID.current !== id) return;
      if (cancelling.current) {
        setMessage("导出已取消。");
        return;
      }
      const pending = isLocal
        ? api.localSysExportNginxLogs(logDir, temporaryDir, id)
        : api.pickAndDownloadNginxLogs(host, logDir, temporaryDir, id, connectionId);
      task.current = pending;
      const path = await pending;
      if (requestID.current === id && path) {
        setOpen(false);
        flash.showToast(`日志已保存：${path}`);
      }
    } catch (error) {
      if (requestID.current === id) {
        setMessage(cancelling.current ? "导出已取消，正在清理临时文件。" : formatErr(error));
      }
    } finally {
      if (requestID.current === id) {
        task.current = null;
        requestID.current = "";
        setBusy(false);
      }
    }
  }));

  function cancel() {
    if (!requestID.current || cancelling.current) return;
    cancelling.current = true;
    flushSync(() => setCancelRequested(true));
    task.current?.cancel();
  }

  const phase = progress?.phase;
  let status = isLocal ? "选择保存位置…" : "选择保存位置并连接主机…";
  if (phase === "compressing") {
    status = "正在压缩日志…";
  } else if (phase === "downloading") {
    status = "正在导出压缩包…";
  } else if (phase === "complete") {
    status = "正在校验并保存…";
  } else if (phase === "checked") {
    status = "空间检查通过，开始压缩…";
  } else if (phase === "checking") {
    status = "正在检查日志与磁盘空间…";
  }
  if (phase === "saving") status = "正在保存压缩包…";
  const percent = progress?.total ? Math.min(100, progress.done / progress.total * 100) : 0;

  return (
    <>
      <Button size="sm" disabled={open || busy} aria-haspopup="dialog" aria-expanded={open} onClick={showDialog}>
        <Download className="size-4" />导出日志
      </Button>
      <Dialog open={open} onOpenChange={(value) => { if (!requestID.current) setOpen(value); }}>
        <DialogContent aria-describedby={undefined} ref={dialog} className={`w-[min(560px,calc(100vw-32px))] ${busy ? "overflow-hidden" : ""}`} aria-busy={busy}
          onEscapeKeyDown={(event) => { if (requestID.current) event.preventDefault(); }}
          onPointerDownOutside={(event) => { if (requestID.current) event.preventDefault(); }}>
          <DialogTitle>导出 Nginx 日志</DialogTitle>
          <div inert={busy} aria-hidden={busy || undefined}>
            <div className="mt-4 flex flex-col gap-4 text-sm">
              <Label className="flex flex-col gap-2">
                <span>{isLocal ? "本机日志目录" : "远程日志目录"}</span>
                <Input className="h-9 w-full rounded-control px-3 font-mono text-sm text-ink disabled:text-muted" disabled={busy} {...directory("logDir")} />
              </Label>
              <Label className="flex flex-col gap-2">
                <span>{isLocal ? "本机压缩临时目录" : "远程压缩临时目录"}</span>
                <Input className="h-9 w-full rounded-control px-3 font-mono text-sm text-ink disabled:text-muted" disabled={busy} {...directory("temporaryDir")} />
              </Label>
              {checked ? (
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 tabular-nums">
                  <dt className="text-muted">文件修改日期</dt><dd>{checked.date}（主机时间）</dd>
                  <dt className="text-muted">选中文件大小</dt><dd>{bytes(checked.total)}，{checked.files} 个文件</dd>
                  <dt className="text-muted">磁盘可用</dt><dd>{bytes(checked.available)}</dd>
                  <dt className="text-muted">压缩空间预算</dt><dd>{bytes(checked.required)}</dd>
                  <dt className="text-muted">安全预留</dt><dd>{bytes(checked.reserve)}</dd>
                  {checked.skipped > 0 ? <><dt className="text-muted">已跳过文件</dt><dd>{checked.skipped} 个日志文件非当天修改或不是普通文件</dd></> : null}
                </dl>
              ) : null}
              {message ? <Notice tone={cancelling.current ? "info" : "error"} text={message} /> : null}
            </div>
            <DialogFooter>
              <Button disabled={busy} onClick={() => setOpen(false)}>关闭</Button>
              <Button variant="primary" onClick={start} disabled={busy || !isValid}>导出</Button>
            </DialogFooter>
          </div>
          {busy ? (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-6 rounded-panel bg-surface/95 px-8 py-6">
              <div role="status" aria-live="polite" className="flex w-full flex-col gap-3 text-sm">
                <div className="flex items-center justify-center gap-2"><LoaderCircle className="size-4 animate-spin text-accent" />{cancelRequested ? "正在取消导出…" : status}</div>
                {checked ? (
                  <>
                    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 tabular-nums">
                      <dt className="text-muted">文件修改日期</dt><dd className="text-right">{checked.date}（主机时间）</dd>
                      <dt className="text-muted">选中文件大小</dt><dd className="text-right">{bytes(checked.total)}，{checked.files} 个文件</dd>
                    </dl>
                    {checked.skipped > 0 ? <p className="text-center text-xs text-muted">{checked.skipped} 个日志文件非当天修改或不是普通文件，仅打包符合条件的文件。</p> : null}
                  </>
                ) : null}
                {phase === "compressing" || phase === "downloading" || phase === "saving" ? (
                  <>
                    <Progress className="h-2 rounded-control bg-raised" value={percent}
                      aria-label={phase === "compressing" ? "压缩进度" : "保存进度"} aria-valuenow={Math.round(percent)} />
                    <span className="text-center text-xs text-muted tabular-nums">
                      {phase === "compressing" ? "已压缩" : "已保存"} {bytes(progress?.done || 0)} / {bytes(progress?.total || 0)}，{percent.toFixed(0)}%
                    </span>
                  </>
                ) : null}
              </div>
              <Button disabled={cancelRequested} onClick={cancel}>{cancelRequested ? "正在取消" : "取消导出"}</Button>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
