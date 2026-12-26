import { useMemo, useState } from "react";
import { toast } from "sonner";
import { create } from "zustand";
import { Notice } from "@/react/components/page";
import { TOAST_DISMISS_MS } from "@/react/lib/motion";

type Tone = "success" | "warning" | "error";
type Owner = symbol | string;
type Current = { id: number | string; owner: Owner; tone: Tone };

// Sonner 会短暂保留正在退场的节点。新结果到来后，旧节点立即交出内容与关闭按钮。
const useCurrent = create<Current | null>(() => null);

function OperationNotice({ id, text, tone, onClose, onHover }: {
  id: Current["id"];
  text: string;
  tone: Tone;
  onClose: () => void;
  onHover: (isOver: boolean) => void;
}) {
  const isCurrent = useCurrent(current => current?.id === id);
  if (!isCurrent) return null;
  return (
    <div onPointerDown={event => event.stopPropagation()}
      onMouseEnter={() => onHover(true)} onMouseLeave={() => onHover(false)}>
      <Notice text={text} tone={tone} onClose={onClose} />
    </div>
  );
}

function closeNotice(id: Current["id"]) {
  // 不等 Sonner 的退出动画，开始下一次操作时就清空提示内容。
  if (useCurrent.getState()?.id === id) useCurrent.setState(null, true);
  toast.dismiss(id);
}

function show(owner: Owner, tone: Tone, text: string, onDismiss?: () => void) {
  const previous = useCurrent.getState();
  if (previous) toast.dismiss(previous.id);

  function present(duration: number, currentId?: Current["id"]): Current["id"] {
    return toast.custom(id => (
      <OperationNotice id={id} text={text} tone={tone}
        onClose={() => {
          closeNotice(id);
          onDismiss?.();
        }}
        onHover={isOver => {
          if (tone !== "success" || useCurrent.getState()?.id !== id) return;
          if (toast.getToasts().some(item => item.id === id)) present(isOver ? Infinity : TOAST_DISMISS_MS, id);
        }}
      />
    ), { id: currentId, duration });
  }
  const id = present(tone === "success" ? TOAST_DISMISS_MS : Infinity);
  useCurrent.setState({ owner, id, tone }, true);
}

// 默认各来源只能清除自己的提示。传输等跨页任务可沿用同一来源。
export function useFlashMessage(source?: string) {
  const [local] = useState(() => Symbol());
  const owner = source ?? local;
  return useMemo(() => {
    function dismiss(tone?: Tone) {
      const current = useCurrent.getState();
      if (current?.owner === owner && (!tone || tone === current.tone)) closeNotice(current.id);
    }
    return {
      showToast: (text: string) => show(owner, "success", text),
      showError: (text: string, onDismiss?: () => void) => show(owner, "error", text, onDismiss),
      showWarn: (text: string) => show(owner, "warning", text),
      clearToast: () => dismiss("success"),
      clearError: () => dismiss("error"),
      clear: () => dismiss(),
    };
  }, [owner]);
}

export type FlashMessage = ReturnType<typeof useFlashMessage>;
