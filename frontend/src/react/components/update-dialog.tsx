import { Events } from "@wailsio/runtime";
import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/api";
import { Notice } from "@/react/components/page";
import { ReleaseNotes } from "@/react/components/release-notes";
import { Button } from "@/react/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/react/components/ui/dialog";
import {
  closeCheckFailDialog,
  closeUpdateDialog,
  closeUpdateResult,
  initializeAppUpdate,
  useAppUpdate,
} from "@/react/state/app-update";
import { formatBytes, formatErr } from "@/utils/format";
import { releaseNoteBody } from "@/utils/releaseNotes";

/*
  应用更新弹窗：
  - 可选更新：立即更新 / 稍后提醒（24 小时）/ 跳过此版本；可关闭。
  - 强制更新：当前版本低于最低支持版本时不可关闭，只能更新或退出应用。
  - 下载与安装进度在弹窗内以文字展示，完成后后端自动重启应用。
*/
export function UpdateDialog() {
  useEffect(() => initializeAppUpdate(), []);
  const { state, dialogOpen } = useAppUpdate();
  const [actionError, setActionError] = useState("");

  const forced = !!state?.hasUpdate && !!state.mandatory;
  // 受控 open：关闭时不要整棵 Dialog 卸载，否则 Radix 可能留下 body pointer-events:none
  const open = !!state && (forced || (dialogOpen && !!state.hasUpdate));

  useEffect(() => {
    if (!open) setActionError("");
  }, [open]);

  const busy = !!state && (state.status === "downloading" || state.status === "installing");
  const failed = !!state && state.status === "error";

  async function run(action: () => Promise<void>, close = false) {
    setActionError("");
    try {
      await action();
      if (close) closeUpdateDialog();
    } catch (e) {
      setActionError(formatErr(e));
    }
  }

  function dismiss() {
    if (forced) return;
    closeUpdateDialog();
  }

  const meta = state
    ? [
        `当前版本 ${state.current || "—"}`,
        state.releasedAt ? `发布于 ${formatDate(state.releasedAt)}` : "",
        state.size > 0 ? `安装包 ${formatBytes(state.size)}` : "",
      ]
        .filter(Boolean)
        .join("，")
    : "";

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) dismiss();
      }}
    >
      {state ? (
        <DialogContent
          className="flex max-h-[min(720px,calc(100dvh-32px))] w-[min(760px,calc(100vw-32px))] flex-col overflow-hidden"
          onEscapeKeyDown={(e) => {
            if (forced) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (forced || busy) e.preventDefault();
          }}
        >
          <DialogTitle>
            {forced ? `需要更新到 ${state.latest}` : `发现新版本 ${state.latest}`}
          </DialogTitle>
          <DialogDescription className="mt-1 text-sm text-muted tabular-nums">{meta}</DialogDescription>

          {forced ? (
            <div className="mt-4">
              <Notice
                tone="warning"
                text={`当前版本已停止支持（最低支持 ${state.minSupported}），更新后才能继续使用。`}
              />
            </div>
          ) : null}

          <div
            role="region"
            aria-label="更新日志"
            tabIndex={0}
            className="mt-4 min-h-0 overflow-y-auto overscroll-contain rounded-control bg-raised px-4 py-3 text-sm leading-6 break-words text-ink"
          >
            {[{ version: state.latest, notes: state.notes }, ...(state.previousNotes ?? [])].map((release) => (
              <section key={release.version} className="border-line not-first:mt-4 not-first:border-t not-first:pt-4">
                <h3 className="mb-1 text-base font-semibold tabular-nums">{release.version}</h3>
                <ReleaseNotes
                  text={releaseNoteBody(release.version, release.notes ?? "")}
                  onOpenLink={(href) => void api.openExternalURL(href)}
                />
              </section>
            ))}
          </div>

          {busy ? (
            <div className="mt-4 flex items-center gap-2 text-sm text-ink tabular-nums">
              <Loader2 aria-hidden className="size-4 shrink-0 animate-spin text-muted" strokeWidth={1.5} />
              {state.status === "installing" ? (
                <span>正在安装，完成后自动重启…</span>
              ) : (
                <span>
                  {progressText(state.downloaded, state.total)}
                  {state.error ? `，${state.error}` : ""}
                </span>
              )}
            </div>
          ) : null}

          {failed || actionError ? (
            <div className="mt-4">
              <Notice tone="error" text={`更新失败：${actionError || state.error}`} />
            </div>
          ) : null}

          <DialogFooter>
            {busy ? (
              <Button
                disabled={state.status === "installing"}
                onClick={() => void run(() => api.cancelUpdate())}
              >
                取消下载
              </Button>
            ) : forced ? (
              <>
                <Button onClick={() => void Events.Emit("app-quit-for-real")}>退出应用</Button>
                <Button variant="primary" autoFocus onClick={() => void run(() => api.startUpdate())}>
                  {failed ? "重试" : "立即更新"}
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="ghost"
                  onClick={() => void run(() => api.skipUpdateVersion(state.latest), true)}
                >
                  跳过此版本
                </Button>
                <Button onClick={() => void run(() => api.remindUpdateLater(), true)}>稍后提醒</Button>
                <Button variant="primary" autoFocus onClick={() => void run(() => api.startUpdate())}>
                  {failed ? "重试" : "立即更新"}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

/*
  更新检查失败弹窗：连不上更新源时引导用户打开发布页手动下载。
  后端一次运行只发一次 update-check-failed，不会随 6 小时轮询反复打扰。
*/
export function UpdateCheckFailDialog() {
  const { state, failOpen } = useAppUpdate();
  // 受控 open：点「关闭」只改 failOpen，让 Radix 走 open=false 清理遮罩与 body 样式
  const open = !!state && failOpen && !!state.checkFailed && !state.hasUpdate;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) closeCheckFailDialog();
      }}
    >
      {state ? (
        <DialogContent className="w-[min(460px,calc(100vw-32px))]">
          <DialogTitle>无法检查应用更新</DialogTitle>
          <DialogDescription className="mt-1 text-sm text-muted">
            连接更新服务器失败，暂时无法确认是否有新版本。
          </DialogDescription>

          {state.error ? (
            <div className="mt-4">
              <Notice tone="error" text={state.error} />
            </div>
          ) : null}

          <div className="mt-4 text-sm text-ink">
            可以打开发布页，用系统浏览器手动下载最新版本的安装包。
          </div>

          <DialogFooter>
            <Button onClick={closeCheckFailDialog}>关闭</Button>
            {state.releaseUrl ? (
              <Button
                variant="primary"
                autoFocus
                onClick={() => void api.openExternalURL(state.releaseUrl)}
              >
                打开发布页
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

/*
  托盘「检查更新」结果弹窗：没有新版本、检查失败或正在更新时，后端发
  update-tray-result 事件，在主窗口内弹消息框反馈（原生对话框独立窗口
  的图标显示异常，已弃用）。
*/
export function UpdateResultDialog() {
  const { result } = useAppUpdate();

  return (
    <Dialog
      open={!!result}
      onOpenChange={(next) => {
        if (!next) closeUpdateResult();
      }}
    >
      {result ? (
        <DialogContent className="w-[min(460px,calc(100vw-32px))]">
          <DialogTitle>{result.title}</DialogTitle>
          <DialogDescription className="mt-1 text-sm text-muted break-words">
            {result.message}
          </DialogDescription>
          <DialogFooter>
            <Button variant="primary" autoFocus onClick={closeUpdateResult}>
              确定
            </Button>
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

function progressText(done: number, total: number): string {
  if (total > 0) {
    const pct = Math.min(100, Math.floor((done / total) * 100));
    return `正在下载 ${pct}%，${formatBytes(done)} / ${formatBytes(total)}`;
  }
  return `正在下载 ${formatBytes(done)}`;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
