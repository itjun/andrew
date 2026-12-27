import { createStore, type StoreApi } from "zustand/vanilla";
import type { main, sshconfig } from "@/api";

export const HOST_CARD_POLL_MS = 5000;
const HOST_CARD_DETAILS_MS = 30000;
export const HOST_CARD_STALE_MS = 15000;
export const HOST_CARD_DETAILS_STALE_MS = 90000;
// 每个在途请求在后端各占一条 SSH 读取；上限让中等机群一轮读完，再大也不一次打满本地连接。
export const HOST_CARD_MAX_IN_FLIGHT = 32;

export type HostCardEntry = {
  snapshot?: main.HostCardSnapshot;
  error?: string;
  updatedAt: number;
  detailsAt: number;
};

export type HostCardStore = { entries: Record<string, HostCardEntry>; now: number };
type LoadSnapshot = (host: string, isDetailsIncluded: boolean) => Promise<main.HostCardSnapshot>;

type Hosts = ReadonlyMap<string, sshconfig.HostConfig>;

export function isSameConnection(a?: sshconfig.HostConfig, b?: sshconfig.HostConfig) {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.connectionId === b.connectionId && a.hostName === b.hostName && a.user === b.user && a.port === b.port &&
    a.identityFile === b.identityFile && a.identityAgent === b.identityAgent &&
    a.proxyJump === b.proxyJump && a.proxyCommand === b.proxyCommand &&
    a.forwardAgent === b.forwardAgent && a.hostKeyAlgos === b.hostKeyAlgos;
}

/** 一页一个调度器；置顶重复项共享结果，在途请求跨暂停保留，避免恢复时重叠。 */
export class HostCardPoller {
  private names: string[] = [];
  private visible: Set<string> | null = null;
  private hosts?: Hosts;
  // false 表示连接已变化。旧请求仍占用并发名额，完成后再调度新连接。
  private inFlight = new Map<string, boolean>();
  private attemptedAt = new Map<string, number>();
  private detailAttemptedAt = new Map<string, number>();
  readonly store: StoreApi<HostCardStore>;
  private isActive = false;
  private timer?: ReturnType<typeof setInterval>;

  constructor(private load: LoadSnapshot, private clock = Date.now) {
    this.store = createStore<HostCardStore>(() => ({ entries: {}, now: clock() }));
  }

  getSnapshot() {
    return this.store.getState();
  }

  setHosts(names: string[], visible?: string[] | null, hosts?: Hosts) {
    if (this.hosts !== hosts || this.names.length !== names.length || this.names.some((name, index) => name !== names[index])) {
      const current = new Set(names);
      let entries: Record<string, HostCardEntry> | undefined;
      for (const name of this.names) {
        if (current.has(name) && isSameConnection(this.hosts?.get(name), hosts?.get(name))) continue;
        if (this.inFlight.has(name)) this.inFlight.set(name, false);
        this.attemptedAt.delete(name);
        this.detailAttemptedAt.delete(name);
        if (Object.prototype.hasOwnProperty.call(this.getSnapshot().entries, name)) {
          entries ??= { ...this.getSnapshot().entries };
          delete entries[name];
        }
      }
      this.names = [...current];
      this.hosts = hosts;
      if (entries) this.store.setState({ entries, now: this.clock() });
    }
    // 视口与主机同时变化时，只用新的可见范围启动采集。
    if (visible !== undefined) this.setVisible(visible);
    else this.tick();
  }

  // null 表示全员都读；给定名单后屏外主机不再起 SSH，保留旧数据直到滚回可见，舰队汇总里它们会随时间转为待确认。
  setVisible(names: string[] | null) {
    this.visible = names ? new Set(names) : null;
    this.tick();
  }

  setActive(isActive: boolean) {
    this.isActive = isActive;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    if (isActive) {
      this.tick();
      this.timer = setInterval(() => this.tick(), 1000);
    }
  }

  tick() {
    if (!this.isActive) return;
    const now = this.clock();
    if (now !== this.getSnapshot().now) this.store.setState({ now });
    this.schedule(now);
  }

  // 按最久未尝试的主机优先，慢机或大量失败不会饿死队尾。
  private schedule(now: number) {
    if (!this.isActive || this.inFlight.size >= HOST_CARD_MAX_IN_FLIGHT) return;
    const due = this.names.filter(name => !this.inFlight.has(name) && (!this.visible || this.visible.has(name)) &&
      (!this.attemptedAt.has(name) || now - this.attemptedAt.get(name)! >= HOST_CARD_POLL_MS))
      .sort((a, b) => (this.attemptedAt.get(a) ?? -Infinity) - (this.attemptedAt.get(b) ?? -Infinity));
    for (const name of due) {
      if (this.inFlight.size >= HOST_CARD_MAX_IN_FLIGHT) break;
      const isDetailsIncluded = !this.detailAttemptedAt.has(name) ||
        now - this.detailAttemptedAt.get(name)! >= HOST_CARD_DETAILS_MS;
      this.attemptedAt.set(name, now);
      if (isDetailsIncluded) this.detailAttemptedAt.set(name, now);
      this.inFlight.set(name, true);
      void this.load(name, isDetailsIncluded).then(snapshot => {
        if (!this.inFlight.get(name)) return;
        const { entries } = this.getSnapshot();
        const previous = entries[name];
        const merged = snapshot.detailsIncluded ? snapshot : {
          ...snapshot,
          agentVersion: snapshot.agentState === "running" ? previous?.snapshot?.agentVersion || "" : "",
          disks: previous?.snapshot?.disks ?? null,
          diskError: previous?.snapshot?.diskError || "",
        };
        const updatedAt = this.clock();
        this.store.setState({ now: updatedAt, entries: { ...entries, [name]: {
          snapshot: merged,
          updatedAt,
          detailsAt: snapshot.detailsIncluded ? updatedAt : previous?.detailsAt ?? 0,
        } } });
      }).catch((error: unknown) => {
        if (!this.inFlight.get(name)) return;
        const { entries } = this.getSnapshot();
        const previous = entries[name];
        const updatedAt = this.clock();
        this.store.setState({ now: updatedAt, entries: { ...entries, [name]: {
          ...previous, updatedAt,
          detailsAt: previous?.detailsAt ?? 0,
          error: error instanceof Error ? error.message : String(error),
        } } });
      }).finally(() => {
        const finished = this.clock();
        // 只对仍在使用的连接记录冷却时间。旧连接不推迟同名新主机的第一次采集。
        if (this.inFlight.get(name)) this.attemptedAt.set(name, finished);
        this.inFlight.delete(name);
        this.schedule(finished);
      });
    }
  }
}
