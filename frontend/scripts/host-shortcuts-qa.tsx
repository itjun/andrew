/** Dev-only: run the real App with isolated host data and no native/remote calls. */
import { createRoot } from "react-dom/client";
import { onlineManager } from "@tanstack/react-query";
import { CancellablePromise } from "@wailsio/runtime";
import { api } from "@/api";
import { TooltipLayer } from "@/react/components/ui/tooltip";
import "@/react/styles/globals.css";

const params = new URLSearchParams(location.search);
if (params.has("offline")) onlineManager.setOnline(false);
Object.defineProperty(navigator, "platform", { configurable: true, value: params.get("os") === "win" ? "Win32" : "MacIntel" });
const fleetSize = Number(params.get("fleet")) || 96;
const extraHosts = params.has("fleet") ? fleetSize - 6 : params.has("many") ? 24 : 0;
const names = ["dev-build", "app-main", "app-raven", "gateway", "docs", "staging", ...Array.from({ length: extraHosts }, (_, i) => `demo-host-${i + 1}`)];
const systems = ["Ubuntu 22.04 LTS", "Debian 12", "Rocky Linux 9", "Alpine Linux", "CentOS Stream", "Fedora Linux"];
const hosts = names.map((name) => ({ name, connectionId: "qa-" + name, hostName: "example.invalid", user: "demo", port: "22", identityFile: "", proxyJump: "", proxyCommand: "", identityAgent: "", forwardAgent: false, hostKeyAlgos: "" }));
const groups: { id: string; name: string; parentId?: string; order: number; hosts: string[] }[] = [
  { id: "dev", name: "开发环境", order: 0, hosts: [names[0], names[3]] },
  { id: "apps", name: "业务服务", order: 1, hosts: [names[1], names[2]] },
];
const gb = 1024 ** 3;
window.addEventListener("qa-replace-connection", event => {
  const host = hosts.find(item => item.name === (event as CustomEvent<string>).detail);
  if (!host) throw new Error("主机不存在");
  host.hostName = "replacement.invalid";
  host.connectionId = "next-" + host.name;
});
if (params.has("fleet")) groups[0].hosts.push(...names.slice(6));
let diskReads = 0;
let hostReads = 0;
let fleetReads = 0;
// Every unconfigured API is also replaced, so this fixture cannot reach a host.
for (const key of Object.keys(api)) Object.assign(api, { [key]: async () => [] });
Object.assign(api, {
  listHosts: async () => { hostReads++; document.documentElement.dataset.hostReads = String(hostReads); return params.has("empty") ? [] : structuredClone(hosts.filter(host => host.name !== document.documentElement.dataset.omitHost)); },
  listGroups: async () => params.has("empty") ? [] : structuredClone(groups),
  agentLatestVersion: async () => "1.0.0",
  checkAgent: async () => {
    document.documentElement.dataset.fleetReads = String(++fleetReads);
    return { ok: true, binaryState: "installed", agentVersion: "1.0.0", items: [] };
  },
  collectOverview: async () => ({
    cpuPercent: 12, memPercent: 25, memTotal: 4 * gb, memUsed: gb,
    swapPercent: 0, swapTotal: 0, swapUsed: 0, load1: 0.1, load5: 0.2, load15: 0.3,
    uptime: 7200, kernel: "6.8", osRelease: systems[0], cpuCount: 4, cpuModel: "demo",
    hostname: "demo", arch: "x86_64", ipAddress: "192.0.2.1", netRxBytes: 0, netTxBytes: 0,
    diskReadBytes: 0, diskWriteBytes: 0, diskIOCount: 0,
  }),
  collectNetwork: async () => ({ interfaces: [], connections: [], publicIPs: [], privateIPs: [], dockerIPs: [] }),
  listHostIcons: async () => names.map((host, index) => ({ host, osRelease: systems[index % systems.length] })),
  collectDisks: async (host: string) => {
    document.documentElement.dataset.diskTarget = host;
    diskReads++; document.documentElement.dataset.diskReads = String(diskReads);
    if (params.has("diskBands")) return [
      { kind: "disk", filesystem: "vda", total: 80 * gb, used: 44 * gb, avail: 36 * gb, percent: 55 },
      { kind: "mount", filesystem: "/dev/vda1", mount: "/", total: 80 * gb, used: 44 * gb, avail: 36 * gb, percent: 55 },
    ];
    return [
      { kind: "disk", filesystem: "vda", total: 40 * gb, used: 10.4 * gb, avail: 29.6 * gb, percent: 26.1 },
      { kind: "mount", filesystem: "/dev/vda1", mount: "/", fsType: "ext4", total: 39.3 * gb, used: 10.4 * gb, avail: 28.9 * gb, percent: 28 },
    ];
  },
  collectLargestFiles: async () => ({ files: Array.from({ length: 10 }, (_, i) => ({ name: `example-${i + 1}.bin`, dir: "/usr/local/share", path: `/usr/local/share/example-${i + 1}.bin`, size: (150 - i * 10) * 1024 ** 2 })), elapsedMs: 9300 }),
  getPanelConfigStatus: async () => ({ needsReview: false }),
  getMyEgress: async () => ({ ip: "203.0.113.8", location: "示例" }),
  getLaunchAtLoginState: async () => ({ enabled: false, supported: true, reason: "" }),
  getAppInfo: async () => ({ appName: "Andrew", description: "桌面运维工作台", version: "本地验证", os: "darwin", arch: "arm64", copyright: "Andrew", goVersion: "go1.25", commit: "fixture", agentVer: "1.0" }),
  listSystemFonts: async () => [],
  getUpdateState: async () => ({ enabled: false, autoCheck: false, status: "idle", latest: "1.0.0" }),
  checkUpdate: async () => ({ enabled: false, autoCheck: false, status: "idle", latest: "1.0.0" }),
  getApplicationData: async () => ({ preferences: {} }),
});
if (params.has("focus")) {
  const now = Date.now();
  const messages = names.slice(0, 3).map((host, index) => ({
    id: "fx" + index, incidentId: "fx" + index, host, kind: "cpu", state: "down", title: "测试告警",
    detail: "", level: "warn", stage: "fire", channels: ["inApp"], metric: "", value: "", threshold: "",
    peak: "", service: "", read: !params.has("unreadFirst") || index !== 0, at: now - index * 5000,
  }));
  if (params.has("longHistory")) {
    for (let i = 0; i < 140; i++) {
      const id = "event-" + i;
      const event = { ...messages[0], id, incidentId: id, host: id, at: now - 16000 - i * 5000 };
      messages.push(event);
      if (i === 120) messages.push({ ...event, id: id + "-up", state: "up", at: event.at + 2000 });
    }
  }
  if (params.has("subscriptions")) {
    Object.assign(messages[0], {
      kind: params.has("legacyControl") ? "app:sapi-agent" : "app:java:orders",
      host: "demo-host-85", service: params.has("javaOnly") ? "订单" : "sapi-agent",
    });
  }
  let reads = 0;
  Object.assign(api, {
    markAlertsRead: async (ids: string[]) => {
      document.documentElement.dataset.marked = ids.join(",");
      for (const message of messages) if (ids.includes(message.id)) message.read = true;
    },
    listAlertHistory: async () => {
      const request = ++reads;
      document.documentElement.dataset.historyReads = String(request);
      if (reads > 1) {
        await (window as typeof window & { readAlerts: () => Promise<void> }).readAlerts();
        const more = [...messages, { ...messages[0], id: "later", incidentId: "later", host: "cert-node", kind: "cert" }];
        if (params.has("hostOnly")) more.push({
          ...messages[0], id: "unread", incidentId: "unread", kind: "cert", read: request > (params.has("interrupt") ? 3 : 2),
        });
        if (request === 5) more.push({ ...messages[0], id: "latest", incidentId: "latest", host: "latest-node" });
        return more;
      }
      return messages;
    },
  });
}
if (params.has("dialogs")) {
  const { remoteWrite } = window as typeof window & { remoteWrite: (...args: string[]) => Promise<void> };
  Object.assign(api, {
    agentGetWatch: async () => ({ yaml: "services: []" }),
    agentPutWatch: async (host: string) => {
      await remoteWrite("监视配置", host);
      return { isConfirmed: true };
    },
    checkCertPair: async (paths: string[]) => {
      await remoteWrite("校验", ...paths);
      return { certPath: paths[0], keyPath: paths[1] ?? paths[0], revision: "checked" };
    },
    uploadCertPair: (...args: Parameters<typeof api.uploadCertPair>) => remoteWrite("上传", ...args),
  });
}
if (params.has("apps")) {
  const points = [{ ts: 1700000000, heapUsed: 512, rss: 1024, cpuPercent: 2, gcPauseMs: 10 }];
  let chartReads = 0;
  Object.assign(api, {
    agentWatchEvents: async () => Array.from({ length: Number(params.get("events")) || 0 }, (_, i) => ({
      ts: 1700000000 - i, layer: "app", kind: "info",
      msg: "事件 " + (i + 1) + (params.has("wrap") && i === 77 ? " 长行".repeat(70) : ""),
    })),
    agentWatchRange: async () => {
      document.documentElement.dataset.chartReads = String(++chartReads);
      return { points };
    },
    agentRange: async () => ({ points }),
    agentWatchInstances: async (host: string) => {
      const service = hosts.find(item => item.name === host)?.hostName === "replacement.invalid" ? "new-ops" : "test-ops";
      return [{ service, group: "std", healthUp: true, runtime: "java", jarPath: params.has("appLogs") ? `/demo/${service}.jar` : "", pid: 42, port: 8123, processUp: true, deployVer: "261001_01", screen: "demo", startTime: 0 }];
    },
    collectRuntimeProcs: async () => [{ pid: 42, identity: "boot:42:1", cpu: 1, mem: 2, rss: 1234567, elapsed: 60, user: "demo", args: "demo-worker", ports: [8123], entry: "demo.jar", deploy: "fixture" }],
    collectJavaDetail: async () => null,
    readAppLog: (window as typeof window & { readServiceLog: typeof api.readAppLog }).readServiceLog,
    agentAppShutdown: (window as typeof window & { shutdownApp?: typeof api.agentAppShutdown }).shutdownApp
      ?? (async () => ({ ok: false, msg: "模拟下架失败" })),
    killProcess: (window as typeof window & { endProcess: typeof api.killProcess }).endProcess,
  });
}
if (params.has("inspectApp")) {
  const qa = window as typeof window & {
    readAppRuntime: typeof api.collectRuntimeProcs;
    readAppDetail: typeof api.collectJavaDetail;
    readAppWatch: typeof api.agentGetWatch;
    writeAppWatch: typeof api.agentPutWatch;
    killAppProc: typeof api.killProcess;
  };
  Object.assign(api, {
    collectRuntimeProcs: qa.readAppRuntime,
    collectJavaDetail: qa.readAppDetail,
    agentGetWatch: qa.readAppWatch,
    agentPutWatch: qa.writeAppWatch ?? api.agentPutWatch,
    killProcess: qa.killAppProc,
  });
}
if (params.has("orders")) {
  const { saveOrder } = window as typeof window & {
    saveOrder: (id: string, order: string[]) => Promise<string | undefined>;
  };
  let isReadBlocked = false;
  async function write(id: string, order: string[], apply: () => void) {
    const result = await saveOrder(id, order);
    if (result === "未知" || result === "已写入但超时") {
      if (result === "已写入但超时") apply();
      isReadBlocked = true;
      throw new Error("模拟超时");
    }
    apply();
    if (result === "已提交") throw new Error("旧存储同步失败");
  }
  Object.assign(api, {
    listGroups: async () => {
      if (isReadBlocked) {
        isReadBlocked = false;
        throw new Error("模拟回读失败");
      }
      return structuredClone(groups);
    },
    reorderGroupHosts: (id: string, order: string[]) => write(id, order, () => {
      groups.find(group => group.id === id)!.hosts = order;
    }),
    getHostPassword: async () => "fixture",
    updateHost: async (host: { name: string }) => ({
      message: await saveOrder("编辑", [host.name]),
      connectionId: "saved-" + host.name,
    }),
    assignHost: (host: string, id: string, connectionId: string) => write("移动", [host, id, connectionId], () => {
      for (const group of groups) group.hosts = group.hosts.filter(name => name !== host);
      groups.find(group => group.id === id)?.hosts.push(host);
    }),
    reorderGroups: (_parent: string, order: string[]) => write("分组", order, () => {
      for (const group of groups) group.order = order.indexOf(group.id);
    }),
  });
}
if (params.has("guardEdit")) {
  const { hostEditAttempt } = window as typeof window & { hostEditAttempt: () => Promise<void> };
  Object.assign(api, { getHostPassword: async () => "", updateHost: hostEditAttempt });
}
if (params.has("setupCheck")) {
  const qa = window as typeof window & Pick<typeof api, "inspectZsh" | "prepareHostSetupCommand" | "startHostSetup">;
  Object.assign(api, {
    inspectZsh: qa.inspectZsh, prepareHostSetupCommand: qa.prepareHostSetupCommand, startHostSetup: qa.startHostSetup,
    getZshSetup: async () => ({ state: "idle", logs: [], options: {}, startedAt: 0 }),
  });
}
if (params.has("deletion")) {
  window.addEventListener("qa-change-child", () => {
    groups.push({ id: "late-child", parentId: "apps", name: "追加子组", order: 0, hosts: [] });
  });
  const { groupOperation } = window as typeof window & { groupOperation: (action: string, id: string) => Promise<string | void> };
  let isNextReadFailing = false;
  Object.assign(api, {
    reorderGroups: async (_parent: string, ids: string[]) => { void groupOperation("排序", ids.join(",")); },
    previewDeleteGroup: async (id: string) => {
      await groupOperation("预览", id);
      return { groupCount: 1, hostCount: 2, revision: JSON.stringify(groups.filter(group => group.id === id || group.parentId === id)) };
    },
    renameGroup: async (id: string, name: string) => {
      const result = await groupOperation("修改分组", name);
      const group = groups.find(group => group.id === id);
      if (!group) throw new Error("旧分组不存在");
      if (result === "未保存且回读失败") {
        isNextReadFailing = true;
        throw new Error("模拟未保存");
      }
      if (result === "其他分组占用") {
        Object.assign(groups[1], { id: name, name });
      } else {
        Object.assign(group, { id: name, name });
      }
      if (result === "已保存但刷新失败") {
        isNextReadFailing = true;
        return name;
      }
      isNextReadFailing = result === "回读失败";
      if (result) throw new Error("分组改名回执丢失");
      return name;
    },
    deleteGroup: async (id: string) => {
      await groupOperation("删除", id);
      const index = groups.findIndex(group => group.id === id);
      if (index >= 0) groups.splice(index, 1);
      isNextReadFailing = true;
    },
    listGroups: async () => {
      if (isNextReadFailing) {
        isNextReadFailing = false;
        throw new Error("模拟列表刷新失败");
      }
      return structuredClone(groups);
    },
    deleteHost: async (name: string) => {
      const result = await groupOperation("删除主机", name);
      const index = hosts.findIndex((host) => host.name === name);
      if (index >= 0) hosts.splice(index, 1);
      if (result === "回读失败") isNextReadFailing = true;
      if (result) throw new Error("模拟删除超时");
    },
  });
}
if (params.has("writes")) {
  const { hostOperation } = window as typeof window & { hostOperation: (operation: string, name?: string) => Promise<string | void> };
  function rename(name: string, newName: string) {
    hosts.find(host => host.name === name)!.name = newName;
    for (const item of groups) item.hosts = item.hosts.map(host => host === name ? newName : host);
  }
  Object.assign(api, {
    upsertGroup: (group: { name: string }) => hostOperation("新建分组", group.name),
    addHost: async (host: { name: string }) => ({ message: await hostOperation("添加主机", host.name), connectionId: "added-" + host.name }),
    renameHost: async (name: string, newName: string) => {
      await hostOperation("重命名", name + "/" + newName);
      rename(name, newName);
    },
    updateHost: async ({ name, newName }: { name: string; newName: string }) => {
      const message = await hostOperation("编辑主机", newName);
      rename(name, newName);
      return { message, connectionId: "updated-" + newName };
    },
    getHostPassword: async () => "",
    assignHost: async (host: string, group: string, connectionId: string) => {
      await hostOperation("设置分组", [host, group, connectionId].join("/"));
      for (const item of groups) item.hosts = item.hosts.filter(name => name !== host);
      groups.find(item => item.id === group)?.hosts.push(host);
    },
    listGroups: async () => { await hostOperation("刷新"); return structuredClone(groups); },
  });
}
const { updateSettings } = await import("@/react/state/settings");
if (params.has("aliasEdit")) {
  const { saveSubscriptions } = window as typeof window & { saveSubscriptions: typeof api.setNotifySubs };
  updateSettings({ hostResourceNotifySubs: { "app-main": ["cpu"] }, alertRepeatMinutes: 1 });
  window.addEventListener("change-repeat", () => updateSettings({ alertRepeatMinutes: 15 }));
  Object.assign(api, {
    getHostPassword: async () => "test-only",
    setNotifySubs: saveSubscriptions,
    getNotifySubs: async () => {
      if (params.has("unavailable")) throw new Error("订阅读取失败");
      return { fromDisk: true, hostResourceNotifySubs: { renamed: ["cpu"] } };
    },
    updateHost: async ({ name, newName, port }: { name: string; newName: string; port: string }) => {
      const current = hosts.find(host => host.name === name)!;
      current.name = newName;
      current.connectionId = "edited-" + newName;
      current.port = String(Number(port));
      for (const group of groups) group.hosts = group.hosts.map(item => item === name ? newName : item);
      if (params.has("timeout")) throw new Error("请求超时");
      return { connectionId: current.connectionId, message: "" };
    },
  });
}
if (params.has("groupStatus")) {
  api.agentStatus = (window as typeof window & { readGroupStatus: typeof api.agentStatus }).readGroupStatus;
}
if (params.has("repair")) {
  const { agentInstall } = await import("@/react/state/agent-install");
  window.addEventListener("qa-batch-uninstall", () => {
    void agentInstall.run(Array.from({ length: 60 }, (_, index) => ({
      host: "qa-" + index, action: "uninstall", connectionId: "qa-id-" + index,
    })));
  });
  window.addEventListener("qa-batch-repair", event => {
    const count = (event as CustomEvent<number>).detail;
    void agentInstall.run(Array.from({ length: count }, (_, index) => ({
      host: "qa-" + index + (index % 11 === 3 ? "-长主机名".repeat(20) : ""),
      action: "upgrade", connectionId: "qa-id-" + index,
    })));
  });
  Object.assign(api, {
    checkAgent: async () => ({ binaryState: "installed", agentVersion: "0.9.0", items: [] }),
    batchRepairAgent: (window as typeof window & { repairHosts: typeof api.batchRepairAgent }).repairHosts,
    batchUninstallAgent: (window as typeof window & { repairHosts: typeof api.batchUninstallAgent }).repairHosts,
  });
}
if (params.has("bands")) {
  const lastRead = new Map<string, number>();
  updateSettings({ alertLoadWindow: "load5", hostResourceAlertBands: {
    [params.has("diskBands") ? "app-main" : "dev-build"]: { warn: 30, danger: 40, diskAvailWarnGb: 10, diskAvailDangerGb: 5 },
  } });
  window.addEventListener("reset-bands", () => updateSettings({ alertLoadWindow: "load1", hostResourceAlertBands: {} }));
  const sample = async (name: string) => ({
    overview: { ...await api.collectOverview(name), cpuPercent: 55, memPercent: 35, load5: 2 },
    disks: [
      { kind: "disk", filesystem: "vda", total: 80 * gb, used: 16 * gb, avail: 64 * gb },
      { kind: "mount", filesystem: "/dev/vda1", mount: "/", total: 20 * gb, used: 10 * gb, avail: 10 * gb },
    ],
  });
  Object.assign(api, {
    listOneGroupOverview: async () => ({
      hosts: await Promise.all(["dev-build", "gateway"].map(async name => ({
        name, ...await sample(name),
      }))),
    }),
    getHostCardSnapshot: async (name: string, isDetails: boolean) => {
      const now = Date.now();
      const previous = lastRead.get(name);
      if (previous && now - previous < 5000) document.documentElement.dataset.earlyRead = name;
      lastRead.set(name, now);
      return {
        connection: "online", sampledAt: now / 1000, agentState: "running", agentVersion: "1.0.0",
        ...await sample(name), detailsIncluded: isDetails,
      };
    },
  });
}
updateSettings({ appearance: params.get("theme") === "dark" ? "dark" : "light", hostHomeRows: [["dev", "apps"]], hostHomeRacks: [{ id: "fixture", name: "", groups: ["dev", "apps"] }] });
if (params.has("webhook")) {
  updateSettings({ notifyEnabled: true, wecomWebhook: "" });
  const { notifyOperation } = window as typeof window & { notifyOperation: (action: string, value: string) => Promise<void> };
  Object.assign(api, {
    previewHostAlertMarkdown: async () => {
      if (params.has("previewError")) throw new Error("模拟格式化失败");
      return "示例告警";
    },
    testWecomWebhook: (webhook: string) => notifyOperation("测试", webhook),
    setNotifySubs: ({ wecomWebhook }: { wecomWebhook: string }) => notifyOperation("保存", wecomWebhook),
  });
}
if (params.has("subscriptions")) {
  const { subscriptionViews, useSubscriptionFocus } = await import("@/react/components/notify/view-state");
  subscriptionViews.appSubs.setState({ groupFilter: "开发环境", scrollTop: 2400, scrollLeft: 32 });
  useSubscriptionFocus.setState({
    app: { host: "demo-host-85", field: "sapi-agent" },
    metric: { host: "demo-host-52", field: "net" },
  });
  updateSettings({ hostAppNotifySubs: { "demo-host-85": [] }, javaSubscriptions: [{
    host: "demo-host-85", key: params.has("javaRemoved") ? "new-orders" : "orders",
    name: params.has("javaCollision") || params.has("javaRemoved") ? "sapi-agent" : "订单", minimum: 1, grace: 15,
    offline: true, shortage: true, recover: true, restart: false, legacy: "std", cutover: 100,
  }] });
}
if (params.has("remoteActions")) {
  const actions = window as typeof window & Pick<typeof api, "listSftp" | "downloadSftpPathsAs" | "uploadPathsAs" | "deleteSftpPaths"
    | "collectDocker" | "dockerAction" | "collectCerts" | "deleteCertificate" | "previewSftpDelete">;
  Object.assign(api, {
    localHomeDir: async () => "/local",
    listLocalDir: async () => [{ name: "upload.txt", path: "/local/upload.txt", size: 100, isDir: false, mode: "-rw-r--r--" }],
    localConflicts: () => CancellablePromise.resolve([]), sftpConflicts: () => CancellablePromise.resolve([]),
    uploadPathsAs: actions.uploadPathsAs,
    sftpHomeDir: async () => "/remote", listSftp: actions.listSftp,
    downloadSftpPathsAs: actions.downloadSftpPathsAs, deleteSftpPaths: actions.deleteSftpPaths,
    previewSftpDelete: (...args: Parameters<typeof api.previewSftpDelete>) => CancellablePromise.resolve(actions.previewSftpDelete(...args)),
    collectProcesses: async () => [], collectDocker: actions.collectDocker, dockerAction: actions.dockerAction,
    collectCerts: actions.collectCerts, deleteCertificate: actions.deleteCertificate,
  });
}
if (params.has("directHome")) {
  const { rememberRemoteDirectory } = await import("@/utils/sftpLocationState");
  rememberRemoteDirectory(hosts[1].connectionId, "/logs/demo");
  api.sftpHomeDir = (window as typeof window & { readSftpHome: typeof api.sftpHomeDir }).readSftpHome;
}
const { writeMainScreen } = await import("@/utils/lastScreen");
localStorage.removeItem("1pannel-react-nav");
const { isPersistTool } = await import("@/utils/workspaceMigrate");
const requestedTool = params.get("readTool");
const readTool = isPersistTool(requestedTool) ? requestedTool : null;
if (readTool) {
  const read = (window as typeof window & { readHostTool: (host: string) => Promise<string> }).readHostTool;
  Object.assign(api, {
    collectHosts: async (host: string) => ({ raw: "127.0.0.1 " + await read(host) }),
    collectLog: async (host: string) => ({ source: "/var/log/syslog", content: "INFO " + await read(host) }),
    collectAptSources: async (host: string) => ({ files: [{ name: "demo.list", path: "/etc/apt/demo.list", content: "deb https://example.invalid " + await read(host) }] }),
    collectDisks: async (host: string) => [{ kind: "mount", filesystem: await read(host), mount: "/", fsType: "ext4", total: gb, used: gb / 4, avail: gb * 0.75, percent: 25 }],
  });
}
const tool = readTool || (params.has("directHome") ? "sftp" : params.has("apps") ? "apps" : params.has("certs") ? "certs" : "disk");
writeMainScreen({ workspace: "remote", settingsOpen: false, activeHostSessionId: names[1], activeTerminalId: "", desks: [],
  hostSessions: params.has("empty") ? [] : names.slice(0, params.has("single") ? 1 : params.has("all") ? names.length : 6).map((name) => ({ id: name, host: name, role: "host", tool, title: name, titleCustom: false, terminals: [], activeTerminalId: "" })),
});
const { setUpdateState } = await import("@/react/state/app-update");
setUpdateState({ enabled: false, autoCheck: false, status: "idle", latest: "1.0.0" } as never);
const { App } = await import("@/react/App");
const root = createRoot(document.getElementById("app")!);
import.meta.hot?.dispose(() => root.unmount());
root.render(<><App /><TooltipLayer /></>);

// A visible fixture control keeps Ctrl held for inspecting the switcher screenshot.
const hold = document.createElement("button");
hold.textContent = "预览缩略图切换";
hold.style.cssText = "position:fixed;bottom:8px;right:8px;z-index:30;padding:6px;font-size:12px;background:var(--color-surface);color:var(--color-muted)";
hold.onclick = () => window.dispatchEvent(new KeyboardEvent("keydown", { code: "Tab", key: "Tab", ctrlKey: true, bubbles: true, cancelable: true }));
document.body.append(hold);
