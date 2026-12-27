import { expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { paletteTokens } from "../src/react/lib/color-palettes";

const classes = new Set<string>();
const variables = new Map<string, string>();
const values = new Map<string, string>([[
  "ipannel.settings.v1",
  JSON.stringify({ appearance: "light", colorTheme: "nope", fontSize: 15, colorPalette: "rose-mint" }),
]]);
let isSystemDark = false;
const root = {
  dataset: {} as Record<string, string>,
  style: {
    setProperty: (name: string, value: string) => variables.set(name, value),
    removeProperty: (name: string) => variables.delete(name),
  },
  classList: {
    add: (...names: string[]) => names.forEach((name) => classes.add(name)),
    remove: (...names: string[]) => names.forEach((name) => classes.delete(name)),
    contains: (name: string) => classes.has(name),
  },
};
Object.assign(globalThis, {
  document: { documentElement: root, body: { style: root.style } },
  window: { matchMedia: () => ({ matches: isSystemDark, addEventListener: () => {}, removeEventListener: () => {} }) },
  location: { pathname: "/" },
  localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  },
  getComputedStyle: () => ({ getPropertyValue: (key: string) => variables.get(key) ?? "" }),
});
mock.module("@/api", () => ({ api: { setThemeAppearance: async () => {}, setNotifySubs: async () => {} } }));
const settings = await import("../src/react/state/settings");
const { readThemeKey, readThemeSignature } = await import("../src/react/lib/use-theme-mode");
const { applySavedFont } = await import("../src/react/lib/utils");

test("无效主题回退白蓝，明暗和字号保留", () => {
  expect(settings.readSettings().colorTheme).toBe("classic");
  expect(settings.readSettings().appearance).toBe("light");
  expect(settings.readSettings().fontSize).toBe(15);
  expect(settings.readSettings()).not.toHaveProperty("colorPalette");
  expect(classes.has("malt")).toBe(false);
  expect(readThemeSignature()).toBe("light");
  expect(readThemeKey()).toBe("light:classic");
  expect(variables.get("--color-primary")).toBe(paletteTokens("light")["--color-primary"]);
});

test("麦芽黄立即上色，并和明暗分开保存", () => {
  settings.updateSettings({ colorTheme: "malt" });
  const saved = JSON.parse(values.get("ipannel.settings.v1")!);
  expect(saved.colorTheme).toBe("malt");
  expect(saved).not.toHaveProperty("colorPalette");
  expect(settings.readSettings().appearance).toBe("light");
  expect(classes.has("malt")).toBe(true);
  expect(variables.get("--color-rail")).toBe("#f7f6ee");
  expect(variables.get("--color-surface")).toBe("#fffefa");
  expect(variables.get("--color-sidebar")).toBe("#fafaf7");
  expect(variables.get("--color-primary")).toBe("#fcc96b");
  expect(variables.get("--color-on-accent")).toBe("#31230c");
  expect(variables.get("--color-link")).toBe("#9a6310");
  expect(variables.get("--color-nav-selected-icon")).toBe("#e8971c");
  expect(variables.get("--meter-ok")).toBe("#2ba471");
  expect(readThemeKey()).toBe("light:malt");
  expect(readThemeSignature()).toBe("light");
  settings.updateSettings({ appearance: "dark" });
  expect(settings.readSettings().colorTheme).toBe("malt");
  expect(variables.get("--color-canvas")).toBe("#161410");
  expect(readThemeKey()).toBe("dark:malt");
  expect(readThemeSignature()).toBe("dark");
});

test("改回非法值和恢复默认都回到白蓝", () => {
  settings.updateSettings({ colorTheme: "nope" as "malt" });
  expect(settings.readSettings().colorTheme).toBe("classic");
  expect(settings.readSettings().appearance).toBe("dark");
  expect(classes.has("malt")).toBe(false);
  expect(variables.has("--color-nav-selected-icon")).toBe(false);
  expect(variables.get("--color-primary")).toBe(paletteTokens("dark")["--color-primary"]);
  isSystemDark = true;
  settings.updateSettings({ colorTheme: "malt", appearance: "system" });
  expect(readThemeKey()).toBe("dark:malt");
  settings.resetAppearance();
  expect(settings.readSettings().colorTheme).toBe("classic");
  expect(settings.readSettings().appearance).toBe("system");
  expect(classes.has("malt")).toBe(false);
  expect(readThemeSignature()).toBe("dark");
  expect(readThemeKey()).toBe("dark:classic");
});

test("外观重置只恢复五项，保留通知、终端、磁盘和机柜布局", () => {
  settings.updateSettings({
    appearance: "light", colorTheme: "malt", fontFamily: "Arial", monoFontFamily: "Menlo", fontSize: 17,
    notifyEnabled: true, alertWarnPercent: 65, terminalOpenMode: "window", terminalApp: "ghostty", diskChart: "treemap",
    hostHomeRacks: [{ id: "one", name: "第一个机柜", groups: ["app"] }],
  });
  const before = settings.readSettings();
  const { appearance, colorTheme, fontFamily, monoFontFamily, fontSize } = settings.SETTINGS_DEFAULTS;
  settings.resetAppearance();
  expect(settings.readSettings()).toEqual({ ...before, appearance, colorTheme, fontFamily, monoFontFamily, fontSize });
});

test("首屏助手按已存主题铺色，坏值仍回白蓝", () => {
  values.set("ipannel.settings.v1", JSON.stringify({ appearance: "dark", colorTheme: "malt" }));
  applySavedFont();
  expect(readThemeKey()).toBe("dark:malt");
  expect(variables.get("--color-sidebar")).toBe("#2b2721");
  values.set("ipannel.settings.v1", JSON.stringify({ appearance: "light", colorTheme: "latte" }));
  applySavedFont();
  expect(readThemeKey()).toBe("light:classic");
  expect(variables.get("--color-surface")).toBe(paletteTokens("light")["--color-surface"]);
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  expect(html).toContain('if (theme !== "malt") theme = "classic"');
  expect(html).toContain('theme === "malt" ? " malt" : ""');
  expect(html).toContain("#fffefa");
  expect(html).toContain("#f7f6ee");
  expect(html).toContain("html.dark.malt");
});
