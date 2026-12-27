import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { main, monitor, sshconfig } from "../src/api";
import { HostCardContent } from "../src/react/components/host-card";
import { hostSidebarLamp } from "../src/react/components/workbench/host-summary";
import { createHostCardSelector, hostCardHighlightTone, hostCardSurfaceState, summarizeHostAgents, summarizeHostCards, type HostCardHighlight, type HostCardSurfaceTone } from "../src/utils/hostCardModel";
import { HOST_CARD_MAX_IN_FLIGHT, HOST_CARD_POLL_MS, HostCardPoller, type HostCardEntry } from "../src/utils/hostCardPoller";

const now = 100000;
function snapshot(patch: Partial<main.HostCardSnapshot> = {}): main.HostCardSnapshot {
  return { name: "demo", connection: "online", agentState: "running", agentVersion: "1.2.3", sampledAt: now / 1000,
    overview: { cpuPercent: 0, memPercent: 25, memTotal: 8 * 1024 ** 3, cpuCount: 4, osRelease: "Ubuntu" } as monitor.Overview,
    disks: [{ kind: "disk", total: 200 * 1024 ** 3, used: 40 * 1024 ** 3, avail: 160 * 1024 ** 3 }] as monitor.DiskInfo[],
    error: "", overviewError: "", diskError: "", detailsIncluded: true, ...patch };
}
function entry(patch: Partial<main.HostCardSnapshot> = {}): HostCardEntry {
  return { snapshot: snapshot(patch), updatedAt: now, detailsAt: now };
}
function cardView(sample: HostCardEntry | undefined, time: number, version = "", name = "demo") {
  const entries = sample ? { [name]: sample } : {};
  return createHostCardSelector([name], version)({ entries, now: time }).get(name)!;
}
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe("紧凑主机卡状态", () => {
  test("只更新订阅主机的新样本，未过期的时钟和其他主机不触发渲染", () => {
    const select = createHostCardSelector(["a", "b"], "1.2.3");
    const entries = { a: entry(), b: entry() };
    const first = select({ entries, now });
    expect(select({ entries, now: now + 1000 })).toBe(first);
    expect(select({ entries: { ...entries, c: entry() }, now: now + 1100 })).toBe(first);
    const next = select({ entries: { ...entries, a: entry({ agentVersion: "1" }) }, now: now + 1200 });
    expect(next.get("b")).toBe(first.get("b"));
    expect(next.get("a")?.isAgentOutdated).toBe(true);
    expect(first.get("a")?.isAgentOutdated).toBe(false);
  });

  test("状态、采样和详情只在越过过期点时变化，时钟回拨能恢复", () => {
    for (const changes of [
      { updatedAt: now - 15000 },
      { snapshot: snapshot({ sampledAt: (now - 30000) / 1000 }) },
      { detailsAt: now - 90000 },
    ]) {
      const select = createHostCardSelector(["a", "b"]);
      const entries = { a: { ...entry(), ...changes }, b: entry() };
      const before = select({ entries, now: now - 1 });
      expect(select({ entries, now })).toBe(before);
      const after = select({ entries, now: now + 1 });
      expect(after.get("b")).toBe(before.get("b"));
      expect(after.get("a")?.metrics).not.toEqual(before.get("a")?.metrics);
      expect(select({ entries, now }).get("a")?.metrics).toEqual(before.get("a")?.metrics);
    }
  });

  test("零占用有效，不输出 SSH 地址；三个资源位置固定", () => {
    const html = renderToStaticMarkup(createElement(HostCardContent, { view: cardView(entry(), now), onEdit() {} }));
    expect(html).toContain('aria-valuenow="0"');
    expect(html.match(/role="meter"/g)?.length).toBe(3);
    expect(html.indexOf('demo CPU')).toBeLessThan(html.indexOf('demo 内存'));
    expect(html.indexOf('demo 内存')).toBeLessThan(html.indexOf('demo 磁盘'));
    expect(html).toContain("Agent v1.2.3");
    expect(html).not.toContain("SSH");
  });

  test("卡片只显示简短状态，不再叠变化长句", () => {
    const live = renderToStaticMarkup(createElement(HostCardContent, { view: cardView(entry(), now), onEdit() {} }));
    expect(live).toContain(">在线<");
    expect(live).not.toContain("还在涨");
    const failed = renderToStaticMarkup(createElement(HostCardContent, {
      view: cardView(entry({ connection: "failed", agentState: "unknown", error: "SSH failed" }), now, "", "down"), onEdit() {},
    }));
    expect(failed).toContain("连接失败");
    expect(failed).toContain('data-tone="danger"');
  });

  test("未知、缺失、未运行、连接失败分别呈现，不把零结构当读数", () => {
    expect(cardView(undefined, now).isUnknown).toBe(true);
    for (const [connection, agentState, label] of [
      ["online", "missing", "Agent 未安装"], ["online", "stopped", "Agent 未运行"],
      ["failed", "unknown", "Agent 状态未知"],
    ]) {
      const view = cardView(entry({ connection, agentState, error: "unavailable" }), now);
      expect(view.agentLabel).toBe(label);
      expect(view.metrics.every(metric => metric.value == null)).toBe(true);
      expect(view.isAttention).toBe(agentState !== "missing");
    }
    const missing = cardView(entry({ agentState: "missing", error: "agent 未安装" }), now);
    expect([missing.isUnmonitored, missing.isUnknown, missing.cardTone, missing.statusLabel]).toEqual([true, false, undefined, "未监控"]);
    expect(cardView(entry({ connection: "failed", agentState: "unknown", error: "SSH failed" }), now).statusLabel).toBe("连接失败");
  });

  test("版本与内置版本不一致时标记需要处理", () => {
    for (const [version, isOutdated] of [
      ["0.2.42", true], ["v0.2.9", true], ["0.1.100", true],
      ["0.2.53", false], ["v0.2.53", false], ["0.2.100", true], ["0.3.0", true], ["1.0.0", true],
      ["", false], ["unknown", true],
    ] as const) {
      expect(cardView(entry({ agentVersion: version }), now, "v0.2.53").isAgentOutdated).toBe(isOutdated);
    }
  });

  test("版本无悬浮提示与额外停靠点，版本不一致时保留无障碍说明", () => {
    for (const version of ["0.2.42", "0.2.53", "0.3.0", "unknown"]) {
      const html = renderToStaticMarkup(createElement(HostCardContent, {
        view: cardView(entry({ agentVersion: version }), now, "v0.2.53"), onEdit() {},
      }));
      const agent = html.match(/<span class="host-card-agent(?: [^"]*)?"[^>]*>[^<]*<\/span>/)?.[0];
      expect(agent).toBeDefined();
      expect(agent).not.toContain('tabindex');
      expect(agent).not.toContain('data-tip');
      if (version !== "0.2.53") {
        expect(agent).toContain('data-outdated="true"');
        expect(agent).toContain('role="note"');
        expect(agent).toContain('与内置版本 v0.2.53 不一致，需要处理');
      } else {
        expect(agent).not.toContain('data-outdated');
        expect(agent).not.toContain('可更新');
      }
    }
  });

  test("内置版本未知、Agent 状态异常或版本数据过期时不标记低版本", () => {
    const older = entry({ agentVersion: "0.2.42" });
    expect(cardView(older, now).isAgentOutdated).toBe(false);
    expect(cardView(older, now, "unknown").isAgentOutdated).toBe(true);
    expect(cardView(undefined, now, "0.2.53").isAgentOutdated).toBe(false);
    expect(cardView({ ...older, error: "request failed" }, now, "0.2.53").isAgentOutdated).toBe(false);
    expect(cardView(older, now + 15001, "0.2.53").isAgentOutdated).toBe(false);
    expect(cardView({ ...older, detailsAt: now - 90001 }, now, "0.2.53").isAgentOutdated).toBe(false);
    for (const agentState of ["missing", "stopped", "unknown"]) {
      expect(cardView(entry({ agentVersion: "0.2.42", agentState }), now, "0.2.53").isAgentOutdated).toBe(false);
    }
  });

  test("采集失败与过期撤下缓存仪表；磁盘单项失败保留 CPU/内存", () => {
    const failed = { ...entry(), error: "request failed" };
    expect(cardView(failed, now).metrics.every(metric => metric.value == null)).toBe(true);
    const stale = cardView(entry(), now + 15001);
    expect(stale.statusLabel).toBe("数据过期");
    expect(stale.metrics.every(metric => metric.value == null)).toBe(true);
    const partial = cardView(entry({ diskError: "disk failed" }), now);
    expect(partial.metrics.map(metric => metric.value)).toEqual([0, 25, undefined]);
    expect(partial.isAttention).toBe(true);
    const noSample = cardView(entry({ overview: null, overviewError: "尚无采样数据" }), now);
    expect(noSample.connection).toBe("online");
    expect(noSample.agentState).toBe("running");
    expect(noSample.metrics[0].value).toBeUndefined();
    expect(noSample.statusLabel).toBe("等待采样");
    const frozen = cardView(entry({ sampledAt: now / 1000 - 60 }), now);
    expect(frozen.statusLabel).toBe("数据过期");
    expect(frozen.metrics.map(metric => metric.value)).toEqual([undefined, undefined, 20]);
    expect(cardView({ ...entry(), detailsAt: now - 90001 }, now).metrics[2].value).toBeUndefined();
  });

  test("磁盘汇总正常时危险分区仍可见，计数去重并包含资源告警", () => {
    const gib = 1024 ** 3;
    const danger = entry({ disks: [
      { kind: "disk", total: 1000 * gib, used: 200 * gib, avail: 800 * gib },
      { kind: "mount", mount: "/data", total: 100 * gib, used: 98 * gib, avail: 2 * gib },
    ] as monitor.DiskInfo[] });
    const view = cardView(danger, now);
    expect(view.metrics[2].value).toBe(98);
    expect(view.metrics[2].detail).toContain("/data");
    expect(view.isAttention).toBe(true);
    const names = ["a", "a", "b", "c"];
    expect(summarizeHostCards(names, createHostCardSelector(names)({ entries: { a: entry(), b: danger }, now })))
      .toEqual({ normal: 1, attention: 1, danger: 1, unknown: 1, unmonitored: 0 });
    expect(view.metrics[2].tone).toBe("danger");
    expect(cardView(danger, now).cardTone).toBe("danger");
    expect(hostCardSurfaceState(cardView(danger, now), null).tone).toBe("danger");
    expect(hostCardSurfaceState(cardView(danger, now), "host-attention")).toEqual({ tone: "danger", isDimmed: false });
    expect(hostCardSurfaceState(cardView(entry(), now), "host-attention")).toEqual({ tone: undefined, isDimmed: true });
  });

  test("CPU 与内存达到 95% 时圆环数字标为 danger", () => {
    const overview = { ...snapshot().overview!, cpuPercent: 95, memPercent: 95 };
    const html = renderToStaticMarkup(createElement(HostCardContent, {
      view: cardView(entry({ overview }), now, "", "hot"), onEdit() {},
    }));
    for (const label of ["CPU", "内存"]) {
      const block = html.split(/class="host-card-metric(?: [^"]*)?"/).find(part => part.includes(`>${label}<`));
      expect(block).toContain('data-tone="danger"');
    }
  });

  test("CPU 达到 85% 时圆环数字标为 warn", () => {
    const overview = { ...snapshot().overview!, cpuPercent: 85, memPercent: 40 };
    const html = renderToStaticMarkup(createElement(HostCardContent, {
      view: cardView(entry({ overview }), now, "", "warm"), onEdit() {},
    }));
    const block = html.split(/class="host-card-metric(?: [^"]*)?"/).find(part => part.includes(`>CPU<`));
    expect(block).toContain('data-tone="warn"');
  });

  test("Agent 汇总去重，未安装不计入，失效数据计入待确认", () => {
    const entries = {
      running: entry({ agentVersion: "0.2.42" }),
      stopped: entry({ agentState: "stopped" }),
      missing: entry({ agentState: "missing" }),
      stale: { ...entry(), updatedAt: now - 15001 },
    };
    const names = ["running", "running", "stopped", "missing", "stale", "pending"];
    expect(summarizeHostAgents(names, createHostCardSelector(names, "0.2.53")({ entries, now })))
      .toEqual({ running: 1, problem: 1, unknown: 2, outdated: 1 });
    expect(summarizeHostAgents(["running"], createHostCardSelector(names)({ entries, now })).outdated).toBe(0);
  });

  test("高亮名单与汇总数量一致，区分主机待确认和 Agent 待确认", () => {
    const entries: Record<string, HostCardEntry> = {
      normal: entry(),
      resource: entry({ overview: { ...snapshot().overview!, cpuPercent: 96 } }),
      stopped: entry({ agentState: "stopped" }),
      missing: entry({ agentState: "missing" }),
      failed: entry({ connection: "failed", agentState: "unknown", error: "连接失败" }),
      partial: entry({ disks: [] }),
      outdated: entry({ agentVersion: "1.2.2" }),
      stale: { ...entry(), updatedAt: now - 15001 },
    };
    const names = [...Object.keys(entries), "pending", "resource"];
    const cards = createHostCardSelector(names, "1.2.3")({ entries, now });
    const fleet = summarizeHostCards(names, cards);
    const agents = summarizeHostAgents(names, cards);
    expect(fleet.danger).toBe(2);
    const cases: [HostCardHighlight, string[], number, Record<string, HostCardSurfaceTone>][] = [
      ["host-attention", ["resource", "stopped", "failed"], fleet.attention, {
        resource: "danger", stopped: "warn", failed: "danger",
      }],
      ["host-unknown", ["partial", "stale", "pending"], fleet.unknown, {
        partial: "info", stale: "info", pending: "info",
      }],
      ["host-unmonitored", ["missing"], fleet.unmonitored, { missing: "info" }],
      ["agent-problem", ["stopped"], agents.problem, { stopped: "warn" }],
      ["agent-unknown", ["failed", "stale", "pending"], agents.unknown, {
        failed: "info", stale: "info", pending: "info",
      }],
      ["agent-outdated", ["outdated"], agents.outdated, {
        outdated: "warn",
      }],
    ];
    for (const [highlight, expected, count, tones] of cases) {
      const highlighted = [...new Set(names)].filter(name => hostCardHighlightTone(cards.get(name)!, highlight));
      expect(highlighted).toEqual(expected);
      expect(highlighted.length).toBe(count);
      for (const name of highlighted) expect(hostCardHighlightTone(cards.get(name)!, highlight)).toBe(tones[name]);
    }
  });

  test("取消高亮、状态恢复和数据过期都会撤下原来的警告色", () => {
    const stopped = entry({ agentState: "stopped" });
    expect(hostCardHighlightTone(cardView(stopped, now), null)).toBeUndefined();
    expect(hostCardHighlightTone(cardView(stopped, now), "agent-problem")).toBe("warn");
    expect(hostCardHighlightTone(cardView(entry(), now), "agent-problem")).toBeUndefined();
    expect(hostCardHighlightTone(cardView(stopped, now + 15001), "agent-problem")).toBeUndefined();
    expect(hostCardHighlightTone(cardView(stopped, now + 15001), "agent-unknown")).toBe("info");
    expect(hostCardHighlightTone(cardView(entry({ agentVersion: "1.2.2" }), now), "agent-outdated")).toBeUndefined();
  });
});

describe("首页共享调度", () => {
  test("重复项只读一次、并发不超过上限，结果逐台更新且队尾不饥饿", async () => {
    const pending = new Map<string, (value: main.HostCardSnapshot) => void>();
    const calls: string[] = [];
    const poller = new HostCardPoller(name => {
      calls.push(name);
      return new Promise(resolve => pending.set(name, resolve));
    }, () => now);
    const names = Array.from({ length: HOST_CARD_MAX_IN_FLIGHT + 1 }, (_, i) => `h${i}`);
    poller.setHosts([names[0], ...names]);
    poller.setActive(true);
    try {
      expect(calls).toEqual(names.slice(0, HOST_CARD_MAX_IN_FLIGHT));
      pending.get("h1")!(snapshot({ name: "h1" }));
      await flush();
      expect(calls).toEqual(names);
      expect(poller.getSnapshot().entries.h1.snapshot?.name).toBe("h1");
      expect(poller.getSnapshot().entries.h0).toBeUndefined();
    } finally { poller.setActive(false); }
  });

  test("五秒/三十秒节奏、失败后恢复、暂停不排新任务且恢复不重叠", async () => {
    let clock = now;
    let isFailing = false;
    const details: boolean[] = [];
    const poller = new HostCardPoller(async (_, includeDetails) => {
      details.push(includeDetails);
      if (isFailing) throw new Error("failed");
      return snapshot({ detailsIncluded: includeDetails, disks: includeDetails ? snapshot().disks : null, agentVersion: includeDetails ? "1.2.3" : "" });
    }, () => clock);
    poller.setHosts(["a"]);
    poller.setActive(true);
    try {
      await flush();
      clock += 4999; poller.tick(); await flush();
      expect(details).toEqual([true]);
      clock += 1; poller.tick(); await flush();
      expect(details).toEqual([true, false]);
      expect(poller.getSnapshot().entries.a.snapshot?.agentVersion).toBe("1.2.3");
      expect(poller.getSnapshot().entries.a.snapshot?.disks?.length).toBe(1);
      isFailing = true; clock += 5000; poller.tick(); await flush();
      expect(cardView(poller.getSnapshot().entries.a, clock).metrics[0].value).toBeUndefined();
      poller.setActive(false); clock += 20000; poller.tick();
      expect(details.length).toBe(3);
      isFailing = false; poller.setActive(true); await flush();
      expect(details.at(-1)).toBe(true);
      expect(poller.getSnapshot().entries.a.error).toBeUndefined();
      expect(cardView(poller.getSnapshot().entries.a, clock).metrics[0].value).toBe(0);
    } finally { poller.setActive(false); }
  });

  test("只读可见主机：屏外不刷新但保留数据，滚入立即读取，null 恢复全员", async () => {
    let clock = now;
    const calls: string[] = [];
    const poller = new HostCardPoller(async name => {
      calls.push(name);
      return snapshot({ name });
    }, () => clock);
    poller.setHosts(["a", "b", "c"]);
    poller.setVisible(["b", "gone"]);
    poller.setActive(true);
    try {
      await flush();
      expect(calls).toEqual(["b"]);
      poller.setVisible(["c"]); await flush();
      expect(calls).toEqual(["b", "c"]);
      clock += HOST_CARD_POLL_MS; poller.tick(); await flush();
      expect(calls).toEqual(["b", "c", "c"]);
      expect(poller.getSnapshot().entries.b.snapshot?.name).toBe("b");
      poller.setVisible(null); await flush();
      expect(calls).toEqual(["b", "c", "c", "a", "b"]);
    } finally { poller.setActive(false); }
  });

  test("同时切换主机和可见范围时，不按旧视口采集新列表，保留已有缓存", async () => {
    const calls: string[] = [];
    const poller = new HostCardPoller(async name => {
      calls.push(name);
      return snapshot({ name });
    }, () => now);
    poller.setHosts(["a"]);
    poller.setActive(true);
    try {
      await flush();
      poller.setHosts(["a", "b", "c"], ["c"]);
      await flush();
      expect(calls).toEqual(["a", "c"]);
      expect(poller.getSnapshot().entries.a.snapshot?.name).toBe("a");
      poller.setHosts(["a", "b", "c"], ["a"]);
      await flush();
      expect(calls).toEqual(["a", "c"]);
    } finally { poller.setActive(false); }
  });

  test("侧栏灯和概览那一句同一口径，不吃剩余容量规则", () => {
    const overview = { cpuPercent: 4, memPercent: 20, memTotal: 8 * 1024 ** 3, cpuCount: 4, load1: 0.2, load5: 0.2, load15: 0.2 } as monitor.Overview;
    const disk = (used: number, total: number, avail: number) => [{ kind: "disk", total, used, avail }] as monitor.DiskInfo[];
    const gb = 1024 ** 3;
    expect(hostSidebarLamp()).toEqual({ text: "采集中", tone: "unknown" });
    expect(hostSidebarLamp(cardView(entry({ overview, agentVersion: "0.2.62" }), now))).toEqual({ text: "运行正常", tone: "ok" });
    expect(hostSidebarLamp(cardView(entry({ overview, disks: disk(86 * gb, 100 * gb, 14 * gb) }), now))).toEqual({ text: "磁盘偏高", tone: "warn" });
    expect(hostSidebarLamp(cardView(entry({ overview, disks: disk(96 * gb, 100 * gb, 4 * gb) }), now))).toEqual({ text: "磁盘空间不多", tone: "danger" });
    expect(hostSidebarLamp(cardView(entry({ overview: { ...overview, memPercent: 86 }, disks: disk(10 * gb, 100 * gb, 90 * gb) }), now))).toEqual({ text: "内存偏高", tone: "warn" });
    expect(hostSidebarLamp(cardView(entry({ overview, disks: disk(50 * gb, 1000 * gb, 8 * gb) }), now))).toEqual({ text: "运行正常", tone: "ok" });
    expect(hostSidebarLamp(cardView(entry({ connection: "failed", agentState: "unknown", error: "SSH failed" }), now)).tone).toBe("unknown");
    expect(hostSidebarLamp(cardView({ ...entry(), updatedAt: now - 20_000 }, now))).toEqual({ text: "数据过期", tone: "unknown" });
    expect(hostSidebarLamp(cardView(entry({ overview, diskError: "read failed", disks: [] }), now))).toEqual({ text: "部分采集异常", tone: "unknown" });
  });

  for (const isFailed of [false, true]) {
    test(`主机删除后同名重建，旧请求${isFailed ? "失败" : "成功"}也不影响新主机`, async () => {
      const reads: { resolve: (value: main.HostCardSnapshot) => void; reject: (err: Error) => void; isDetailed: boolean }[] = [];
      const poller = new HostCardPoller((_, isDetailed) => new Promise((resolve, reject) => {
        reads.push({ resolve, reject, isDetailed });
      }), () => now);
      poller.setHosts(["a"]);
      poller.setActive(true);
      try {
        poller.setHosts([]);
        poller.setHosts(["a"]);
        expect(reads.length).toBe(1);
        if (isFailed) reads[0].reject(new Error("旧地址连接失败"));
        else reads[0].resolve(snapshot({ agentVersion: "old" }));
        await flush();
        expect(poller.getSnapshot().entries.a).toBeUndefined();
        expect(reads.length).toBe(2);
        expect(reads[1].isDetailed).toBe(true);
        reads[1].resolve(snapshot({ agentVersion: "new" }));
        await flush();
        expect(poller.getSnapshot().entries.a.snapshot?.agentVersion).toBe("new");
      } finally { poller.setActive(false); }
    });
  }

  test("一轮采集只按实际结果通知订阅者，同轮换序不重发请求", async () => {
    const names = Array.from({ length: HOST_CARD_MAX_IN_FLIGHT }, (_, i) => `h${i}`);
    const reads: string[] = [];
    const poller = new HostCardPoller(async name => {
      reads.push(name);
      return snapshot({ name });
    }, () => now);
    const totals: number[] = [];
    const unsubscribe = poller.store.subscribe(state => totals.push(Object.keys(state.entries).length));
    poller.setHosts(names);
    poller.setActive(true);
    try {
      await flush();
      poller.setHosts([...names].reverse());
      await flush();
      expect(reads).toEqual(names);
      expect(totals).toEqual(names.map((_, i) => i + 1));
    } finally {
      unsubscribe();
      poller.setActive(false);
    }
  });

  test("同名换地址立即清空缓存，改备注不重复采集", async () => {
    const hosts = (hostName: string, note = "") =>
      new Map([["a", { name: "a", hostName, note } as sshconfig.HostConfig]]);
    const reads: boolean[] = [];
    const poller = new HostCardPoller(async (_, isDetailed) => {
      reads.push(isDetailed);
      return snapshot({ agentVersion: String(reads.length) });
    }, () => now);
    poller.setHosts(["a"], ["a"], hosts("demo-1"));
    poller.setActive(true);
    try {
      await flush();
      poller.setHosts(["a"], ["a"], hosts("demo-1", "新备注"));
      expect(reads).toEqual([true]);
      poller.setHosts(["a"], ["a"], hosts("demo-2"));
      expect(poller.getSnapshot().entries.a).toBeUndefined();
      await flush();
      expect(reads).toEqual([true, true]);
      expect(poller.getSnapshot().entries.a.snapshot?.agentVersion).toBe("2");
    } finally { poller.setActive(false); }
  });

  test("在途请求恢复时不重复，已删除主机的迟到结果不回填", async () => {
    let complete!: (value: main.HostCardSnapshot) => void;
    let count = 0;
    const poller = new HostCardPoller(() => {
      count++;
      return new Promise(resolve => { complete = resolve; });
    }, () => now);
    poller.setHosts(["a"]); poller.setActive(true);
    poller.setActive(false); poller.setActive(true);
    expect(count).toBe(1);
    poller.setHosts([]);
    complete(snapshot()); await flush();
    expect(poller.getSnapshot().entries.a).toBeUndefined();
    poller.setActive(false);
  });
});
