import { useSyncExternalStore } from "react";
import { api, type notifysubs } from "@/api";
import { applyColorPalette, type ColorTheme } from "@/react/lib/color-palettes";
import { USAGE_DANGER, USAGE_WARN } from "@/react/lib/usage-tone";
import {
  ALL_ALERT_KINDS,
  normalizeAlertLevels,
  type AlertStartLevel,
  type LoadWindow,
  type ResourceAlertKind,
} from "@/utils/alerts";
import { bindAlertBandsSettings } from "@/utils/alert-bands";
import { hostRackRows, parseHostRacks, type HostRack } from "@/utils/hostRacks";

/** 某主机覆盖的资源告警分档 */
export type HostResourceAlertBands = {
  warn: number;
  danger: number;
  diskAvailWarnGb: number;
  diskAvailDangerGb: number;
};

const STORAGE_KEY = "ipannel.settings.v1";

/**
 * 字体值的约定见 lib/fonts.ts：空串 = 系统默认（不写覆盖变量，globals.css 回落到 --font-sans / --font-mono）。
 * 下面两串是历史版本的「默认」选项值，读取旧配置时视为「从未改过字体」，迁到空串。
 */
const LEGACY_DEFAULT_FONT =
  '"Helvetica Neue", Helvetica, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", Arial, sans-serif';
const LEGACY_SYSTEM_FONT =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", "PingFang SC", sans-serif';

export type AppearancePref = "light" | "dark" | "system";
export type ResolvedAppearance = "light" | "dark";
export type DiskChart = "sunburst" | "treemap";

export type AlertContentKind = ResourceAlertKind | "app" | "cert";
export type NotifyContentField =
  | "hostName"
  | "metric"
  | "threshold"
  | "value"
  | "service";

export type AppSettings = {
  appearance: AppearancePref;
  /** 白蓝 classic / 麦芽黄 malt，与明暗模式分开存 */
  colorTheme: ColorTheme;
  /** 界面字体：菜单、侧栏、按钮、主机名、表格普通文字等；空串 = 系统默认 */
  fontFamily: string;
  /** 等宽字体：IP、版本号、数值、路径、日志、配置编辑器；空串 = 系统默认 */
  monoFontFamily: string;
  fontSize: number;
  notifyEnabled: boolean;
  wecomWebhook: string;
  systemNotifyEnabled: boolean;
  inAppNotifyEnabled: boolean;
  alertContentKinds: AlertContentKind[];
  notifyRecoverEnabled: boolean;
  /** 每类资源指标订阅的档位（可同时订阅警告和危险）；两档都订时，升到危险档再推一次 */
  alertLevels: Record<ResourceAlertKind, AlertStartLevel[]>;
  /** 连续几次采样都达到该档才推送（回落同理），每次 5 秒 */
  alertSustain: number;
  /** 告警未回落时每隔几分钟重复提醒；0 = 不重复 */
  alertRepeatMinutes: number;
  /** 负载告警取哪个平均窗口 */
  alertLoadWindow: LoadWindow;
  /** 全局默认：警告档占比 */
  alertWarnPercent: number;
  /** 全局默认：危险档占比 */
  alertDangerPercent: number;
  /** 全局默认：磁盘可用警告 GB */
  alertDiskAvailWarnGb: number;
  /** 全局默认：磁盘可用危险 GB */
  alertDiskAvailDangerGb: number;
  notifyContentFields: NotifyContentField[];
  hostResourceNotifySubs: Record<string, ResourceAlertKind[]>;
  javaSubscriptions: notifysubs.JavaSubscription[];
  hostAppNotifySubs: Record<string, string[]>;
  /** 仅存已覆盖阈值的主机；缺省键 = 用全局默认 */
  hostResourceAlertBands: Record<string, HostResourceAlertBands>;
  /** 首页主机列表的分组排布：每排一组 group id，从上到下、从左到右 */
  hostHomeRows: string[][];
  /** 有稳定身份和名称的机柜；旧版二维布局在读取时迁移。 */
  hostHomeRacks: HostRack[];
  /** 终端打开方式：tab=最近窗口新标签页（默认），window=新窗口。只对支持该选项的终端生效 */
  terminalOpenMode: "tab" | "window";
  /** 设置页选中的终端 id，空字符串表示用本机默认项 */
  terminalApp: string;
  /** 磁盘占用图：扇形或方格。本机与远程共用 */
  diskChart: DiskChart;
};

export const SETTINGS_DEFAULTS: AppSettings = {
  appearance: "system",
  colorTheme: "classic",
  fontFamily: "",
  monoFontFamily: "",
  fontSize: 14,
  notifyEnabled: false,
  wecomWebhook: "",
  systemNotifyEnabled: true,
  inAppNotifyEnabled: true,
  alertContentKinds: [...ALL_ALERT_KINDS, "app", "cert"],
  notifyRecoverEnabled: true,
  alertLevels: {
    cpu: ["danger"],
    mem: ["danger"],
    disk: ["danger"],
    load: ["danger"],
    net: ["danger"],
    diskio: ["danger"],
  },
  alertSustain: 1,
  alertRepeatMinutes: 0,
  alertLoadWindow: "load1",
  alertWarnPercent: USAGE_WARN,
  alertDangerPercent: USAGE_DANGER,
  alertDiskAvailWarnGb: 10,
  alertDiskAvailDangerGb: 5,
  notifyContentFields: ["hostName", "metric", "threshold", "value", "service"],
  hostResourceNotifySubs: {},
  javaSubscriptions: [],
  hostAppNotifySubs: {},
  hostResourceAlertBands: {},
  hostHomeRows: [],
  hostHomeRacks: parseHostRacks(undefined, []),
  terminalOpenMode: "tab",
  terminalApp: "",
  diskChart: "sunburst",
};

export const ALERT_SUSTAIN_RANGE = { min: 1, max: 12 } as const;
export const ALERT_REPEAT_RANGE = { min: 0, max: 1440 } as const;
export const ALERT_PERCENT_RANGE = { min: 1, max: 99 } as const;
export const ALERT_DISK_AVAIL_GB_RANGE = { min: 1, max: 10_000 } as const;

let current = loadSettings();
const listeners = new Set<() => void>();
let mediaQuery: MediaQueryList | null = null;
let mediaListener: (() => void) | null = null;

function parseAppearance(value: unknown): AppearancePref {
  if (value === "light" || value === "dark" || value === "system") {
    return value;
  }
  return SETTINGS_DEFAULTS.appearance;
}

function parseColorTheme(value: unknown): ColorTheme {
  return value === "malt" || value === "classic" ? value : "classic";
}

function parseDiskChart(value: unknown): DiskChart {
  return value === "treemap" ? "treemap" : "sunburst";
}

function parseHostHomeRows(value: unknown): string[][] {
  if (!Array.isArray(value)) return [];
  const rows: string[][] = [];
  for (const row of value) {
    if (!Array.isArray(row)) continue;
    rows.push(row.filter((id): id is string => typeof id === "string"));
  }
  return rows;
}

function parseAlertLevels(value: unknown): AppSettings["alertLevels"] {
  const out = { ...SETTINGS_DEFAULTS.alertLevels };
  if (!value || typeof value !== "object") return out;
  const raw = value as Record<string, unknown>;
  for (const kind of ALL_ALERT_KINDS) out[kind] = normalizeAlertLevels(raw[kind]);
  return out;
}

function clampInt(value: unknown, range: { min: number; max: number }, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.round(value), range.min), range.max);
}

function parseLoadWindow(value: unknown): LoadWindow {
  return value === "load5" || value === "load15" ? value : "load1";
}

function parseAlertPercents(warnRaw: unknown, dangerRaw: unknown): {
  alertWarnPercent: number;
  alertDangerPercent: number;
} {
  let warn = clampInt(warnRaw, ALERT_PERCENT_RANGE, SETTINGS_DEFAULTS.alertWarnPercent);
  let danger = clampInt(dangerRaw, ALERT_PERCENT_RANGE, SETTINGS_DEFAULTS.alertDangerPercent);
  if (warn >= danger) {
    warn = SETTINGS_DEFAULTS.alertWarnPercent;
    danger = SETTINGS_DEFAULTS.alertDangerPercent;
  }
  return { alertWarnPercent: warn, alertDangerPercent: danger };
}

function parseDiskAvailGb(warnRaw: unknown, dangerRaw: unknown): {
  alertDiskAvailWarnGb: number;
  alertDiskAvailDangerGb: number;
} {
  let warnGb = clampInt(warnRaw, ALERT_DISK_AVAIL_GB_RANGE, SETTINGS_DEFAULTS.alertDiskAvailWarnGb);
  let dangerGb = clampInt(dangerRaw, ALERT_DISK_AVAIL_GB_RANGE, SETTINGS_DEFAULTS.alertDiskAvailDangerGb);
  if (warnGb <= dangerGb) {
    warnGb = SETTINGS_DEFAULTS.alertDiskAvailWarnGb;
    dangerGb = SETTINGS_DEFAULTS.alertDiskAvailDangerGb;
  }
  return { alertDiskAvailWarnGb: warnGb, alertDiskAvailDangerGb: dangerGb };
}

function parseHostResourceAlertBands(value: unknown): Record<string, HostResourceAlertBands> {
  if (!value || typeof value !== "object") return {};
  const out: Record<string, HostResourceAlertBands> = {};
  for (const [host, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!host || !raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const { alertWarnPercent, alertDangerPercent } = parseAlertPercents(item.warn, item.danger);
    const { alertDiskAvailWarnGb, alertDiskAvailDangerGb } = parseDiskAvailGb(
      item.diskAvailWarnGb,
      item.diskAvailDangerGb,
    );
    out[host] = {
      warn: alertWarnPercent,
      danger: alertDangerPercent,
      diskAvailWarnGb: alertDiskAvailWarnGb,
      diskAvailDangerGb: alertDiskAvailDangerGb,
    };
  }
  return out;
}

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...SETTINGS_DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<AppSettings> & {
      hostCertNotifySubs?: unknown;
      colorPalette?: unknown;
      startupPage?: unknown;
      diskIncludeFree?: unknown;
    };
    delete parsed.hostCertNotifySubs;
    delete parsed.colorPalette;
    delete parsed.startupPage;
    delete parsed.diskIncludeFree;
    if (parsed.terminalApp === "1agent") parsed.terminalApp = "natty";
    let fontFamily = SETTINGS_DEFAULTS.fontFamily;
    if (
      typeof parsed.fontFamily === "string" &&
      parsed.fontFamily !== LEGACY_DEFAULT_FONT &&
      parsed.fontFamily !== LEGACY_SYSTEM_FONT
    ) {
      // 用户自己选过的字体照旧尊重；不在当前系统列表里时设置页显示为「自定义」
      fontFamily = parsed.fontFamily;
    }
    let monoFontFamily = SETTINGS_DEFAULTS.monoFontFamily;
    if (typeof parsed.monoFontFamily === "string") {
      monoFontFamily = parsed.monoFontFamily;
    }
    return {
      ...SETTINGS_DEFAULTS,
      ...parsed,
      fontFamily,
      monoFontFamily,
      appearance: parseAppearance(parsed.appearance),
      colorTheme: parseColorTheme(parsed.colorTheme),
      alertContentKinds:
        parsed.alertContentKinds || SETTINGS_DEFAULTS.alertContentKinds,
      notifyContentFields:
        parsed.notifyContentFields || SETTINGS_DEFAULTS.notifyContentFields,
      alertLevels: parseAlertLevels(parsed.alertLevels),
      alertSustain: clampInt(parsed.alertSustain, ALERT_SUSTAIN_RANGE, SETTINGS_DEFAULTS.alertSustain),
      alertRepeatMinutes: clampInt(
        parsed.alertRepeatMinutes,
        ALERT_REPEAT_RANGE,
        SETTINGS_DEFAULTS.alertRepeatMinutes,
      ),
      alertLoadWindow: parseLoadWindow(parsed.alertLoadWindow),
      ...parseAlertPercents(parsed.alertWarnPercent, parsed.alertDangerPercent),
      ...parseDiskAvailGb(parsed.alertDiskAvailWarnGb, parsed.alertDiskAvailDangerGb),
      hostResourceNotifySubs: parsed.hostResourceNotifySubs || {},
      javaSubscriptions: Array.isArray(parsed.javaSubscriptions) ? parsed.javaSubscriptions : [],
      hostAppNotifySubs: parsed.hostAppNotifySubs || {},
      hostResourceAlertBands: parseHostResourceAlertBands(parsed.hostResourceAlertBands),
      hostHomeRows: parseHostHomeRows(parsed.hostHomeRows),
      hostHomeRacks: parseHostRacks(parsed.hostHomeRacks, parseHostHomeRows(parsed.hostHomeRows)),
      terminalOpenMode:
        parsed.terminalOpenMode === "window" ? "window" : "tab",
      terminalApp: typeof parsed.terminalApp === "string" ? parsed.terminalApp : "",
      diskChart: parseDiskChart(parsed.diskChart),
    };
  } catch {
    return { ...SETTINGS_DEFAULTS };
  }
}

export function resolveAppearance(pref: AppearancePref): ResolvedAppearance {
  if (pref === "light" || pref === "dark") {
    return pref;
  }
  if (typeof window === "undefined" || !window.matchMedia) {
    return "light";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

/** 把偏好映射到原生窗口外观 API（跟随系统用 auto）。 */
export function appearanceToNativeMode(pref: AppearancePref): string {
  if (pref === "system") {
    return "auto";
  }
  return pref;
}

export function applyAppearanceToDocument(
  appearance: AppearancePref,
  fontFamily?: string,
  fontSize?: number,
  monoFontFamily?: string,
  forcedResolved?: ResolvedAppearance,
  colorTheme: ColorTheme = "classic",
) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const resolved = forcedResolved ?? resolveAppearance(appearance);
  root.classList.remove("light", "dark");
  root.classList.add(resolved);
  root.style.colorScheme = resolved;
  applyColorPalette(root, resolved, colorTheme);
  root.style.background = root.dataset.windowMaterial && root.dataset.windowMaterial !== "classic" ? "transparent" : "var(--color-canvas)";
  if (typeof fontFamily === "string") {
    if (fontFamily) {
      root.style.setProperty("--app-font-family", fontFamily);
      document.body.style.fontFamily = fontFamily;
    } else {
      // 系统默认：清掉覆盖，让 .react-root 回落到 var(--font-sans)
      root.style.removeProperty("--app-font-family");
      document.body.style.fontFamily = "";
    }
  }
  if (typeof monoFontFamily === "string") {
    if (monoFontFamily) {
      root.style.setProperty("--app-font-mono", monoFontFamily);
    } else {
      // 系统默认：清掉覆盖，--font-mono 回落到系统等宽栈
      root.style.removeProperty("--app-font-mono");
    }
  }
  if (typeof fontSize === "number" && Number.isFinite(fontSize)) {
    root.style.setProperty("--app-font-size", `${fontSize}px`);
    document.body.style.fontSize = `${fontSize}px`;
  }
}

function stopSystemAppearanceWatch() {
  if (mediaQuery && mediaListener) {
    mediaQuery.removeEventListener("change", mediaListener);
  }
  mediaQuery = null;
  mediaListener = null;
}

function syncSystemAppearanceWatch(pref: AppearancePref) {
  stopSystemAppearanceWatch();
  if (pref !== "system" || typeof window === "undefined" || !window.matchMedia) {
    return;
  }
  mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
  mediaListener = () => {
    applyAppearanceToDocument(
      current.appearance,
      current.fontFamily,
      current.fontSize,
      current.monoFontFamily,
      undefined,
      current.colorTheme,
    );
  };
  mediaQuery.addEventListener("change", mediaListener);
}

function applySettings(settings: AppSettings) {
  applyAppearanceToDocument(
    settings.appearance,
    settings.fontFamily,
    settings.fontSize,
    settings.monoFontFamily,
    undefined,
    settings.colorTheme,
  );
  syncSystemAppearanceWatch(settings.appearance);
}

/** Linux：WebKitGTK 对 prefers-color-scheme 翻转是否派发 matchMedia change
 * 事件随版本而异，Go 侧监听桌面门户后发 system-appearance-changed，这里按
 * 事件值重铺主题。 */
export function applySystemAppearanceHint(dark: boolean) {
  if (current.appearance !== "system") return;
  applyAppearanceToDocument(
    current.appearance,
    current.fontFamily,
    current.fontSize,
    current.monoFontFamily,
    dark ? "dark" : "light",
    current.colorTheme,
  );
}

function syncNativeAppearance() {
  if (typeof window === "undefined") return;
  void api
    .setThemeAppearance(appearanceToNativeMode(current.appearance))
    // Linux 的后端在这次调用里按桌面门户纠正 GTK 深浅色偏好；WebKitGTK 的
    // matchMedia 值随查随新但不发变更事件，返回后重读一次，避免停留在旧值。
    .then(() =>
      applyAppearanceToDocument(
        current.appearance,
        current.fontFamily,
        current.fontSize,
        current.monoFontFamily,
        undefined,
        current.colorTheme,
      ),
    )
    .catch(() => {});
}

function notifySubsPayload() {
  return {
    fromDisk: true,
    notifyEnabled: current.notifyEnabled,
    wecomWebhook: current.wecomWebhook,
    systemNotifyEnabled: current.systemNotifyEnabled,
    inAppNotifyEnabled: current.inAppNotifyEnabled,
    alertContentKinds: current.alertContentKinds,
    notifyRecoverEnabled: current.notifyRecoverEnabled,
    alertLevels: current.alertLevels,
    alertSustain: current.alertSustain,
    alertRepeatMinutes: current.alertRepeatMinutes,
    alertLoadWindow: current.alertLoadWindow,
    alertWarnPercent: current.alertWarnPercent,
    alertDangerPercent: current.alertDangerPercent,
    alertDiskAvailWarnGb: current.alertDiskAvailWarnGb,
    alertDiskAvailDangerGb: current.alertDiskAvailDangerGb,
    notifyContentFields: current.notifyContentFields,
    hostResourceNotifySubs: current.hostResourceNotifySubs,
    javaSubscriptions: current.javaSubscriptions,
    hostAppNotifySubs: current.hostAppNotifySubs,
    hostResourceAlertBands: current.hostResourceAlertBands,
    certKindMigrated: true,
  };
}

function hostStringMap(
  value: { [_ in string]?: string[] | null } | null | undefined,
): Record<string, string[]> {
  if (!value || typeof value !== "object") return {};
  const out: Record<string, string[]> = {};
  for (const [host, list] of Object.entries(value)) {
    if (!Array.isArray(list)) continue;
    out[host] = list.filter((item): item is string => typeof item === "string");
  }
  return out;
}

function applyNotifySubsFromDisk(disk: Awaited<ReturnType<typeof api.getNotifySubs>>) {
  current = {
    ...current,
    notifyEnabled: !!disk.notifyEnabled,
    wecomWebhook: typeof disk.wecomWebhook === "string" ? disk.wecomWebhook : "",
    systemNotifyEnabled: disk.systemNotifyEnabled !== false,
    inAppNotifyEnabled: disk.inAppNotifyEnabled !== false,
    alertContentKinds:
      (disk.alertContentKinds as AlertContentKind[] | null) ||
      SETTINGS_DEFAULTS.alertContentKinds,
    notifyRecoverEnabled: disk.notifyRecoverEnabled !== false,
    alertLevels: parseAlertLevels(disk.alertLevels),
    alertSustain: clampInt(
      disk.alertSustain,
      ALERT_SUSTAIN_RANGE,
      SETTINGS_DEFAULTS.alertSustain,
    ),
    alertRepeatMinutes: clampInt(
      disk.alertRepeatMinutes,
      ALERT_REPEAT_RANGE,
      SETTINGS_DEFAULTS.alertRepeatMinutes,
    ),
    alertLoadWindow: parseLoadWindow(disk.alertLoadWindow),
    ...parseAlertPercents(disk.alertWarnPercent, disk.alertDangerPercent),
    ...parseDiskAvailGb(disk.alertDiskAvailWarnGb, disk.alertDiskAvailDangerGb),
    notifyContentFields:
      (disk.notifyContentFields as NotifyContentField[] | null) ||
      SETTINGS_DEFAULTS.notifyContentFields,
    hostResourceNotifySubs: hostStringMap(
      disk.hostResourceNotifySubs,
    ) as AppSettings["hostResourceNotifySubs"],
    javaSubscriptions: disk.javaSubscriptions || [],
    hostAppNotifySubs: hostStringMap(disk.hostAppNotifySubs),
    hostResourceAlertBands: parseHostResourceAlertBands(disk.hostResourceAlertBands),
  };
}

/** 启动时从本机 notify_subs.json 回灌；尚未落盘则把 localStorage 迁过去。 */
export async function hydrateNotifySettings() {
  try {
    const disk = await api.getNotifySubs();
    if (disk.fromDisk) {
      applyNotifySubsFromDisk(disk);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
      listeners.forEach((listener) => listener());
      return;
    }
    await api.setNotifySubs(notifySubsPayload());
  } catch {
    // 桥未就绪或读盘失败时沿用 localStorage，不阻断启动
  }
}

// 订阅和旧服务的通知来源在一次本机保存中切换。写盘失败时保留原订阅。
let savingJava = false;
export async function saveJavaSubscription(rule: notifysubs.JavaSubscription, remove = false) {
  if (savingJava) throw new Error("订阅正在保存，请稍后再试");
  savingJava = true;
  try {
    const before = current;
    const javaSubscriptions = before.javaSubscriptions.filter((r) => r.host !== rule.host || r.key !== rule.key);
    const hostAppNotifySubs = { ...before.hostAppNotifySubs };
    if (!remove) {
      javaSubscriptions.push(rule);
      if (rule.legacy) {
        hostAppNotifySubs[rule.host] = (hostAppNotifySubs[rule.host] || []).filter((name) => name !== rule.legacy);
      }
    }
    await api.setNotifySubs({ ...notifySubsPayload(), javaSubscriptions, hostAppNotifySubs });
    if (current !== before) {
      await api.setNotifySubs(notifySubsPayload());
      throw new Error("通知设置已改变，请重新保存");
    }
    current = { ...current, javaSubscriptions, hostAppNotifySubs };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
    listeners.forEach((listener) => listener());
  } finally {
    savingJava = false;
  }
}

function emit() {
  applySettings(current);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  listeners.forEach((listener) => listener());
  syncNativeAppearance();
  void api.setNotifySubs(notifySubsPayload()).catch(() => {});
}

export function updateSettings(patch: Partial<AppSettings>) {
  current = { ...current, ...patch };
  if (patch.hostHomeRacks !== undefined) current.hostHomeRows = hostRackRows(patch.hostHomeRacks);
  if (patch.appearance !== undefined) {
    current.appearance = parseAppearance(patch.appearance);
  }
  if (patch.colorTheme !== undefined) {
    current.colorTheme = parseColorTheme(patch.colorTheme);
  }
  if (
    patch.alertWarnPercent !== undefined ||
    patch.alertDangerPercent !== undefined
  ) {
    Object.assign(
      current,
      parseAlertPercents(current.alertWarnPercent, current.alertDangerPercent),
    );
  }
  if (
    patch.alertDiskAvailWarnGb !== undefined ||
    patch.alertDiskAvailDangerGb !== undefined
  ) {
    Object.assign(
      current,
      parseDiskAvailGb(current.alertDiskAvailWarnGb, current.alertDiskAvailDangerGb),
    );
  }
  if (patch.hostResourceAlertBands !== undefined) {
    current.hostResourceAlertBands = parseHostResourceAlertBands(
      patch.hostResourceAlertBands,
    );
  }
  emit();
}

export function resetSettings() {
  // 首页分组排布属于用户整理的布局，不随「恢复默认」清空
  const hostHomeRows = current.hostHomeRows;
  const hostHomeRacks = current.hostHomeRacks;
  current = { ...SETTINGS_DEFAULTS };
  current.hostHomeRows = hostHomeRows;
  current.hostHomeRacks = hostHomeRacks;
  emit();
}

export function readSettings(): AppSettings {
  return current;
}

export function useSettings() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}

bindAlertBandsSettings(() => ({
  alertWarnPercent: current.alertWarnPercent,
  alertDangerPercent: current.alertDangerPercent,
  alertDiskAvailWarnGb: current.alertDiskAvailWarnGb,
  alertDiskAvailDangerGb: current.alertDiskAvailDangerGb,
  hostResourceAlertBands: current.hostResourceAlertBands,
}));

applySettings(current);
syncNativeAppearance();
