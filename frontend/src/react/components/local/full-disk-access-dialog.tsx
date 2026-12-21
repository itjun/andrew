import { ArrowUpRight, ChevronRight, Clock3, FolderOpen, RefreshCw, Shield, X } from "lucide-react";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import appIcon from "@/react/assets/appicon.png";
import { FlashNotices, Notice } from "@/react/components/page";
import { Button } from "@/react/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/react/components/ui/dialog";
import { cn } from "@/react/lib/utils";
import type { useLocalStorageScan } from "./use-local-storage-scan";

type Props = { scan: ReturnType<typeof useLocalStorageScan> };

function Step({ number, children }: { number: number; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-full bg-info-soft text-xs font-semibold text-info">
        {number}
      </span>
      <div className="min-w-0 text-sm leading-6">{children}</div>
    </li>
  );
}

function SettingsSteps({ scan }: Props) {
  const { flow, dialog, statusQuery } = scan;
  const path = statusQuery.data?.appBundlePath;
  const isTopLevel = statusQuery.data?.fullDiskAccessDeepLinkTopLevel || dialog.error;
  return (
    <ol className="mt-5 space-y-4">
      <Step number={1}>
        {isTopLevel ? (
          <>在「隐私与安全」中点<strong className="font-semibold">「完全磁盘访问权限」</strong></>
        ) : (
          <>确认已进入<strong className="font-semibold">「完全磁盘访问权限」</strong>页面</>
        )}
      </Step>
      <Step number={2}>
        打开 <strong className="font-semibold">Andrew</strong> 的开关，按提示选择访问范围
        <p className="mt-1 text-xs leading-5 text-muted">列表里没有 Andrew 时，点「＋」，从「应用程序」中选择 Andrew。</p>
        {path && (
          <details className="group mt-1 text-xs">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-control text-link focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
              <ChevronRight aria-hidden size={16} strokeWidth={1.5} className="group-open:rotate-90" />
              找不到 Andrew？
            </summary>
            <div className="mt-1 flex flex-wrap items-center gap-2 bg-raised px-3 py-2 rounded-control">
              <code className="min-w-0 flex-1 basis-40 select-text font-mono leading-5 break-all">{path}</code>
              <Button variant="plain" className="gap-1 text-link disabled:opacity-50"
                disabled={!!dialog.action} onClick={() => void flow.reveal(path)}>
                <FolderOpen aria-hidden size={16} strokeWidth={1.5} />
                {dialog.action === "reveal" ? "正在定位…" : "在访达中显示"}
              </Button>
            </div>
          </details>
        )}
      </Step>
      <Step number={3}>
        如果系统要求退出，先保存工作，再选<strong className="font-semibold">「现在退出」</strong>或「退出并重新打开」。授权后 Andrew 会自动重开。
      </Step>
    </ol>
  );
}

export function FullDiskAccessDialog({ scan }: Props) {
  const { flow, flash, statusQuery, trigger } = scan;
  // 退出动画结束前保留原来的内容和位置。
  const lastOpen = useRef(scan.dialog);
  const isOpen = scan.dialog.phase !== "closed";
  const dialog = isOpen ? scan.dialog : lastOpen.current;
  useLayoutEffect(() => {
    if (isOpen) lastOpen.current = scan.dialog;
  }, [isOpen, scan.dialog]);
  const { phase, intent, action } = dialog;
  const isScan = intent === "scan";
  const isIntro = phase === "intro";
  const isRestart = phase === "restart";
  const isGuide = !isIntro && !isRestart;
  const isBusy = !!action;
  const isChecking = action === "check";
  const isReopening = action === "restart";
  const isUnknown = statusQuery.data?.fullDiskAccessUnknown;
  const title = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (isOpen) title.current?.focus({ preventScroll: true });
  }, [isOpen, isIntro, isRestart]);
  const cancel = isRestart ? flow.cancelRestart : flow.close;
  const check = (
    <Button variant="plain" className="shrink-0 gap-1.5 text-link disabled:opacity-50"
      disabled={isBusy} onClick={() => void flow.check("manual")}>
      <RefreshCw aria-hidden size={16} strokeWidth={1.5} className={isChecking ? "motion-safe:animate-spin" : ""} />
      {isChecking ? "正在检查…" : "重新检查"}
    </Button>
  );

  return (
    <>
      <FlashNotices flash={flash} />
      <Dialog open={isOpen} onOpenChange={(open) => { if (!open) cancel(); }}>
        <DialogContent
          className={cn(
            "w-[min(480px,calc(100vw-32px))] px-6 max-[440px]:px-4",
            isGuide && "min-[1120px]:ml-auto min-[1120px]:mr-6",
          )}
          onPointerDownOutside={(event) => {
            // 点击窗口空白处切回 Andrew 时，保留本次申请和扫描意图。
            if (!isGuide) return;
            event.preventDefault();
            void flow.check("focus");
          }}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            if (!trigger.current && document.activeElement instanceof HTMLElement) trigger.current = document.activeElement;
            title.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus({ preventScroll: true });
            trigger.current = null;
          }}
        >
          <div className="flex items-center gap-3">
            <img src={appIcon} alt="" draggable={false} className="size-10 shrink-0" />
            <DialogTitle ref={title} tabIndex={-1} className="flex-1 text-base font-semibold text-ink outline-none">
              {isRestart ? "重新打开 Andrew？"
                : isIntro ? (isScan ? "要扫描受保护的目录吗？" : "完全磁盘访问权限")
                : "在系统设置中为 Andrew 授权"}
            </DialogTitle>
            <Button variant="icon" aria-label={isRestart ? "取消重启" : "关闭"} disabled={isReopening} onClick={cancel}>
              <X size={16} strokeWidth={1.5} aria-hidden />
            </Button>
          </div>

          {isRestart ? (
            <DialogDescription className="mt-4 text-sm leading-6 text-ink">
              重启会中断正在进行的连接和传输，请先保存工作。
              {isScan ? "重新打开后，如果权限已生效，会自动开始扫描。" : "重新打开后会回到本页检查权限。"}
            </DialogDescription>
          ) : isIntro ? (
            <>
              <DialogDescription className="mt-4 text-sm leading-6 text-ink">
                {isScan
                  ? "开启「完全磁盘访问权限」，Andrew 就能统计桌面、文稿和下载等目录的空间占用。权限生效后会自动开始扫描。"
                  : "开启后，Andrew 可以统计桌面、文稿和下载等受保护目录的空间占用。重新扫描时才会更新结果。"}
              </DialogDescription>
              <p className="mt-4 flex items-start gap-2 text-sm leading-6 text-muted">
                <Shield aria-hidden className="mt-1 shrink-0" size={16} strokeWidth={1.5} />
                这项权限也允许读写邮件和信息等私人数据。磁盘扫描在本机进行，不会修改你的文件。
              </p>
              {(isUnknown || dialog.error) && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm">
                  {!dialog.error && "暂时无法确认当前权限。"}{check}
                </div>
              )}
            </>
          ) : (
            <>
              <DialogDescription className="mt-2 text-sm leading-6 text-muted">
                {phase === "paused"
                  ? "设置完成后，切回 Andrew 或点「重新检查」。"
                  : isScan ? "权限生效后会自动扫描。只开放了部分文件夹时，也可选择下方的「仅扫描可访问目录」。"
                  : "权限生效后会返回本页。重新扫描时才会更新结果。"}
              </DialogDescription>
              <SettingsSteps scan={scan} />
              <div className="mt-5 border-t border-line pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span role="status" className="flex items-center gap-2">
                    <Clock3 aria-hidden size={16} strokeWidth={1.5} className="shrink-0 text-muted" />
                    {action === "settings" ? "正在打开系统设置…"
                      : phase === "waiting" ? "正在自动检查权限"
                      : phase === "paused" && dialog.isRestored ? "重新打开后仍未确认权限"
                      : phase === "paused" ? "自动检查已暂停"
                      : "仍未检测到权限，正在继续检查"}
                  </span>
                  {check}
                </div>
                {phase === "unchanged" && !dialog.isRestored && statusQuery.data?.appBundlePath && (
                  <p className="mt-2 text-xs leading-5 text-muted">
                    如果已开启但选了「稍后」，可
                    <Button variant="plain" className="text-link disabled:opacity-50" disabled={isBusy} onClick={flow.confirmRestart}>
                      重启 Andrew…
                    </Button>
                  </p>
                )}
              </div>
            </>
          )}
          {dialog.error && (
            <div className="mt-4">
              <Notice text={dialog.error} />
              {dialog.detail && (
                <details className="mt-2 text-xs leading-5 text-muted">
                  <summary className="cursor-pointer">查看原因</summary>
                  <p className="select-text break-all">{dialog.detail}</p>
                </details>
              )}
            </div>
          )}
          {dialog.isRestoreUnavailable && !dialog.error && (
            <div className="mt-4"><Notice tone="warning" text="无法保存本次操作。重启后请手动返回本页。" /></div>
          )}
          <DialogFooter className="flex-wrap">
            {isRestart ? (
              <>
                <Button disabled={isReopening} onClick={flow.cancelRestart}>取消</Button>
                <Button disabled={isReopening} variant="primary" onClick={() => void flow.restart()}>
                  {isReopening ? "正在重启…" : "重启 Andrew"}
                </Button>
              </>
            ) : (
              <>
                {isScan ? (
                  <Button disabled={isBusy} onClick={flow.scanLimited}>仅扫描可访问目录</Button>
                ) : (
                  <Button onClick={flow.close}>稍后再说</Button>
                )}
                <Button variant="primary" disabled={isBusy} onClick={() => void flow.openSettings()}>
                  {action === "settings" ? "正在打开…" : isIntro || dialog.error ? "打开系统设置" : "返回系统设置"}
                  <ArrowUpRight aria-hidden size={16} strokeWidth={1.5} />
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
