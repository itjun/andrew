import { USAGE_DANGER, USAGE_WARN, type UsageBands } from "@/react/lib/usage-tone";

/** 磁盘可用空间 GB 分界（与占比分档一起解析） */
export type DiskAvailBands = { warnGb: number; dangerGb: number };

/** 一套完整告警分档：占比 + 磁盘可用 GB */
export type AlertBands = UsageBands & DiskAvailBands;

export type AlertBandsSettingsSnap = {
  alertWarnPercent: number;
  alertDangerPercent: number;
  alertDiskAvailWarnGb: number;
  alertDiskAvailDangerGb: number;
  hostResourceAlertBands?: Record<
    string,
    {
      warn: number;
      danger: number;
      diskAvailWarnGb: number;
      diskAvailDangerGb: number;
    }
  >;
};

export const BUILTIN_ALERT_BANDS: AlertBands = {
  warn: USAGE_WARN,
  danger: USAGE_DANGER,
  warnGb: 10,
  dangerGb: 5,
};

const PCT_MIN = 1;
const PCT_MAX = 99;
const GB_MIN = 1;

/** 避免与 settings 循环依赖：由 settings 模块在初始化后挂上 */
let settingsSnap: () => AlertBandsSettingsSnap = () => ({
  alertWarnPercent: BUILTIN_ALERT_BANDS.warn,
  alertDangerPercent: BUILTIN_ALERT_BANDS.danger,
  alertDiskAvailWarnGb: BUILTIN_ALERT_BANDS.warnGb,
  alertDiskAvailDangerGb: BUILTIN_ALERT_BANDS.dangerGb,
  hostResourceAlertBands: {},
});

export function bindAlertBandsSettings(reader: () => AlertBandsSettingsSnap) {
  settingsSnap = reader;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** 校验并夹紧一套分档；非法时回落 fallback */
export function normalizeAlertBands(
  raw: Partial<AlertBands> | null | undefined,
  fallback: AlertBands = BUILTIN_ALERT_BANDS,
): AlertBands {
  let warn = finiteNumber(raw?.warn) ?? fallback.warn;
  let danger = finiteNumber(raw?.danger) ?? fallback.danger;
  warn = Math.min(Math.max(Math.round(warn), PCT_MIN), PCT_MAX);
  danger = Math.min(Math.max(Math.round(danger), PCT_MIN), PCT_MAX);
  if (warn >= danger) {
    warn = fallback.warn;
    danger = fallback.danger;
    if (warn >= danger) {
      warn = BUILTIN_ALERT_BANDS.warn;
      danger = BUILTIN_ALERT_BANDS.danger;
    }
  }

  let warnGb = finiteNumber(raw?.warnGb) ?? fallback.warnGb;
  let dangerGb = finiteNumber(raw?.dangerGb) ?? fallback.dangerGb;
  warnGb = Math.max(Math.round(warnGb), GB_MIN);
  dangerGb = Math.max(Math.round(dangerGb), GB_MIN);
  if (warnGb <= dangerGb) {
    warnGb = fallback.warnGb;
    dangerGb = fallback.dangerGb;
    if (warnGb <= dangerGb) {
      warnGb = BUILTIN_ALERT_BANDS.warnGb;
      dangerGb = BUILTIN_ALERT_BANDS.dangerGb;
    }
  }

  return { warn, danger, warnGb, dangerGb };
}

/** 从全局设置字段拼出默认分档 */
export function globalAlertBands(settings?: AlertBandsSettingsSnap): AlertBands {
  const s = settings ?? settingsSnap();
  return normalizeAlertBands({
    warn: s.alertWarnPercent,
    danger: s.alertDangerPercent,
    warnGb: s.alertDiskAvailWarnGb,
    dangerGb: s.alertDiskAvailDangerGb,
  });
}

/** 解析某主机生效的分档：有覆盖用覆盖，否则全局，再缺则内置 */
export function resolveAlertBands(host?: string | null, settings = settingsSnap()): AlertBands {
  const global = globalAlertBands(settings);
  if (!host) return global;
  const override = settings.hostResourceAlertBands?.[host];
  if (!override) return global;
  return normalizeAlertBands(
    {
      warn: override.warn,
      danger: override.danger,
      warnGb: override.diskAvailWarnGb,
      dangerGb: override.diskAvailDangerGb,
    },
    global,
  );
}

/** 占比 bands（给 usageTone / usageBands） */
export function percentBands(bands: AlertBands): UsageBands {
  return { warn: bands.warn, danger: bands.danger };
}
