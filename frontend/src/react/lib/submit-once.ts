import type { RefObject, SyntheticEvent } from "react";
import { create } from "zustand";

// 页面卸载会丢掉本地锁。删除和结束进程按实际操作目标跨页面互斥，批量操作一次占用全部目标。
const usePending = create<ReadonlySet<string>>(() => new Set());

export function useIsSubmitting(keys: readonly string[]) {
  return usePending(pending => keys.some(key => pending.has(key)));
}

export function processKeys(host: string, pid?: number) {
  return pid ? [JSON.stringify(["process", host, pid])] : [];
}

// React Hook Form 的 isSubmitting 在下一次渲染才可见。校验前先同步占用，同一操作的所有入口共用一把锁。
export function submitOnce(lock: RefObject<boolean>, submit: () => Promise<void>, keys: readonly string[] = []) {
  return async (event?: SyntheticEvent) => {
    event?.preventDefault();
    if (lock.current || keys.some(key => usePending.getState().has(key))) return;
    lock.current = true;
    if (keys.length) usePending.setState(pending => new Set([...pending, ...keys]), true);
    try {
      await submit();
    } finally {
      lock.current = false;
      if (keys.length) {
        const remaining = new Set(usePending.getState());
        for (const key of keys) remaining.delete(key);
        usePending.setState(remaining, true);
      }
    }
  };
}
