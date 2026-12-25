import { AlertCircle, Info } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/react/components/ui/button";
import * as Alert from "@radix-ui/react-alert-dialog";
import { DialogFooter, DialogHeader } from "./dialog";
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

export function confirmDialog(options: DialogOptions): Promise<boolean> {
  return new Promise((resolve) => {
    enqueue({
      kind: "confirm",
      theme: options.theme ?? "warning",
      title: options.title,
      body: options.body,
      confirmText: options.confirmText ?? "确定",
      cancelText: options.cancelText ?? "取消",
      resolve,
    });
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

  const open = !!current;
  let Icon = AlertCircle;
  if (current?.theme === "info") {
    Icon = Info;
  }

  let confirmVariant: "primary" | "danger" = "primary";
  if (current?.theme === "danger" && current.kind === "confirm") {
    confirmVariant = "danger";
  }

  // 受控 open：关闭时保留 Dialog 根节点，避免 Radix 卸载后留下 body pointer-events:none
  return (
    <Alert.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) close(false);
      }}
    >
      {current ? (
        <Alert.Portal>
          <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
            <Alert.Overlay className="motion-dialog-overlay pointer-events-auto absolute inset-0 bg-scrim" onClick={() => close(false)} />
            <Alert.Content className="motion-dialog-content pointer-events-auto relative z-10 max-h-[calc(100vh-64px)] w-[min(420px,calc(100vw-32px))] overflow-auto rounded-panel border border-border bg-popover px-8 py-6 text-popover-foreground focus:outline-none"
              onOpenAutoFocus={(event) => event.preventDefault()}>
              <div className="flex gap-3">
                <Icon
                  aria-hidden
                  className={cn("mt-0.5 size-5 shrink-0", THEME_ICON_CLASS[current.theme])}
                  strokeWidth={1.5}
                />
                <DialogHeader>
                  <Alert.Title className="text-base font-semibold text-foreground">{current.title}</Alert.Title>
                  {current.body ? (
                    <Alert.Description className="mt-2 text-sm break-words whitespace-pre-line text-muted">
                      {current.body}
                    </Alert.Description>
                  ) : <Alert.Description className="sr-only">{current.title}</Alert.Description>}
                </DialogHeader>
              </div>
              <DialogFooter>
                {current.kind === "confirm" ? (
                  <Alert.Cancel asChild><Button>{current.cancelText}</Button></Alert.Cancel>
                ) : null}
                <Alert.Action asChild><Button variant={confirmVariant} autoFocus onClick={() => close(true)}>
                  {current.confirmText}
                </Button></Alert.Action>
              </DialogFooter>
            </Alert.Content>
          </div>
        </Alert.Portal>
      ) : null}
    </Alert.Root>
  );
}
