import { Events } from "@wailsio/runtime";
import { api } from "@/api";
import type { main } from "@/api";
import { applySystemAppearanceHint, appearanceToNativeMode, readSettings } from "@/react/state/settings";

function isDesktopWindow(): boolean {
  const host = window as Window & { _wails?: { environment?: { OS?: string } } };
  return !!host._wails?.environment?.OS && location.pathname === "/";
}

let generation = 0;

// Wails 在页面导航完成后才用 ExecJS 注入 window._wails.environment（runtime.Core），
// 前端模块脚本必然先于它执行；等注入完成事件再判定，超时则按浏览器预览处理。
const runtimeConfigReadyEvent = "wails:runtime-config-ready";

function whenDesktopKnown(timeoutMs: number): Promise<boolean> {
  if (isDesktopWindow()) return Promise.resolve(true);
  if (typeof window.addEventListener !== "function") return Promise.resolve(false);
  return new Promise((resolve) => {
    const finish = (desktop: boolean) => {
      clearTimeout(timer);
      window.removeEventListener(runtimeConfigReadyEvent, onReady);
      resolve(desktop);
    };
    const timer = setTimeout(() => finish(isDesktopWindow()), timeoutMs);
    const onReady = () => finish(isDesktopWindow());
    window.addEventListener(runtimeConfigReadyEvent, onReady);
  });
}

function apply(state: main.WindowThemeState) {
  const root = document.documentElement;
  root.dataset.windowMaterial = state.effective;
  root.style.background = state.effective !== "classic" ? "transparent" : "var(--color-canvas)";
}

async function painted() {
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

export function initializeWindowTheme(): () => void {
  const ownGeneration = ++generation;
  const active = () => ownGeneration === generation;
  let revision = -1;
  function applyLatest(state: main.WindowThemeState) {
    if (state.revision < revision) return;
    revision = state.revision;
    apply(state);
  }
  let retry: ReturnType<typeof setTimeout> | undefined;
  let stopThemeEvents: () => void = () => {};
  let stopAppearanceEvents: () => void = () => {};
  void (async () => {
    const desktop = await whenDesktopKnown(2000);
    if (!active()) return;
    if (!desktop) {
      apply({ effective: "classic", supported: false,
        reason: "浏览器预览使用经典外观", revision: 0 });
      return;
    }
    const refresh = async (attempt = 0) => {
      try {
        // Colour mode is an independent saved preference; sync it before revealing the window.
        await api.setThemeAppearance(appearanceToNativeMode(readSettings().appearance));
        const state = await api.getWindowThemeState();
        if (!active()) return;
        applyLatest(state);
        await painted();
        if (!active()) return;
        const ready = await api.windowThemeReady(state.revision);
        if (!ready && attempt < 5) retry = setTimeout(() => void refresh(attempt + 1), 250);
      } catch {
        // Backend timeout displays the classic skeleton. Retry without blocking React or startup.
        if (active() && attempt < 5) retry = setTimeout(() => void refresh(attempt + 1), 500);
      }
    };
    stopThemeEvents = Events.On("window-theme-changed", (event: { data?: main.WindowThemeState }) => {
      if (!active() || !event.data) return;
      applyLatest(event.data);
      if (event.data.reason.includes("初始化超时")) {
        clearTimeout(retry);
        retry = setTimeout(() => void refresh(), 250);
      }
    });
    // Linux 的 WebKitGTK 对 prefers-color-scheme 翻转是否派发 matchMedia change
    // 事件随版本而异（2.54 实测会发，早期版本不发），跟随系统的实时切换以它为准。
    stopAppearanceEvents = Events.On("system-appearance-changed", (event: { data?: boolean }) => {
      if (!active() || typeof event.data !== "boolean") return;
      applySystemAppearanceHint(event.data);
    });
    void refresh();
  })();
  return () => {
    generation++;
    clearTimeout(retry);
    stopThemeEvents();
    stopAppearanceEvents();
  };
}
