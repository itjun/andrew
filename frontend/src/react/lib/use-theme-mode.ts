import { useSyncExternalStore } from "react";
import type { ColorTheme, PaletteMode } from "./color-palettes";

export function readThemeSignature(): PaletteMode {
  if (typeof document === "undefined") return "light";
  const root = document.documentElement;
  return root.classList.contains("dark") ? "dark" : "light";
}

export function readColorTheme(): ColorTheme {
  if (typeof document === "undefined") return "classic";
  return document.documentElement.classList.contains("malt") ? "malt" : "classic";
}

/** 图表缓存键：明暗和麦芽黄任一变化都要变。 */
export function readThemeKey(): string {
  return `${readThemeSignature()}:${readColorTheme()}`;
}

// 系统外观和原生窗口通知都会改根节点，所有图表共用一个观察器。
const subscribers = new Set<() => void>();
let observer: MutationObserver | undefined;

function subscribe(listener: () => void) {
  if (!observer) {
    observer = new MutationObserver(() => subscribers.forEach(notify => notify()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  }
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
    if (!subscribers.size) {
      observer?.disconnect();
      observer = undefined;
    }
  };
}

/** 图表读取 CSS 色值后会缓存 option；明暗变化都必须重新构建。 */
export function useThemeSignature(): PaletteMode {
  return useSyncExternalStore(subscribe, readThemeSignature, () => "light" as const);
}

export function useThemeKey(): string {
  return useSyncExternalStore(subscribe, readThemeKey, () => "light:classic");
}
