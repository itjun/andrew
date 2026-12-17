import { api } from "@/api";
import { settingsAccess } from "./settingsAccess";
import { appendAndNotifyDesktop, notifyMessageFor, sendWecomAlertOnce, sendWecomRecover } from "./alertNotify";
import { evaluateJava, type JavaRule, type JavaState, type JavaEvent } from "./javaMonitor";

type Tracking = { rule: JavaRule; state?: JavaState; incident?: string; sent: Set<string> };
const tracking = new Map<JavaRule, Tracking>();
let lastPoll = 0;

async function deliver(track: Tracking, event: JavaEvent) {
  const settings = settingsAccess();
  const rule = track.rule;
  const isUp = event === "recover" || event === "restart";
  const incident = track.incident;
  const sent = track.sent;
  if (isUp) {
    track.incident = undefined;
    track.sent = new Set();
  }
  if (!settings.javaSubscriptions.includes(rule) || !settings.isContentKindEnabled("app")) return;
  if (event === "recover" && (!settings.notifyRecoverEnabled || incident === undefined)) return;
  const { host, name } = rule;
  const count = track.state?.runs.length ?? 0;
  const values = {
    restart: "检测到进程重启", recover: "已恢复", shortage: "运行实例不足", offline: "应用全部离线",
  };
  const parts = { hostName: host, service: name, metric: "Java 应用", value: values[event] + "，运行 " + count + " 个，最低 " + rule.minimum + " 个" };
  const state = isUp ? "up" : "down";
  const message = notifyMessageFor({ state, kind: "app", parts });
  if (event === "restart") message.title = message.title.replace(/已恢复$/, "已重启");
  const kind = "app:java:" + rule.key;
  const webhook = settings.effectiveWecomWebhook();
  const wecom = !!webhook && (event !== "recover" || sent.size > 0);
  const id = await appendAndNotifyDesktop({
    host, kind, state, message, parts, wecom, incidentId: incident,
    stage: !isUp && incident !== undefined ? "escalate" : undefined,
  });
  if (!isUp) {
    track.incident = incident || id;
    await sendWecomAlertOnce(sent, event, { webhook, host, kind, message });
  } else if (wecom) {
    await sendWecomRecover({ host, kind, message });
  }
}

// 与旧服务共用全局通知轮询，每台订阅主机每轮只读一次最新采样。
export async function pollJavaAlerts(now: number) {
  const rules = settingsAccess().javaSubscriptions;
  for (const rule of tracking.keys()) if (!rules.includes(rule)) tracking.delete(rule);
  if (!rules.length || now - lastPoll < 14000) return;
  lastPoll = now;
  const hosts = new Set(rules.map((rule) => rule.host));
  await Promise.all([...hosts].map(async (host) => {
    const active = rules.filter((rule) => rule.host === host);
    const frame = await api.javaFrames(host).then((frames) => frames[0]).catch(() => undefined);
    for (const rule of active) {
      if (!settingsAccess().javaSubscriptions.includes(rule)) continue;
      const track = tracking.get(rule) ?? { rule, sent: new Set<string>() };
      tracking.set(rule, track);
      if (!frame || frame.error) {
        // 主机失联或采集失败不累计应用离线时长。
        if (track.state) track.state = { ts: track.state.ts, runs: [], alarm: track.state.alarm };
        continue;
      }
      const { state, event } = evaluateJava(rule, track.state, frame);
      const wasAlarm = track.state?.alarm;
      track.state = state;
      if (event) await deliver(track, event);
      else if (wasAlarm && !state.alarm) {
        track.incident = undefined;
        track.sent.clear();
      }
    }
  }));
}
