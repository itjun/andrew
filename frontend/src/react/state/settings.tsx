import { create, createStore, useStore } from "zustand";
import { shallow } from "zustand/vanilla/shallow";
import { useShallow } from "zustand/react/shallow";
import { isConnectionLost, isTimeout } from "@/react/lib/host-connection-error";
import { api, type notifysubs, type sshconfig } from "@/api";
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
import { formatErr } from "@/utils/format";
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
type ResolvedAppearance = "light" | "dark";
type DiskChart = "sunburst" | "treemap";

export type AlertContentKind = ResourceAlertKind | "app" | "cert";
export type NotifyContentField =
  | "hostName"
  | "metric"
  | "threshold"
  | "value"
  | "service";

type AppSettings = {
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

const settings = createStore<AppSettings>(loadSettings);
export const readSettings = settings.getState;

export function useSettings<T>(select: (state: AppSettings) => T) {
  return useStore(settings, useShallow(select));
}

export function selectAlertBands(state: AppSettings) {
  return {
    alertWarnPercent: state.alertWarnPercent,
    alertDangerPercent: state.alertDangerPercent,
    alertDiskAvailWarnGb: state.alertDiskAvailWarnGb,
    alertDiskAvailDangerGb: state.alertDiskAvailDangerGb,
    hostResourceAlertBands: state.hostResourceAlertBands,
  };
}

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
      wecomWebhook: typeof parsed.wecomWebhook === "string" ? parsed.wecomWebhook : "",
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

function resolveAppearance(pref: AppearancePref): ResolvedAppearance {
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

function applyAppearanceToDocument(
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
  mediaListener = () => applyCurrentAppearance(readSettings());
  mediaQuery.addEventListener("change", mediaListener);
}

function applyCurrentAppearance(settings: AppSettings, override?: "light" | "dark") {
  applyAppearanceToDocument(
    settings.appearance,
    settings.fontFamily,
    settings.fontSize,
    settings.monoFontFamily,
    override,
    settings.colorTheme,
  );
}

function applySettings(next: AppSettings) {
  applyCurrentAppearance(next);
  syncSystemAppearanceWatch(next.appearance);
}

/** Linux：WebKitGTK 对 prefers-color-scheme 翻转是否派发 matchMedia change
 * 事件随版本而异，Go 侧监听桌面门户后发 system-appearance-changed，这里按
 * 事件值重铺主题。 */
export function applySystemAppearanceHint(dark: boolean) {
  const current = readSettings();
  if (current.appearance === "system")
    applyCurrentAppearance(current, dark ? "dark" : "light");
}

function syncNativeAppearance() {
  if (typeof window === "undefined") return;
  void api
    .setThemeAppearance(appearanceToNativeMode(readSettings().appearance))
    // Linux 的后端在这次调用里按桌面门户纠正 GTK 深浅色偏好；WebKitGTK 的
    // matchMedia 值随查随新但不发变更事件，返回后重读一次，避免停留在旧值。
    .then(() => applyCurrentAppearance(readSettings()))
    .catch(() => {});
}

function notifySubsPayload(current = readSettings()) {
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

function storeSettings(next: AppSettings) {
  settings.setState(next, true);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
}

function settingsFromDisk(disk: notifysubs.Data): AppSettings {
  return {
    ...readSettings(),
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

// 启动时没读到通知文件，下一次写入前只把用户实际改动的开关合到磁盘值里。
let unreadNotifyBase: AppSettings | undefined;

function mergeChoices<T>(saved: T[], before: T[], now: T[]) {
  const result = new Set(saved);
  for (const item of before) if (!now.includes(item)) result.delete(item);
  for (const item of now) if (!before.includes(item)) result.add(item);
  return [...result];
}

function hostBandsBase(state: AppSettings, host: string): HostResourceAlertBands {
  return state.hostResourceAlertBands[host] ?? {
    warn: state.alertWarnPercent,
    danger: state.alertDangerPercent,
    diskAvailWarnGb: state.alertDiskAvailWarnGb,
    diskAvailDangerGb: state.alertDiskAvailDangerGb,
  };
}

export function patchHostBands(host: string, patch: Partial<HostResourceAlertBands> | null) {
  const current = readSettings();
  const next = { ...current.hostResourceAlertBands };
  if (patch) next[host] = { ...hostBandsBase(current, host), ...patch };
  else delete next[host];
  updateSettings({ hostResourceAlertBands: next });
}

function mergeNotifyEdits(saved: AppSettings, before: AppSettings) {
  const now = readSettings();
  if (now === before) return saved;
  for (const key of Object.keys(notifySubsPayload()) as (keyof AppSettings)[]) {
    if (before[key] === now[key]) continue;
    if (key === "hostAppNotifySubs" || key === "hostResourceNotifySubs" || key === "alertLevels") {
      const target: Record<string, string[]> = saved[key];
      const old: Record<string, string[]> = before[key];
      const current: Record<string, string[]> = now[key];
      for (const name of new Set([...Object.keys(old), ...Object.keys(current)])) {
        if (old[name] !== current[name]) target[name] = mergeChoices(target[name] || [], old[name] || [], current[name] || []);
      }
    } else if (key === "hostResourceAlertBands") {
      for (const host of new Set([...Object.keys(before[key]), ...Object.keys(now[key])])) {
        if (shallow(before[key][host], now[key][host])) continue;
        const changed = now[key][host];
        if (!changed) {
          delete saved[key][host];
          continue;
        }
        const base = hostBandsBase(before, host);
        const merged = { ...hostBandsBase(saved, host) };
        for (const field of Object.keys(changed) as (keyof HostResourceAlertBands)[]) {
          if (base[field] !== changed[field]) merged[field] = changed[field];
        }
        if (merged.warn >= merged.danger || merged.diskAvailWarnGb <= merged.diskAvailDangerGb) {
          throw new Error("主机阈值已变化，请重新核对");
        }
        saved[key][host] = merged;
      }
    } else if (key === "alertContentKinds") {
      saved[key] = mergeChoices(saved[key], before[key], now[key]);
    } else if (key === "notifyContentFields") {
      saved[key] = mergeChoices(saved[key], before[key], now[key]);
    } else {
      Object.assign(saved, { [key]: now[key] });
    }
  }
  return saved;
}

async function readNotifySettings() {
  const disk = await api.getNotifySubs();
  if (disk.fromDisk) {
    const saved = settingsFromDisk(disk);
    storeSettings(unreadNotifyBase ? mergeNotifyEdits(saved, unreadNotifyBase) : saved);
  }
  unreadNotifyBase = undefined;
  return disk.fromDisk;
}

// 切换页面也要保留测试中的状态和保存结果。
// 每次失败都是独立事件，文案相同也需要重新显示。
type NotifySaveState = {
  isSavingWebhook: boolean;
  webhookError?: { message: string };
  writeError?: { message: string };
};
export const useNotifySave = create<NotifySaveState>(() => ({ isSavingWebhook: false }));

// 每次都要写整个通知文件。按提交顺序写，避免慢请求最后覆盖新设置。
let notifyWrite: Promise<void> | undefined;
// 地址与 Java 规则只有确认落盘才进本地状态。两次桥接都失败时，下一次整份写入必须先补查。
let unconfirmed: { webhook?: string; reconcile: (disk: notifysubs.Data) => void } | undefined;
function enqueueNotifyWrite(write: () => Promise<void>, isSavingSettings = true) {
  const run = async () => {
    if (unreadNotifyBase) await readNotifySettings();
    if (unconfirmed) {
      const disk = await api.getNotifySubs();
      unconfirmed.reconcile(disk);
      unconfirmed = undefined;
    }
    if (pendingRename) recoveredRename = await checkHostRename(pendingRename);
    await write();
  };
  const pending = notifyWrite ? notifyWrite.then(run, run) : run();
  notifyWrite = pending;
  const release = () => {
    if (notifyWrite === pending) notifyWrite = undefined;
  };
  void pending.then(() => {
    release();
    if (isSavingSettings && useNotifySave.getState().writeError) useNotifySave.setState({ writeError: undefined });
  }, release);
  return pending;
}

type RenameHost = Pick<sshconfig.HostConfig, "name" | "hostName" | "port" | "user" | "connectionId">;
type HostRename = { source: RenameHost; target: RenameHost; before: AppSettings };
const RENAME_UNCONFIRMED = "未能核实主机改名结果，请刷新主机和通知设置后重试。";
let pendingRename: HostRename | undefined;
// 其他设置的写入也会触发回读。原窗口重试时仍需拿到已核实的新连接版本。
let recoveredRename: { sourceId: string; target: RenameHost; connectionId: string } | undefined;

// 表单提交、通知迁移和超时回读共用 SSH 的默认端口规则。
export function normalizeHostPort(port?: string) {
  return port?.trim() || "22";
}

function isSameTarget(a: RenameHost, b: RenameHost) {
  return a.hostName === b.hostName && Number(normalizeHostPort(a.port)) === Number(normalizeHostPort(b.port));
}

function renamedSettings(current: AppSettings, from: string, to: string): AppSettings {
  function move<T>(values: Record<string, T>) {
    if (!Object.prototype.hasOwnProperty.call(values, from)) return values;
    const { [from]: value, ...rest } = values;
    return { ...rest, [to]: value };
  }
  return {
    ...current,
    hostResourceNotifySubs: move(current.hostResourceNotifySubs),
    hostAppNotifySubs: move(current.hostAppNotifySubs),
    hostResourceAlertBands: move(current.hostResourceAlertBands),
    javaSubscriptions: current.javaSubscriptions.map(rule => rule.host === from ? { ...rule, host: to } : rule),
  };
}

function hasHostSettings(data: AppSettings, name: string) {
  return !!data.hostResourceNotifySubs[name]?.length || Object.prototype.hasOwnProperty.call(data.hostAppNotifySubs, name) ||
    Object.prototype.hasOwnProperty.call(data.hostResourceAlertBands, name) || data.javaSubscriptions.some(rule => rule.host === name);
}

function includesHostSettings(saved: AppSettings, name: string, before: AppSettings, from: string) {
  const resources = before.hostResourceNotifySubs[from] ?? [];
  const services = before.hostAppNotifySubs[from];
  if (!resources.every(item => saved.hostResourceNotifySubs[name]?.includes(item))) return false;
  if (services && (!saved.hostAppNotifySubs[name] || !services.every(item => saved.hostAppNotifySubs[name].includes(item)))) return false;
  if (before.hostResourceAlertBands[from] && !saved.hostResourceAlertBands[name]) return false;
  return before.javaSubscriptions.every(rule => rule.host !== from ||
    saved.javaSubscriptions.some(item => item.host === name && item.key === rule.key));
}

// 响应丢失后先核对主机与订阅。任一侧无法证明结果时保留待核对状态，阻止后续整份写回。
async function checkHostRename({ source, target, before }: HostRename) {
  if (!source.connectionId) throw new Error(RENAME_UNCONFIRMED);
  const [hosts, disk] = await Promise.all([api.listHosts(), api.getNotifySubs()])
    .catch(() => { throw new Error(RENAME_UNCONFIRMED); });
  const old = hosts.find(host => host.name === source.name);
  const next = hosts.find(host => host.name === target.name);
  const saved = settingsFromDisk(disk);
  if (old && old.connectionId === source.connectionId && !next && !hasHostSettings(saved, target.name) &&
      includesHostSettings(saved, source.name, before, source.name)) {
    pendingRename = undefined;
    return;
  }
  if (old || !next?.connectionId || !isSameTarget(next, target) || next.user !== target.user ||
      hasHostSettings(saved, source.name) || !includesHostSettings(saved, target.name, before, source.name)) {
    throw new Error(RENAME_UNCONFIRMED);
  }
  // 排队期间用户可能继续改其他字段。先合并编辑，再把这份变更移到新别名。
  const original = renamedSettings(saved, target.name, source.name);
  const merged = mergeNotifyEdits(original, before);
  storeSettings(renamedSettings(merged, source.name, target.name));
  pendingRename = undefined;
  return { sourceId: source.connectionId, target, connectionId: next.connectionId };
}

// 后端改名时已迁移磁盘记录。与通知写入共用队列，随后只更新内存与本机缓存。
export async function saveHostRename(source: RenameHost, target: RenameHost, commit: () => Promise<void>) {
  if (source.name === target.name || !isSameTarget(source, target)) {
    await commit();
    return;
  }
  let recoveredId: string | undefined;
  await enqueueNotifyWrite(async () => {
    if (recoveredRename && recoveredRename.sourceId === source.connectionId) {
      const previous = recoveredRename.target;
      if (previous.name !== target.name || previous.user !== target.user || !isSameTarget(previous, target)) {
        throw new Error(RENAME_UNCONFIRMED);
      }
      recoveredId = recoveredRename.connectionId;
      recoveredRename = undefined;
      return;
    }
    const change = { source, target, before: readSettings() };
    try {
      await commit();
    } catch (error) {
      if (!isTimeout(formatErr(error)) && !isConnectionLost(error)) throw error;
      pendingRename = change;
      recoveredId = (await checkHostRename(change))?.connectionId;
      if (!recoveredId) throw error;
      return;
    }
    storeSettings(renamedSettings(readSettings(), source.name, target.name));
  }, false);
  return recoveredId;
}

/** 启动时从本机 notify_subs.json 回灌；尚未落盘则把 localStorage 迁过去。 */
export async function hydrateNotifySettings() {
  unreadNotifyBase ??= readSettings();
  try {
    if (await readNotifySettings()) return;
    await enqueueNotifyWrite(() => api.setNotifySubs(notifySubsPayload()));
  } catch {
    // 先沿用缓存。未读到配置时保留修改前的值，等下次保存再核对。
  }
}

// 只检查本次编辑的目标。等待队列和写盘期间，别的开关、主机或订阅都可能改变。
type NotifyPatch = Pick<AppSettings, "wecomWebhook"> | Pick<AppSettings, "javaSubscriptions" | "hostAppNotifySubs">;

function saveNotifyChanges(changes: (current: AppSettings) => NotifyPatch | undefined, isSaved: (disk: notifysubs.Data) => boolean) {
  function applyConfirmed() {
    const latest = readSettings();
    const patch = changes(latest);
    if (!patch) return false;
    storeSettings({ ...latest, ...patch });
    return true;
  }

  return enqueueNotifyWrite(async () => {
    const before = readSettings();
    const payload = notifySubsPayload(before);
    if (isSaved(payload)) return;
    const patch = changes(before);
    if (!patch) throw new Error("通知设置已改变，请重新保存");
    try {
      await api.setNotifySubs({ ...payload, ...patch });
    } catch (error) {
      let disk: notifysubs.Data;
      try {
        disk = await api.getNotifySubs();
      } catch (readError) {
        unconfirmed = {
          webhook: "wecomWebhook" in patch ? patch.wecomWebhook : undefined,
          reconcile(disk) {
            // 此后对同一目标的新编辑优先，其他字段则与确认过的结果合并。
            if (disk.fromDisk && isSaved(disk)) applyConfirmed();
          },
        };
        throw new Error(`${formatErr(error)}。回读出错：${formatErr(readError)}`);
      }
      if (!disk.fromDisk || !isSaved(disk)) throw error;
    }
    if (!applyConfirmed()) throw new Error("通知设置已改变，请重新保存");
  });
}

/** 只填 key 时补成完整地址，测试、复制和保存都用同一个值。 */
export function expandWecomWebhook(raw = ""): string {
  const value = raw.trim();
  if (!value || /^https?:\/\//i.test(value)) return value;
  return "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=" + value;
}

export async function testAndSaveWebhook(webhook: string, previous: string) {
  const isChanged = webhook !== expandWecomWebhook(previous);
  const isSaveRetry = isChanged && unconfirmed?.webhook === webhook;
  if (webhook && !isSaveRetry) {
    try {
      await api.testWecomWebhook(webhook);
    } catch (error) {
      const message = isChanged ? "测试失败，地址没有保存" : "测试失败";
      throw new Error(`${message}：${formatErr(error)}`);
    }
  }
  if (!isChanged) return webhook ? "测试消息已发到群里" : "";
  try {
    if (!readSettings().notifyEnabled) throw new Error("通知设置已改变，请重新保存");
    await saveNotifyChanges(current => {
      if (current.wecomWebhook !== previous) return;
      return { wecomWebhook: webhook };
    }, disk => disk.wecomWebhook === webhook);
    return webhook ? "测试消息已发到群里，地址已保存" : "已清除通知回调";
  } catch (error) {
    const message = webhook ? "测试消息已发出，地址保存失败" : "清除地址失败";
    throw new Error(`${message}：${formatErr(error)}`);
  }
}

// 订阅和旧服务的通知来源在一次本机保存中切换。写盘失败时保留原订阅。
let isSavingJava = false;
export async function saveJavaSubscription(rule: notifysubs.JavaSubscription, remove = false) {
  if (isSavingJava) throw new Error("订阅正在保存，请稍后再试");
  isSavingJava = true;
  try {
    const isTarget = (item: notifysubs.JavaSubscription) => item.host === rule.host && item.key === rule.key;
    const previous = readSettings();
    const isLegacyEnabled = (settings: AppSettings) => !remove && !!rule.legacy &&
      !!settings.hostAppNotifySubs[rule.host]?.includes(rule.legacy);
    await saveNotifyChanges(current => {
      if (!shallow(current.javaSubscriptions.find(isTarget), previous.javaSubscriptions.find(isTarget)) ||
          isLegacyEnabled(current) !== isLegacyEnabled(previous)) return;
      const javaSubscriptions = current.javaSubscriptions.filter(item => !isTarget(item));
      const hostAppNotifySubs = { ...current.hostAppNotifySubs };
      if (!remove) {
        javaSubscriptions.push(rule);
        if (rule.legacy) {
          hostAppNotifySubs[rule.host] = (hostAppNotifySubs[rule.host] || []).filter(name => name !== rule.legacy);
        }
      }
      return { javaSubscriptions, hostAppNotifySubs };
    }, disk => {
      const saved = disk.javaSubscriptions?.find(isTarget);
      if (remove) return !saved;
      return shallow(saved, rule) && !disk.hostAppNotifySubs?.[rule.host]?.includes(rule.legacy);
    });
  } finally {
    isSavingJava = false;
  }
}

function commitSettings(next: AppSettings, patch: Partial<AppSettings>) {
  const isNotifyChanged = !shallow(notifySubsPayload(), notifySubsPayload(next));
  if (patch.appearance !== undefined || patch.colorTheme !== undefined || patch.fontFamily !== undefined ||
      patch.fontSize !== undefined || patch.monoFontFamily !== undefined) {
    applySettings(next);
  }
  storeSettings(next);
  if (patch.appearance !== undefined) syncNativeAppearance();
  if (isNotifyChanged) {
    void enqueueNotifyWrite(() => api.setNotifySubs(notifySubsPayload())).catch(() => {
      useNotifySave.setState({ writeError: { message: "通知设置未能写入本机文件，请检查后重试" } });
    });
  }
}

function changeHostList<T extends string>(current: Record<string, T[]>, host: string, item: T, isEnabled: boolean) {
  const list = current[host] || [];
  if (list.includes(item) === isEnabled) return;
  return { ...current, [host]: isEnabled ? [...list, item] : list.filter(value => value !== item) };
}

// 统一从最新设置计算增删。两个页面在同一轮渲染中连续操作时，不能用旧快照覆盖前一次勾选。
export function setAppSubscription(host: string, service: string, isEnabled: boolean) {
  const next = changeHostList(readSettings().hostAppNotifySubs, host, service, isEnabled);
  if (next) updateSettings({ hostAppNotifySubs: next });
}

export function setResourceSubscription(host: string, kind: ResourceAlertKind, isEnabled: boolean) {
  const next = changeHostList(readSettings().hostResourceNotifySubs, host, kind, isEnabled);
  if (next) updateSettings({ hostResourceNotifySubs: next });
}

export function updateSettings(patch: Partial<AppSettings>) {
  const current = { ...readSettings(), ...patch };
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
  commitSettings(current, patch);
}

export function resetAppearance() {
  const { appearance, colorTheme, fontFamily, monoFontFamily, fontSize } = SETTINGS_DEFAULTS;
  updateSettings({ appearance, colorTheme, fontFamily, monoFontFamily, fontSize });
}

bindAlertBandsSettings(readSettings);
applySettings(readSettings());
syncNativeAppearance();
