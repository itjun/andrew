/**
 * 证书到期告警。
 *
 * 检测在 spanel-agent：每天主机本地时间 06:00 扫 /etc/nginx/cert，结果留在主机上。
 * 所有主机默认检测，无需订阅；面板在线（含挂后台）时来取。
 * 同一张证书（域名 + 颁发者 + 到期时间）每个主机本地日一条，
 * 剩余天数 < 30（含已过期）就继续催，直到这组剩余 ≥ 30 或文件没了。
 * 面板断了几天，打开时按最新一次扫描补一条，不按漏掉的天数补。
 */

import { api } from "@/api";
import type { agentcli, certnotify } from "@/api";
import { settingsAccess } from "@/utils/settingsAccess";
import { appendAndNotifyDesktop } from "@/utils/alertNotify";

const POLL_MS = 60_000;
const UNSUPPORTED_BACKOFF_MS = 60 * 60 * 1000;

let timer: number | null = null;
let ticking = false;
let lastTickAt = 0;
/** 旧 agent 没有 /collect/cert-check 时，这台主机先停一小时再试 */
const unsupportedUntil = new Map<string, number>();
type CurrentConnection = (host: string, connectionId: string) => boolean;

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function sentKey(state: "down" | "up", domainKey: string): string {
  return `${state}|${domainKey}`;
}

async function sendLocal(
  host: string,
  state: "down" | "up",
  notice: certnotify.Notice,
  wecom: boolean
): Promise<void> {
  await appendAndNotifyDesktop({
    host,
    kind: "cert",
    state,
    message: { title: notice.title, lines: [], body: notice.body },
    parts: { hostName: host, metric: "证书", value: notice.body },
    wecom,
    historyForClick: true,
  });
}

async function sendWecom(
  host: string,
  state: "down" | "up",
  notice: certnotify.Notice
): Promise<void> {
  const webhook = settingsAccess().effectiveWecomWebhook();
  if (!webhook) return;
  await api.notifyHostAlert({
    webhook,
    host,
    kind: "cert",
    state,
    detail: notice.body,
    titleSuffix: notice.title,
    expired: false,
    level: "",
    title: "",
    lines: [],
  });
}

/** 本进程里已经送到的频道。落盘失败时同一轮进程不再重发。 */
const delivered = new Map<string, { desktop: boolean; wecom: boolean }>();

async function pollHost(host: string, connectionId: string, isCurrent: CurrentConnection): Promise<void> {
  const settings = settingsAccess();
  if (!settings.isContentKindEnabled("cert")) return;
  if ((unsupportedUntil.get(connectionId) || 0) > Date.now()) return;

  let snap: agentcli.CertCheckSnapshot;
  try {
    snap = await api.collectCertCheck(host, connectionId);
  } catch (err) {
    if (errorText(err).includes("404")) {
      unsupportedUntil.set(connectionId, Date.now() + UNSUPPORTED_BACKOFF_MS);
    }
    return;
  }
  unsupportedUntil.delete(connectionId);
  if (!snap?.scanned || !snap.localDate) return;

  try {
    const cursor = await api.getCertNotifyCursor(host, connectionId);
    const day = snap.localDate;
    if ((cursor.appliedDate || "") === day) return;

    const plan = await api.planCertNotify(host, snap, cursor.nagging || []);
    const nags = plan.nags || [];
    const recoveries = settings.notifyRecoverEnabled ? plan.recoveries || [] : [];
    const needDesktop =
      settings.inAppNotifyEnabled || settings.systemNotifyEnabled;
    const needWecom = !!settings.effectiveWecomWebhook();
    const items: { state: "down" | "up"; notice: certnotify.Notice }[] = [
      ...nags.map((notice) => ({ state: "down" as const, notice })),
      ...recoveries.map((notice) => ({ state: "up" as const, notice })),
    ];
    if (items.length && !needDesktop && !needWecom) return;

    let sent: certnotify.Sent[] =
      cursor.partialDate === day ? [...(cursor.sent || [])] : [];

    const deliveryId = (key: string) => `${connectionId}|${day}|${key}`;
    const flagsOf = (key: string) => {
      const disk = sent.find((item) => item.key === key);
      const mem = delivered.get(deliveryId(key));
      return {
        desktop: !!(disk?.desktop || mem?.desktop),
        wecom: !!(disk?.wecom || mem?.wecom),
      };
    };
    const remember = (
      key: string,
      patch: { desktop?: boolean; wecom?: boolean }
    ) => {
      const prev = flagsOf(key);
      const next = { ...prev, ...patch };
      delivered.set(deliveryId(key), next);
      const row = { key, desktop: next.desktop, wecom: next.wecom };
      const index = sent.findIndex((item) => item.key === key);
      if (index >= 0) sent[index] = row;
      else sent = [...sent, row];
    };
    const save = async (done: boolean) => {
      await api.commitCertNotifyCursor(host, {
        appliedDate: done ? day : cursor.appliedDate || "",
        nagging: done ? plan.nextNagging || [] : cursor.nagging || [],
        partialDate: done ? "" : day,
        sent: done ? [] : sent,
      }, connectionId);
    };

    for (const item of items) {
      const key = sentKey(item.state, item.notice.domainKey);
      const flags = flagsOf(key);
      if (!isCurrent(host, connectionId)) return;
      if (needDesktop && !flags.desktop) {
        await sendLocal(host, item.state, item.notice, needWecom);
        remember(key, { desktop: true });
        await save(false);
      }
      if (needWecom && !flagsOf(key).wecom) {
        if (!isCurrent(host, connectionId)) return;
        try {
          await sendWecom(host, item.state, item.notice);
        } catch {
          await save(false);
          return;
        }
        remember(key, { wecom: true });
        await save(false);
      }
    }
    await save(true);
    for (const { key } of sent) delivered.delete(deliveryId(key));
  } catch {
    /* 落盘失败时本进程的 delivered 挡住重复系统通知，下一轮再补记 */
  }
}

async function tick(isCurrent: CurrentConnection): Promise<void> {
  if (ticking) return;
  const now = Date.now();
  if (now - lastTickAt < POLL_MS - 400) return;
  lastTickAt = now;
  ticking = true;
  try {
    if (!settingsAccess().isContentKindEnabled("cert")) return;
    const targets = new Map<string, string>();
    for (const { name, connectionId } of await api.listHosts()) {
      if (name && connectionId) targets.set(connectionId, name);
    }
    for (const id of unsupportedUntil.keys()) if (!targets.has(id)) unsupportedUntil.delete(id);
    await Promise.all(Array.from(targets, ([id, host]) => pollHost(host, id, isCurrent)));
  } catch {
    /* 主机列表暂不可用时保留游标，下一分钟重试。 */
  } finally {
    ticking = false;
  }
}

/** 启动全部主机的证书告警轮询，新增主机自动纳入。 */
export function startCertAlertPoll(isCurrent: CurrentConnection): void {
  stopCertAlertPoll();
  void tick(isCurrent);
  timer = window.setInterval(() => {
    void tick(isCurrent);
  }, POLL_MS);
}

export function stopCertAlertPoll(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
