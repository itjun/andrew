import { useLayoutEffect, useRef, useState, type DependencyList } from "react";
import { copyText, type CopySource } from "@/utils/clipboard";
import { formatErr } from "@/utils/format";
import type { FlashMessage } from "./use-flash-message";

export async function copyWithFeedback(
  text: CopySource, flash: FlashMessage, success?: string,
  failure: (error: unknown) => string = error => `复制失败：${formatErr(error)}`,
) {
  try {
    await copyText(text);
    if (success) flash.showToast(success);
    else flash.clearError();
  } catch (error) {
    flash.showError(failure(error));
  }
}

export function copyIpWithFeedback(ip: string, flash: FlashMessage) {
  return copyWithFeedback(ip, flash, `已复制 ${ip}`, error => `复制失败: ${formatErr(error)}`);
}

export function useCopyFeedback(mode: "text" | "disk", resetOn: DependencyList) {
  const [result, setResult] = useState<{ copied?: string; isFailed: boolean }>();
  const [isBusy, setBusy] = useState(false);
  const pending = useRef<{ value: string; controller: AbortController }>(undefined);
  const timer = useRef<number>(undefined);

  useLayoutEffect(() => {
    setResult(undefined);
    setBusy(false);
    return () => {
      pending.current?.controller.abort();
      pending.current = undefined;
      clearTimeout(timer.current);
    };
  }, resetOn);

  async function copy(value: string) {
    if (!value || pending.current?.value === value) return;
    pending.current?.controller.abort();
    const controller = new AbortController();
    pending.current = { value, controller };
    // 磁盘列表共用一次反馈，开始复制时不重绘整张图和目录行。
    if (mode === "text") {
      clearTimeout(timer.current);
      setBusy(true);
    }
    const next = await copyText(value, controller.signal).then(
      () => ({ copied: value, isFailed: false }),
      () => ({ isFailed: true }),
    );
    if (controller.signal.aborted) return;
    pending.current = undefined;
    setResult(next);
    if (mode === "text") {
      setBusy(false);
      if (next.isFailed) return;
    }
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setResult(undefined), mode === "text" ? 1600 : 1400);
  }

  return { copy, copied: result?.copied, isFailed: result?.isFailed, isBusy };
}
