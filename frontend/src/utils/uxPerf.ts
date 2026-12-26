/**
 * 记录后台调用次数。
 * 只写入 localStorage，不画到界面上。
 */

const KEY = "1pannel-ux-perf";

interface UxPerfState {
  startedAt: number;
  calls: number;
  byName: Record<string, number>;
}

const state: UxPerfState = {
  startedAt: Date.now(),
  calls: 0,
  byName: {},
};

let flushTimer = 0;

export function noteBackendCall(name: string) {
  state.calls += 1;
  state.byName[name] = (state.byName[name] || 0) + 1;
  scheduleFlush();
}

function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = window.setTimeout(() => {
    flushTimer = 0;
    flushUxPerf();
  }, 500);
}

function flushUxPerf() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* 隐私模式等写不进去时忽略 */
  }
}
