import { describe, expect, mock, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { monitor } from "../src/api";
import { OverviewResources, OverviewStatus, overviewStatusSentence, type OverviewMetric } from "../src/react/components/overview/device-overview";
import { HostOverviewProcesses, localAppsOverviewProcesses, processProgramName } from "../src/react/components/overview/host-overview-processes";
import { ResourceRing } from "../src/react/components/ui/resource-ring";
import { HostWorkbenchSummary, hostOverviewMetrics } from "../src/react/components/workbench/host-summary";
import { agentIssue, HostAgentAlert } from "../src/react/components/workbench/host-agent-alert";
import { OverviewSystemInfo } from "../src/react/components/overview/overview-identity";
import { HostWorkbenchHeader } from "../src/react/components/workbench/host-header";
import { OverviewIp, OverviewIpList } from "../src/react/components/overview/overview-ip";
import { HostOverviewNetwork } from "../src/react/components/overview/host-overview-network";

// 静态渲染验证点击卡片中的数据契约；真实开关与定位另做浏览器验收。
mock.module("../src/react/components/ui/popup", () => ({ Popup: ({ children }: { children: import("react").ReactNode }) => children }));

function metrics(cpu = 28.3, memory = 42.1): OverviewMetric[] {
  return [
    { id: "cpu", label: "CPU", text: `${cpu.toFixed(1)}%`, percent: cpu },
    { id: "memory", label: "内存", text: `${memory.toFixed(1)}%`, percent: memory },
    { id: "disk", label: "磁盘", text: "38.2%", percent: 38.2 },
    { id: "load", label: "负载", text: "2.16", detail: "1 分钟", percent: 21.6 },
  ];
}

function visibleText(html: string): string {
  return html.replace(/<[^>]+>/g, "");
}

function displayedValues(html: string): string[] {
  return [...html.matchAll(/<strong(?:\s[^>]*)?>(.*?)<\/strong>/g)]
    .map((match) => visibleText(match[1]));
}

test.each([
  ["Ubuntu 24.04.4 LTS", "Ubuntu"],
  ["Debian GNU/Linux 12", "Debian"],
  ["Unknown OS", ""],
  ["", ""],
])("远程概览的设备详情入口按系统显示图标：%s", (osRelease, distro) => {
  const data = { osRelease, cpuCount: 8, memTotal: 16 * 1024 ** 3, uptime: 120 } as monitor.Overview;
  const html = renderToStaticMarkup(<HostWorkbenchHeader host="test-host" data={data} isUnavailable={false} status="运行正常" onOpenMenu={() => {}} />);
  const trigger = html.match(/<button[^>]*aria-label="主机设备详情"[\s\S]*?<\/button>/)?.[0] || "";
  expect(trigger).toContain('aria-haspopup="dialog"');
  expect(html).not.toContain("打开终端");
  expect(html).not.toContain("检查 Agent");
  if (distro) {
    expect(trigger).toContain(`role="img" aria-label="${distro}"`);
  } else {
    expect(trigger).not.toContain('role="img"');
    expect(trigger).toContain("lucide-server");
  }
});

test("系统信息始终显示六项，SSH 只读，采集异常明确标记上次采样", () => {
  const data = { osRelease: "Ubuntu", kernel: "6.8.0", arch: "x86_64", uptime: 123 } as monitor.Overview;
  const html = renderToStaticMarkup(<OverviewSystemInfo data={data} ssh="root@192.0.2.1:22" sampledAt={1800000000000} isUnavailable />);
  expect(html.match(/<dt>/g)).toHaveLength(6);
  for (const text of ["Ubuntu", "6.8.0", "x86_64", "root@192.0.2.1:22", "已运行", "上次采样"]) expect(html).toContain(text);
  expect(html).not.toContain("<button");
  expect(html).not.toContain("Agent");
});

test("Agent 仅在异常时单独显示，安装期间禁止重复检查", () => {
  const agent = { ok: true, version: "0.2.67", checkedAt: "", rssKB: 0 };
  const render = (issue: string) => renderToStaticMarkup(<HostAgentAlert issue={issue} version={agent.version} latest="0.2.69" isInstalling onCheck={() => {}} />);
  expect(render(agentIssue(undefined, "0.2.69", null))).toBe("");
  expect(render(agentIssue(agent, undefined, null))).toBe("");
  expect(render(agentIssue(agent, "0.2.67", null))).toBe("");
  const html = render(agentIssue(agent, "0.2.69", null));
  for (const text of ["版本不一致", "当前版本", "内置版本", "0.2.67", "0.2.69", "检查 Agent", "disabled"]) expect(html).toContain(text);
  expect(agentIssue({ ...agent, ok: false, notInstalled: true }, undefined, null)).toBe("未安装");
  expect(agentIssue({ ...agent, ok: false }, undefined, null)).toBe("不可用");
  expect(agentIssue(undefined, undefined, new Error("offline"))).toBe("状态检查失败");
});

describe("概览资源展示", () => {
  test("四项读数固定并排，以连续圆环显示资源状态", () => {
    const html = renderToStaticMarkup(createElement(OverviewResources, { metrics: metrics() }));

    expect(html).toContain('aria-label="资源状态"');
    expect(visibleText(html)).not.toContain("资源状态");
    expect(displayedValues(html)).toEqual(["2.16", "28.3%", "42.1%", "38.2%"]);
    expect((html.match(/role="meter"/g) || []).length).toBe(4);
    const rings = html.match(/<svg[^>]* viewBox="0 0 128 128"[\s\S]*?<\/svg>/g) || [];
    expect(rings).toHaveLength(4);
    for (const ring of rings) {
      expect(ring).not.toContain("<rect");
      expect(ring.match(/<circle /g)).toHaveLength(2);
    }
    expect(html.match(/class="overview-metric-label(?: [^"]*)?">[^<]+<\/span>/g)).toHaveLength(4);
    expect(visibleText(html)).not.toContain("运行正常");
    expect(overviewStatusSentence(metrics())).toEqual({ text: "运行正常", tone: "ok" });
  });

  test("告警与数值波动不交换负载、CPU、内存、磁盘的位置", () => {
    const before = renderToStaticMarkup(createElement(OverviewResources, { metrics: metrics(96.1, 96) }));
    const after = renderToStaticMarkup(createElement(OverviewResources, { metrics: metrics(95.9, 96) }));

    expect(overviewStatusSentence(metrics(96.1, 96)).text).toBe("CPU 很高，内存很高");
    expect(overviewStatusSentence(metrics(95.9, 96)).text).toBe("内存很高，CPU 很高");
    expect(visibleText(before)).not.toContain("偏高");
    expect(visibleText(after)).not.toContain("很高");
    expect(displayedValues(before)).toEqual(["2.16", "96.1%", "96.0%", "38.2%"]);
    expect(displayedValues(after)).toEqual(["2.16", "95.9%", "96.0%", "38.2%"]);
  });

  test("采集失败保留缓存读数与位置，同时撤下有效数值仪表", () => {
    const cached = metrics(90, 42.1).map(metric => ({ ...metric, facts: [[metric.label, "原有明细"]] as [string, string][] }));
    const html = renderToStaticMarkup(createElement(OverviewResources, {
      metrics: cached,
      isUnavailable: true,
    }));

    expect(html).toContain('aria-label="资源状态"');
    expect(visibleText(html)).toContain("上次读数");
    expect(displayedValues(html)).toEqual(["2.16", "90.0%", "42.1%", "38.2%"]);
    expect(html).not.toContain('role="meter"');
    expect(html).not.toContain("aria-valuenow");
    expect(visibleText(html)).toContain("上次读数CPU原有明细");
  });

  test("首次采集失败不暗示存在历史读数", () => {
    const unknown = metrics().map((metric) => ({ ...metric, text: "—", percent: undefined }));
    const html = renderToStaticMarkup(createElement(OverviewResources, {
      metrics: unknown,
      isUnavailable: true,
    }));

    expect(visibleText(html)).toContain("暂无有效读数");
    expect(visibleText(html)).not.toContain("采集异常");
    expect(visibleText(html)).not.toContain("上次读数");
    expect(displayedValues(html)).toEqual(["—", "—", "—", "—"]);
    expect(html).not.toContain('role="meter"');
    expect(html).not.toContain("data-tip=");
  });
});

test("远程磁盘汇总较低时，危险分区仍告警并标明挂载点", () => {
  const gib = 1024 ** 3;
  const data: monitor.Overview = {
    cpuPercent: 20, memPercent: 30, memTotal: 8 * gib, memUsed: 2.4 * gib,
    swapPercent: 0, swapTotal: 0, swapUsed: 0, load1: 0.4, load5: 0.3, load15: 0.2,
    uptime: 86400, kernel: "6.8.0", osRelease: "Linux", cpuCount: 4, cpuModel: "Test CPU",
    hostname: "test-host", arch: "x86_64", ipAddress: "192.0.2.10",
    netRxBytes: 0, netTxBytes: 0, diskReadBytes: 0, diskWriteBytes: 0, diskIOCount: 0,
  };
  const disks: monitor.DiskInfo[] = [
    { kind: "disk", filesystem: "vda", mount: "vda", fsType: "", total: 1000 * gib, used: 200 * gib, avail: 800 * gib, percent: 20 },
    { kind: "mount", filesystem: "/dev/vda1", mount: "/", fsType: "ext4", total: 100 * gib, used: 98 * gib, avail: 2 * gib, percent: 98 },
  ];
  const html = renderToStaticMarkup(createElement(HostWorkbenchSummary, {
    data, disks, isUnavailable: false, isDiskUnavailable: false,
  }));

  expect(visibleText(html)).not.toContain("磁盘偏高");
  expect(overviewStatusSentence(hostOverviewMetrics(data, disks, false)).text).toBe("磁盘空间不多");
  expect(displayedValues(html)[3]).toBe("98.0%");
  expect(visibleText(html)).toContain("/ 98 GB / 100 GB");
  expect(hostOverviewMetrics(data, [disks[0]], false).map(metric => metric.detail)).toEqual(["1 分钟平均", "4 核", "2.4 / 8 GB", "200 / 1000 GB"]);
  expect(displayedValues(html)).toEqual(["0.40", "20.0%", "30.0%", "98.0%"]);
  expect(html).toContain('aria-label="负载详情"');
  expect(html).toContain('aria-label="CPU详情"');
  expect(html).toContain('aria-haspopup="dialog"');
  for (const value of ["型号：Test CPU", "核心数：4 核", "5 分钟：0.30", "15 分钟：0.20", "系统容量：8 GB", "Swap：未启用", "挂载点：/", "设备：/dev/vda1", "可用：2 GB"]) {
    const [label, reading] = value.split("：");
    expect(html).toContain(`<dt>${label}</dt><dd>${reading}</dd>`);
  }
  const highLoad = renderToStaticMarkup(createElement(HostWorkbenchSummary, {
    data: { ...data, load1: 4 }, disks: [], isUnavailable: false, isDiskUnavailable: false,
  }));
  expect(overviewStatusSentence(hostOverviewMetrics({ ...data, load1: 4 }, [], false)).text).toBe("负载很高");
  expect(displayedValues(highLoad)).toEqual(["4.00", "20.0%", "30.0%", "—"]);
  expect(visibleText(highLoad)).toContain("1 分钟平均");
});

test("概览地址逐个复制，保留显示后缀，缺失时不显示复制按钮", () => {
  const html = renderToStaticMarkup(<OverviewIpList values="192.0.2.10/24, 192.0.2.21（出口）" />);
  expect(html.match(/aria-label="复制 [^"]+"/g)).toEqual(['aria-label="复制 192.0.2.10"', 'aria-label="复制 192.0.2.21"']);
  expect(visibleText(html)).toContain("192.0.2.10/24");
  expect(visibleText(html)).toContain("192.0.2.21（出口）");
  const ssh = renderToStaticMarkup(<OverviewIp value="192.0.2.10" suffix=":22" />);
  expect(ssh).toContain('aria-label="复制 192.0.2.10"');
  expect(visibleText(ssh)).toContain("192.0.2.10:22");
  expect(renderToStaticMarkup(<OverviewIp value="—" />)).not.toContain("<button");
});

test("远程网络摘要优先展示物理网卡，详情保留全部网卡，失败时不暗示实时连接", () => {
  const network: monitor.NetworkSnapshot = {
    privateIPs: ["192.0.2.10"], publicIPs: [], dockerIPs: ["172.17.0.1"],
    egressPublicIP: "203.0.113.10", egressPublicLoc: "中国 浙江 杭州  电信", defaultGateway: "192.0.2.1",
    connections: [], slowConnections: [], connTotal: 0, connEstablished: 0, connListen: 0, connTimeWait: 0,
    interfaces: ["veth0", "docker0", "lo", "eth0"].map((name, i) => ({
      name, kind: i === 3 ? "physical" : "virtual", state: "UP", mtu: 1500, mac: "02:00:00:00:00:01",
      ipv4: [`192.0.2.${10 + i}`], rxBytes: 1024, txBytes: 2048, rxPackets: 1, txPackets: 2,
    })),
  };
  const render = (isUnavailable: boolean) => renderToStaticMarkup(createElement(HostOverviewNetwork, {
    network, privateIP: (network.privateIPs ?? []).join(", "), publicIP: network.egressPublicIP, isUnavailable, isLoading: false,
  }));
  const html = render(false);
  expect(html).toContain("203.0.113.10");
  expect(html).toContain('<span data-tip="中国 浙江 杭州  电信">杭州 电信</span>');
  expect(html).toContain('aria-label="复制 203.0.113.10"');
  expect(html).toContain('aria-label="复制 192.0.2.13"');
  expect(html.indexOf('aria-label="eth0 网卡详情"')).toBeLessThan(html.indexOf('aria-label="docker0 网卡详情"'));
  expect(visibleText(html)).toContain("veth0");
  for (const value of ["192.0.2.1", "203.0.113.10", "02:00:00:00:00:01", "接收（累计）", "发送（累计）"]) expect(visibleText(html)).toContain(value);
  const stale = render(true);
  expect(visibleText(stale)).toContain("网络采集异常，显示上次读数");
  expect(stale).not.toContain('bg-success-soft');
});

test("概览圆环直接使用健康分级色，显式温度分档优先于满格百分比", () => {
  for (const [value, expected] of [[32.5, "ok"], [74.6, "ok"], [82.6, "ok"], [85, "warn"], [94.9, "warn"], [95, "danger"]] as const) {
    const html = renderToStaticMarkup(createElement(ResourceRing, { value, label: "CPU", valueText: `${value}%`, children: "CPU" }));
    expect(html).toContain(`stroke:var(--meter-${expected})`);
  }
  const temperature = renderToStaticMarkup(createElement(ResourceRing, {
    value: 88, max: 120, tone: "danger", label: "温度", valueText: "88°C", children: "温度",
  }));
  expect(temperature).toContain("stroke:var(--meter-danger)");
});

test("圆环的零、满格、超量与未知值不会误报占比", () => {
  for (const value of [0, 0.1, 50, 100, 150, undefined, NaN]) {
    const html = renderToStaticMarkup(createElement(ResourceRing, { value, label: "CPU", valueText: String(value), children: "CPU" }));
    const isKnown = typeof value === "number" && Number.isFinite(value);
    const percent = isKnown ? Math.min(100, value) : 0;
    expect(html).not.toContain("<rect");
    expect((html.match(/<circle /g) || []).length).toBe(percent > 0 ? 2 : 1);
    if (percent > 0) expect(html).toContain(`stroke-dasharray="${percent} 100"`);
    if (!isKnown) expect(html).not.toContain("aria-valuenow");
  }
});

test("单项采集失败只撤下该项仪表，不把缓存当成健康读数", () => {
  const items = metrics().map(metric => ({ ...metric, facts: [[metric.label, "原有明细"]] as [string, string][], isUnavailable: metric.id === "disk" }));
  const html = renderToStaticMarkup(createElement(OverviewResources, { metrics: items }));
  expect((html.match(/role="meter"/g) || []).length).toBe(3);
  expect(visibleText(html)).not.toContain("部分采集异常");
  expect(overviewStatusSentence(items)).toEqual({ text: "部分采集异常", tone: "unknown" });
  const highCpu = items.map(metric => metric.id === "cpu" ? { ...metric, percent: 96 } : metric);
  expect(overviewStatusSentence(highCpu).text).toBe("部分采集异常");
  expect(displayedValues(html)).toEqual(["2.16", "28.3%", "42.1%", "38.2%"]);
  expect(visibleText(html)).toContain("上次读数磁盘原有明细");
  expect(visibleText(html)).toContain("CPU原有明细");
});

test("状态句按圆环占比排序，失败和读不全时不说高低", () => {
  const base = metrics(90, 90).map(metric => metric.id === "disk" ? { ...metric, percent: 96 } : metric.id === "load" ? { ...metric, percent: 90 } : metric);
  expect(overviewStatusSentence(base).text).toBe("磁盘空间不多，内存偏高，CPU 偏高，负载偏高");
  const tied = metrics(90, 90).map(metric => ({ ...metric, percent: 90 }));
  expect(overviewStatusSentence(tied).text).toBe("磁盘偏高，内存偏高，CPU 偏高，负载偏高");
  expect(overviewStatusSentence(metrics(), { isLoading: true })).toEqual({ text: "采集中", tone: "unknown" });
  expect(overviewStatusSentence(metrics(96, 20), { isUnavailable: true, failureTitle: "SSH 连接超时" })).toEqual({ text: "SSH 连接超时", tone: "unknown" });
  const mark = renderToStaticMarkup(createElement(OverviewStatus, { text: "运行正常", tone: "ok" }));
  expect(mark).toContain('data-tone="ok"');
  expect(mark).toContain("运行正常");
});

test("概览进程保持采集顺序，只取前五，失败和读取中不给入口", () => {
  expect(processProgramName("/usr/bin/java -jar app.jar")).toBe("java");
  expect(processProgramName("nginx: master process")).toBe("nginx:");
  expect(processProgramName("[kworker/u32:0-flush-8:0]")).toBe("kworker");
  expect(processProgramName("  ")).toBe("");
  expect(localAppsOverviewProcesses([
    { procs: [{ pid: 1, cpu: 3, rss: 10, cmd: "one" }, { pid: 1, cpu: 9, rss: 1, cmd: "dup" }] },
    { procs: [{ pid: 2, cpu: 5, rss: 20, args: ["/bin/two"] }] },
  ]).map((row) => row.pid)).toEqual([1, 2]);
  const rows = [
    { pid: 1, cpu: 10, rss: 1, cmd: "low" },
    { pid: 2, cpu: 40, rss: 1, cmd: "/usr/bin/a" },
    { pid: 3, cpu: 40, rss: 9, cmd: "/usr/bin/b" },
    { pid: 4, cpu: 5, rss: 1, cmd: "c" },
    { pid: 5, cpu: 30, rss: 1, cmd: "d" },
    { pid: 6, cpu: 20, rss: 1, cmd: "e" },
    { pid: 7, cpu: 1, rss: 1, cmd: "f" },
  ];
  const ready = renderToStaticMarkup(createElement(HostOverviewProcesses, { phase: "ready", rows, onOpenAll: () => {} }));
  expect(ready).toContain(">a<");
  expect(ready).toContain('data-tip="/usr/bin/a"');
  expect(visibleText(ready)).toContain("40.0%");
  expect(ready.indexOf(">low<")).toBeLessThan(ready.indexOf(">a<"));
  expect(ready).not.toContain(">e<");
  expect(ready).not.toContain("aria-sort");
  expect(ready.match(/<thead[\s\S]*?<\/thead>/)?.[0]).not.toContain("<button");
  expect(visibleText(ready)).not.toContain("全部进程");
  expect(ready).toContain('aria-label="全部进程"');
  expect(ready).not.toContain("结束进程");
  const body = ready.match(/<tbody[^>]*>[\s\S]*<\/tbody>/)?.[0] || "";
  expect((body.match(/<tr /g) || []).length).toBe(5);
  const empty = renderToStaticMarkup(createElement(HostOverviewProcesses, { phase: "ready", rows: [], onOpenAll: () => {} }));
  expect(visibleText(empty)).toContain("没有进程");
  expect(visibleText(empty)).not.toContain("全部进程");
  expect(empty).toContain('aria-label="全部进程"');
  const failed = renderToStaticMarkup(createElement(HostOverviewProcesses, { phase: "error", rows, onOpenAll: () => {} }));
  expect(visibleText(failed)).toContain("进程暂时读不到");
  expect(failed).not.toContain("全部进程");
  const loading = renderToStaticMarkup(createElement(HostOverviewProcesses, { phase: "loading", rows: [], onOpenAll: () => {} }));
  expect(visibleText(loading)).toContain("采集中");
  expect(loading).not.toContain("全部进程");
});

test("概览首次采集前不展示虚构的历史采样时间和零读数", () => {
  const html = renderToStaticMarkup(<OverviewSystemInfo sampledAt={0} isUnavailable />);
  expect(visibleText(html)).toContain("采样时间—");
  expect(visibleText(html)).not.toContain("上次采样");
  const values = hostOverviewMetrics(undefined, undefined, true);
  expect(values.map(metric => metric.text)).toEqual(["—", "—", "—", "—"]);
  expect(values.every(metric => metric.percent === undefined && !metric.facts)).toBe(true);
});

test("CPU 核心数未知时保留真实负载，明细里的三个时间窗口按顺序展示", () => {
  const data = {
    cpuCount: 0, load1: 0, load5: 0.15, load15: 0.28,
    cpuPercent: 0, memPercent: 0, memTotal: 0, memUsed: 0,
  } as monitor.Overview;
  const [load, cpu] = hostOverviewMetrics(data, undefined, false);
  expect(load.text).toBe("0.00");
  expect(load.percent).toBeUndefined();
  expect(load.facts?.slice(0, 3)).toEqual([["1 分钟", "0.00"], ["5 分钟", "0.15"], ["15 分钟", "0.28"]]);
  expect(cpu.percent).toBe(0);
});

test("概览保留原始读数的小数位、单位和缺失值，负载不显示折算后的百分比", () => {
  const data = metrics(12, 0);
  data[3].text = "0.00";
  data[3].percent = 0;
  data[2].text = "—";
  data[2].percent = undefined;
  const html = renderToStaticMarkup(<OverviewResources metrics={data} />);
  expect(displayedValues(html)).toEqual(["0.00", "12.0%", "0.0%", "—"]);
  expect(html).toContain('aria-valuetext="12.0%"');
  expect(html).toContain('aria-valuetext="0.00"');
});
