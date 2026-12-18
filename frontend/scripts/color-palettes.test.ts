import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { contrastRatio } from "./color-contrast";
import { paletteTokens } from "../src/react/lib/color-palettes";

const css = readFileSync(new URL("../src/react/styles/globals.css", import.meta.url), "utf8");

test("启动、运行时和独立看板共用企微向亮蓝角色", () => {
  const light = css.match(/@theme static \{([^}]+)}/)![1];
  const dark = css.match(/html\.dark,\s*html\.board-http,\s*\.board-mode,\s*\.board-dialog \{([^}]+)}/)![1];
  for (const [mode, source] of [["light", light], ["dark", dark]] as const) {
    const definitions = Object.fromEntries(Array.from(source.matchAll(/^  (--[\w-]+): ([^;]+);/gm), match => [match[1], match[2]]));
    expect(definitions).toMatchObject(paletteTokens(mode));
  }
  expect(paletteTokens("light")).toMatchObject({
    "--color-rail": "#e9eaee", "--color-sidebar": "#f7f8fc", "--color-canvas": "#f7f8fc",
    "--color-surface": "#ffffff",
    "--color-primary": "#3373da", "--color-primary-hover": "#4c90f8", "--color-primary-active": "#2b66c7",
    "--color-nav-selected": "#4576e3", "--color-nav-selected-text": "#ffffff",
    "--color-rail-selected": "#dce6f4", "--color-rail-selected-text": "#4c90f8",
  });
  expect(paletteTokens("dark")).toMatchObject({
    "--color-sidebar": "#272b34", "--color-canvas": "#181818", "--color-surface": "#242424",
    "--color-primary": "#4c90f8", "--color-primary-hover": "#2f6fd6", "--color-primary-active": "#7eb0ff",
    "--color-nav-selected": "#4576e3", "--color-nav-selected-text": "#ffffff",
    "--color-rail-selected": "#1a2f4d", "--color-rail-selected-text": "#4c90f8",
  });
});

test("A 区半透明底色保持可读", () => {
  for (const mode of ["light", "dark"] as const) {
    const colors = paletteTokens(mode);
    const solid = colors["--color-rail"];
    const translucent = colors["--color-rail-translucent"];
    const components = translucent.match(/^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/);
    expect(components, mode).not.toBeNull();
    const channels = [1, 3, 5].map((offset) => Number.parseInt(solid.slice(offset, offset + 2), 16));
    expect(components!.slice(1, 4).map(Number)).toEqual(channels);
    const opacity = Number(components![4]);
    expect(opacity).toBeLessThanOrEqual(0.75);
    for (const backdrop of [0, 128, 255]) {
      const blended = channels.map((channel) => Math.round(channel * opacity + backdrop * (1 - opacity)));
      const background = `#${blended.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
      for (const foreground of ["--color-ink", "--color-shell-muted", "--color-shell-accent"] as const) {
        expect(contrastRatio(colors[foreground], background), `${mode} ${foreground} on A`).toBeGreaterThanOrEqual(4.5);
      }
    }
  }
});

for (const mode of ["light", "dark"] as const) {
  test(`${mode}: readable text, controls and health graphics`, () => {
    const colors = paletteTokens(mode);
    const surfaces = ["--color-rail", "--color-canvas", "--color-toolbar", "--color-surface", "--color-raised", "--color-item-hover", "--color-item-selected"];
    const check = (foreground: string, background: string, minimum: number) => {
      expect(contrastRatio(colors[foreground as `--${string}`], colors[background as `--${string}`]), `${foreground} on ${background}`).toBeGreaterThanOrEqual(minimum);
    };
    for (const surface of surfaces) {
      for (const foreground of ["--color-ink", "--color-muted", "--color-link", "--color-success-text", "--color-warn", "--color-danger", "--color-info"]) check(foreground, surface, 4.5);
      check("--color-accent-focus", surface, 3);
    }
    check("--color-on-accent", "--color-primary", 4.5);
    check("--color-on-accent-hover", mode === "light" ? "--color-primary" : "--color-primary-hover", 4.5);
    check("--color-on-accent", "--color-primary-active", 4.5);
    // B 会话行实底白字 ≥ 3:1；A 仅图标变蓝（无色块），跟企微同色约 2.7:1。
    check("--color-nav-selected-text", "--color-nav-selected", 3);
    check("--color-rail-selected-text", "--color-rail-selected", 2.5);
    check("--color-on-danger", "--color-danger-fill", 4.5);
    check("--color-info", "--color-accent-soft", 4.5);
    check("--color-item-selected-text", "--color-item-selected", 4.5);
    // 文本选区独立于弱选中浅底；暗色相对 surface ≥ 3:1，选区字用实白（见 globals ::selection）。
    expect(contrastRatio(mode === "dark" ? "#ffffff" : colors["--color-ink"], colors["--color-selection"]), `${mode} selection text`)
      .toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(colors["--color-selection"], colors["--color-surface"]), `${mode} selection on surface`)
      .toBeGreaterThanOrEqual(mode === "dark" ? 3 : 1.5);
    expect(contrastRatio(colors["--color-selection"], colors["--color-surface"]))
      .toBeGreaterThan(contrastRatio(colors["--color-item-selected"], colors["--color-surface"]));
    expect(colors["--color-card-track"]).toBe(colors["--meter-off"]);
    check("--color-success-text", "--color-success-soft", 4.5);
    for (const [background, foreground] of [
      ["--color-info-soft", "--color-info"],
      ["--color-info-soft-hover", "--color-info"],
      ["--color-warn-soft", "--color-warn"],
      ["--color-warn-soft-hover", "--color-warn"],
      ["--color-danger-soft", "--color-danger"],
      ["--color-danger-soft-hover", "--color-danger"],
    ] as const) {
      for (const text of [foreground, "--color-ink", "--color-muted"] as const) check(text, background, 4.5);
    }
    check("--color-tooltip-text", "--color-tooltip", 4.5);
    for (const foreground of ["--meter-ok", "--meter-warn", "--meter-danger"]) check(foreground, "--color-surface", 3);
    for (const background of ["--color-surface", "--color-raised", "--color-item-selected", "--meter-off"]) {
      for (const direction of ["--color-io-read", "--color-io-write"]) check(direction, background, 3);
    }
    expect(new Set([colors["--meter-ok"], colors["--meter-warn"], colors["--meter-danger"]]).size).toBe(3);
    expect(Object.values(colors).every((color) => /^#[0-9a-f]{6}$|^rgba\(/.test(color))).toBe(true);
  });
}

test("麦芽黄样式和色板一致，白蓝默认值不变", () => {
  const light = css.match(/html\.malt \{([^}]+)}/)![1];
  const dark = css.match(/html\.dark\.malt,\s*html\.board-http\.malt,\s*html\.malt \.board-mode,\s*html\.malt \.board-dialog \{([^}]+)}/)![1];
  for (const [mode, source] of [["light", light], ["dark", dark]] as const) {
    const definitions = Object.fromEntries(Array.from(source.matchAll(/^  (--[\w-]+): ([^;]+);/gm), match => [match[1], match[2]]));
    expect(definitions).toMatchObject(paletteTokens(mode, "malt"));
  }
  expect(paletteTokens("light", "malt")).toMatchObject({
    "--color-canvas": "#fffefa",
    "--color-surface": "#fffefa",
    "--color-toolbar": "#fffefa",
    "--color-rail": "#f7f6ee",
    "--color-sidebar": "#fafaf7",
    "--color-panel": "#fef8ec",
    "--color-item-selected": "#fef3dc",
    "--color-nav-selected": "#fef3dc",
    "--color-tab-selected": "#fef3dc",
    "--color-item-selected-text": "#915b09",
    "--color-nav-selected-text": "#915b09",
    "--color-rail-selected-text": "#e8971c",
    "--color-nav-selected-icon": "#e8971c",
    "--meter-off": "#f2ecde",
    "--color-link": "#9a6310",
    "--color-ink": "#20201c",
    "--color-muted": "#66655b",
    "--color-line": "#e9e7da",
    "--color-primary": "#fcc96b",
    "--color-on-accent": "#31230c",
    "--meter-ok": "#2ba471",
  });
  expect(paletteTokens("light")).toMatchObject({ "--color-primary": "#3373da", "--color-nav-selected": "#4576e3" });
  expect(paletteTokens("dark", "malt")["--color-primary"]).toBe("#fcc96b");
  expect(paletteTokens("dark", "malt")["--meter-ok"]).toBe("#059465");
  expect(paletteTokens("dark", "malt")["--color-graphite"]).toBe("#181818");
});

for (const mode of ["light", "dark"] as const) {
  test(`malt ${mode}: readable text and confirmed accent`, () => {
    const colors = paletteTokens(mode, "malt");
    const surfaces = ["--color-rail", "--color-canvas", "--color-toolbar", "--color-surface", "--color-raised", "--color-item-hover", "--color-item-selected"];
    const check = (foreground: string, background: string, minimum: number) => {
      expect(contrastRatio(colors[foreground as `--${string}`], colors[background as `--${string}`]), `${foreground} on ${background}`).toBeGreaterThanOrEqual(minimum);
    };
    for (const surface of surfaces) {
      for (const foreground of ["--color-ink", "--color-muted", "--color-link", "--color-success-text", "--color-warn", "--color-danger", "--color-info"]) check(foreground, surface, 4.5);
      check("--color-accent-focus", surface, 3);
    }
    check("--color-on-accent", "--color-primary", 4.5);
    check("--color-on-accent-hover", mode === "light" ? "--color-primary" : "--color-primary-hover", 4.5);
    check("--color-on-accent", "--color-primary-active", 4.5);
    check("--color-nav-selected-text", "--color-nav-selected", 3);
    // 确认稿的选中图标 #e8971c 落在浅奶油底上，比白蓝图标的 2.5 略低。
    check("--color-rail-selected-text", "--color-rail-selected", mode === "light" ? 2 : 2.5);
    check("--color-on-danger", "--color-danger-fill", 4.5);
    check("--color-info", "--color-accent-soft", 4.5);
    check("--color-item-selected-text", "--color-item-selected", 4.5);
    expect(contrastRatio(mode === "dark" ? "#ffffff" : colors["--color-ink"], colors["--color-selection"]), `${mode} selection text`).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(colors["--color-selection"], colors["--color-surface"]), `${mode} selection on surface`).toBeGreaterThanOrEqual(mode === "dark" ? 3 : 1.5);
    expect(colors["--color-card-track"]).toBe(colors["--meter-off"]);
    const levels = ["--meter-ok", "--meter-warn", "--meter-danger"] as const;
    expect(levels.map(key => colors[key])).toEqual(levels.map(key => paletteTokens(mode)[key]));
    expect(new Set(levels.map(key => colors[key])).size).toBe(3);
    for (const key of levels) check(key, "--color-surface", 3);
  });
}
