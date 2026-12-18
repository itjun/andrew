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

function subscribe(listener: () => void) {
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}

/** 图表读取 CSS 色值后会缓存 option；明暗变化都必须重新构建。 */
export function useThemeSignature(): PaletteMode {
  return useSyncExternalStore(subscribe, readThemeSignature, () => "light" as const);
}

export function useThemeKey(): string {
  return useSyncExternalStore(subscribe, readThemeKey, () => "light:classic");
}
