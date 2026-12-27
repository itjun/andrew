import { AlertCircle, Info } from "lucide-react";
import type { ReactNode } from "react";
import { Button, confirmationGuard } from "@/react/components/ui/button";
import * as Alert from "@radix-ui/react-alert-dialog";
import { DialogFooter, DialogHeader, dialogClasses } from "./dialog";
import { create } from "zustand";
import { cn } from "@/react/lib/utils";

/*
  确认框 / 提示框，替代系统原生弹窗。

  - confirmDialog({...}) 返回 Promise<boolean>：点确认为 true，取消 / Esc / 点遮罩为 false。
  - alertDialog({...}) 只有一个「知道了」，关闭后 resolve。
  - 需要在应用根部挂一个 <DialogHost />；同一时刻只显示一个，后来的排队。
*/

type Theme = "info" | "warning" | "danger";

type DialogRequest = {
  kind: "confirm" | "alert";
  theme: Theme;
  title: string;
  body?: ReactNode;
  confirmText: string;
  cancelText: string;
  resolve: (ok: boolean) => void;
};

type DialogOptions = {
  title: string;
  body?: ReactNode;
  theme?: Theme;
  confirmText?: string;
  cancelText?: string;
};

const useQueue = create<DialogRequest[]>(() => []);

function enqueue(request: DialogRequest) {
  useQueue.setState((queue) => [...queue, request], true);
}

export function confirmDialog(options: DialogOptions, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(false);
    const request: DialogRequest = {
      kind: "confirm",
      theme: options.theme ?? "warning",
      title: options.title,
      body: options.body,
      confirmText: options.confirmText ?? "确定",
      cancelText: options.cancelText ?? "取消",
      resolve(ok) {
        signal?.removeEventListener("abort", cancel);
        resolve(ok);
      },
    };
    function cancel() {
      // 只撤回当前操作的确认。前面或后面可能还有其他页面的请求。
      useQueue.setState(queue => queue.filter(item => item !== request), true);
      resolve(false);
    }
    signal?.addEventListener("abort", cancel, { once: true });
    enqueue(request);
  });
}

export function alertDialog(options: DialogOptions): Promise<void> {
  return new Promise((resolve) => {
    enqueue({
      kind: "alert",
      theme: options.theme ?? "info",
      title: options.title,
      body: options.body,
      confirmText: options.confirmText ?? "知道了",
      cancelText: "",
      resolve: () => resolve(),
    });
  });
}

const THEME_ICON_CLASS: Record<Theme, string> = {
  info: "text-info",
  warning: "text-warn",
  danger: "text-danger",
};

export function DialogHost() {
  const current = useQueue((queue) => queue[0]);

  function close(ok: boolean) {
    if (!current || useQueue.getState()[0] !== current) return;
    useQueue.setState((queue) => queue.slice(1), true);
    current.resolve(ok);
  }

  return <ConfirmDialog {...current} open={!!current} onConfirm={() => close(true)} onClose={() => close(false)} />;
}

// 操作确认由调用方在请求成功后关闭。等待和失败期间保持原操作目标，避免再次选中其他行。
export function ConfirmDialog({
  open, kind = "operation", theme = "danger", title, body, confirmText, cancelText = "取消",
  isBusy = false, isConfirmDisabled = false, onConfirm, onClose, children,
}: DialogOptions & {
  open: boolean;
  confirmText: string;
  kind?: "operation" | "confirm" | "alert";
  isBusy?: boolean;
  isConfirmDisabled?: boolean;
  children?: ReactNode;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const isOperation = kind === "operation";
  const Icon = theme === "info" ? Info : AlertCircle;
  const confirmVariant = theme === "danger" && kind !== "alert" ? "danger" : "primary";

  function dismiss() {
    if (!isBusy) onClose();
  }

  return (
    <Alert.Root open={open} onOpenChange={next => { if (!next) dismiss(); }}>
      <Alert.Portal>
        <div className={dialogClasses.layer}>
          <Alert.Overlay className={dialogClasses.overlay} onClick={dismiss} />
          <Alert.Content
            aria-busy={isBusy || undefined}
            className={cn(dialogClasses.content, !isOperation && "w-[min(420px,calc(100vw-32px))]")}
            onOpenAutoFocus={event => { if (!isOperation) event.preventDefault(); }}
          >
            <div className="flex gap-3">
              {!isOperation && <Icon aria-hidden className={cn("mt-0.5 size-5 shrink-0", THEME_ICON_CLASS[theme])} strokeWidth={1.5} />}
              <DialogHeader>
                <Alert.Title className="text-base font-semibold text-foreground">{title}</Alert.Title>
                {body ? (
                  <Alert.Description className={isOperation ? "whitespace-pre-wrap" : "mt-2 text-sm break-words whitespace-pre-line text-muted"}>
                    {body}
                  </Alert.Description>
                ) : <Alert.Description className="sr-only">{title}</Alert.Description>}
              </DialogHeader>
            </div>
            {children}
            <DialogFooter>
              {kind !== "alert" && <Alert.Cancel asChild><Button {...confirmationGuard} disabled={isBusy}>{cancelText}</Button></Alert.Cancel>}
              <Button {...confirmationGuard} variant={confirmVariant} disabled={isBusy || isConfirmDisabled} autoFocus={!isOperation} onClick={onConfirm}>
                {confirmText}
              </Button>
            </DialogFooter>
          </Alert.Content>
        </div>
      </Alert.Portal>
    </Alert.Root>
  );
}
