import { lazy, Suspense, useState } from "react";
import { createRoot } from "react-dom/client";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CancellablePromise, objectNames, setTransport } from "@wailsio/runtime";
import { api } from "@/api";
import { InteractiveDataTable, type InteractiveSortOrder } from "@/react/components/data-table";
import { useNotificationHistory } from "@/react/lib/use-notification-history";
import { MessagesPage } from "@/react/components/notify/messages-page";
import { GroupSettingsDialog } from "@/react/components/group-settings-dialog";
import { HostContextMenu, type HostContextMenuState } from "@/react/components/host-context-menu";
import { HostSetupDialogHost, openHostSetup } from "@/react/components/host-setup";
import { AppStorePage } from "@/react/pages/host-appstore";
import { AgentCheckDialog } from "@/react/components/agent-check-dialog";
import { AgentFleetCheckDialog } from "@/react/components/agent-fleet-check-dialog";
import { RunLogPage } from "@/react/components/local/run-log-page";
import { OverviewDetails } from "@/react/components/local/overview-details";
import { FlashToaster } from "@/react/components/page";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { AppLogDialog } from "@/react/components/app-log-dialog";
import { HostFilePage } from "@/react/pages/host-files";
import { HostToolPage } from "@/react/pages/host-ops";
import { refreshLocalMetrics, useLocalMetrics } from "@/react/components/local/use-local-metrics";
import { LocalSunburstPage } from "@/react/components/local/sunburst-page";
import { LocalStoragePage } from "@/react/components/local/storage-page";
import { LocalHostsPage } from "@/react/components/local/hosts-page";
import { AptSourcesPage } from "@/react/components/apt-sources-page";
import { LocalNginxPage } from "@/react/components/local/nginx-page";
import { LocalPackagesPage } from "@/react/components/local/packages-page";
import { LocalNetworkPage } from "@/react/components/local/network-page";
import { LocalAppsPage } from "@/react/components/local/apps-page";
import { LocalMonitorPage } from "@/react/components/local/monitor-page";
import { saveSftpLocation } from "@/utils/sftpLocationState";
import { DialogHost, confirmDialog } from "@/react/components/ui/confirm-dialog";
import { JavaList } from "@/react/pages/java-list";
import { SunburstView } from "@/react/components/storage/sunburst-view";
import { AppearancePreviews, ThemePreviews } from "@/react/components/settings-appearance";
import { JavaSubscription } from "@/react/pages/java-subscription";
import { SftpPage } from "@/react/pages/sftp-page";
import { InputNumber } from "@/react/components/ui/input-number";
import { DateRangePicker, type DateRangeValue } from "@/react/components/ui/date-range-picker";
import { TextCopy, TextFileList, TextViewTabs } from "@/react/components/text-reader";
import { TooltipLayer } from "@/react/components/ui/tooltip";
import { Select } from "@/react/components/ui/select";
import { SessionProvider, useSession } from "@/react/state/session";
import { PageRefreshProvider, usePageRefresh } from "@/react/state/page-refresh";
import "@/react/styles/globals.css";

type SftpWrite = (action: string, host: string, paths: string[]) => Promise<void>;

// 每个场景由 Playwright 在打开页面前注入对应接口。
declare const window: Window & {
  writeClipboard: (text: string) => Promise<void>;
  fallbackClipboard: (text: string) => Promise<void>;
  readNginxDefaults: typeof api.localSysNginxLogExportDefaults;
  exportLogs: (...args: string[]) => Promise<string>;
  cancelExport: () => Promise<void>;
  saveBackup: () => Promise<void>;
  deleteBackup: typeof api.deleteApplicationBackup;
  backupFingerprint: typeof api.applicationBackupFingerprint;
  pickBackup: typeof api.pickApplicationBackup;
  saveHostFile: typeof api.pickAndExportBackup;
  openHostFile: () => Promise<string>;
  previewHostFile: typeof api.previewBackup;
  restoreHosts: typeof api.restoreBackup;
  syncSSH: typeof api.resolveConfigDrift;
  readBatchAlerts: typeof api.listAlertHistory;
  markAlerts: (ids: string[]) => Promise<void>;
  deleteMessages: typeof api.deleteAlertHistory;
  previewBackup: typeof api.previewApplicationBackup;
  restoreBackup: (path: string, fingerprint: string) => Promise<void>;
  scanLarge: (host: string, root: string, limit: number) => Promise<unknown>;
  stopLarge: (host: string, root: string) => Promise<void>;
  copySetup: (text: string) => Promise<void>;
  copyPrompt: (text: string) => Promise<void>;
  setupStart: typeof api.startHostSetup;
  setupTask: typeof api.getZshSetup;
  checkSetup: typeof api.inspectZsh;
  setupManual: typeof api.prepareHostSetupCommand;
  fleetCheck: typeof api.checkAgent;
  uninstallTargets: typeof api.batchUninstallAgent;
  listAppSessions: typeof api.listAppSessions;
  clearAppSessions: typeof api.clearAppSessions;
  readMetrics: typeof api.localSysOverview;
  readRange: typeof api.agentRange;
  writeOperation: (...args: unknown[]) => Promise<void>;
  endProcess: typeof api.localAppsKill;
  readLocalApps: typeof api.localAppsScan;
  readProcesses: typeof api.collectProcesses;
  readProcessInfo: typeof api.collectJavaDetail;
  endRemoteProcess: typeof api.killProcess;
  navDisk: (path: string) => void;
  readDiskTree: typeof api.localSysStorageSunburst;
  readService: typeof api.collectServiceDetail;
  readDeps: typeof api.collectPackageDepends;
  saveSubscription: (rules: unknown[]) => Promise<void>;
  readDirectory: typeof api.listSftp;
  readRemoteHome: typeof api.sftpHomeDir;
  checkFileConflicts: (dir: string, paths: string[]) => Promise<{ name: string; revision: string }[]>;
  downloadFiles: typeof api.downloadSftpPathsAs;
  previewLocalList?: typeof api.listLocalDir;
  readPreview: typeof api.readFilePreview;
  normalizePreview: typeof api.normalizeFileToLinux;
  createEntry: SftpWrite;
  sftpWrite: SftpWrite;
};

// 只测前端。禁止从验证页向原生端或真实主机发起操作。
for (const key of Object.keys(api)) Object.assign(api, { [key]: async () => [] });
const noop = () => {};

function Interactions() {
  const [isEditing, setEditing] = useState(false);
  const [menu, setMenu] = useState<HostContextMenuState | null>(null);
  const flash = useFlashMessage();
  return (
    <main className="flex gap-4" style={{ padding: "4rem" }}>
      <button onClick={() => flash.showToast("复制成功")}>复制</button>
      <button onClick={() => flash.showWarn("未完成复制")}>警告</button>
      <button onClick={() => flash.showError("复制失败")}>报错</button>
      <button onClick={() => setEditing(true)}>修改分组</button>
      {isEditing && <GroupSettingsDialog id="dev" name="开发环境" onClose={() => setEditing(false)} onSaved={noop} />}
      <OverviewDetails label="资源详情" trigger="概览"><h2>CPU</h2><button>查看进程</button></OverviewDetails>
      <button onContextMenu={event => {
        event.preventDefault();
        setMenu({ host: "demo", hosts: ["demo"], x: event.clientX, y: event.clientY });
      }}>主机</button>
      <HostContextMenu menu={menu} pinned={[]} onClose={() => setMenu(null)}
        onOpenInTerminal={noop} onTogglePin={noop} onEdit={noop} onDisconnect={noop} />
    </main>
  );
}

const javaInstance = {
  javaKey: "spring:demo", component: "java", name: "demo", pid: 42, start: "77", bootId: "qa", entry: "demo.jar",
  project: "", status: "", startedAt: 0, elapsed: 0, user: "", cpu: 0, rss: 0, ports: [], launch: "", workDir: "", containerId: "", image: "",
};
const params = new URLSearchParams(location.search);
if (params.has("platform")) Object.defineProperty(navigator, "platform", { configurable: true, value: params.get("platform") });
if (params.has("copy") || params.has("setup") || params.has("instances")) {
  const write = params.has("instances") ? window.copyPrompt : params.has("setup") ? window.copySetup : window.writeClipboard;
  setTransport({
    call: async (object, _method, _window, args) => {
      if (object === objectNames.Clipboard) await write(args.text);
    },
  });
  Object.defineProperty(navigator, "clipboard", { value: { writeText: params.has("setup") ? undefined : window.fallbackClipboard } });
  document.execCommand = () => { throw new Error("浏览器禁止复制"); };
}
const NginxLogDownload = lazy(() => import("@/react/components/nginx-log-download").then(m => ({ default: m.NginxLogDownload })));
if (params.has("nginx")) {
  const start = (...args: string[]) => Object.assign(window.exportLogs(...args), { cancel: window.cancelExport });
  Object.assign(api, {
    localSysNginxLogExportDefaults: window.readNginxDefaults,
    localSysExportNginxLogs: start, pickAndDownloadNginxLogs: start,
  });
}
const ConfigDataPage = lazy(() => import("@/react/pages/config-data").then(m => ({ default: m.ConfigDataPage })));
const SettingsPage = lazy(() => import("@/react/pages/settings-page").then(m => ({ default: m.SettingsPage })));
if (params.has("migration")) {
  localStorage.setItem("1pannel-react-nav", JSON.stringify({ settingsOpen: true, settingsSection: "app" }));
  setTransport({ call: async object => object === objectNames.Dialog ? window.openHostFile() : undefined });
  Object.assign(api, {
    pickAndExportBackup: window.saveHostFile,
    previewBackup: window.previewHostFile,
    restoreBackup: window.restoreHosts,
  });
}
if (params.has("sshSync")) {
  localStorage.setItem("1pannel-react-nav", JSON.stringify({ workspace: "config", configSection: "ssh" }));
  let revision = 6;
  const lines = Array.from({ length: 1200 }, (_, i) => `Host server-${i}${i === 500 ? "-long".repeat(90) : ""}`);
  const changedFiles = params.has("large") ? [
    { path: "config", kind: "modified", panelContent: lines.join("\n"), externalContent: lines.map(line => line.replace("server-", "new-")).join("\n") },
    { path: "other", kind: "modified", panelContent: lines.join("\n"), externalContent: ["# start", ...lines.slice(1, -1), "# end"].join("\n") },
  ] : [];
  Object.assign(api, {
    getPanelConfigOverview: async () => ({
      configHash: "mock", canUseLocal: true, configStale: true, revision: ++revision, diff: { changedFiles }, panelPath: "/demo/panel.json",
    }),
    resolveConfigDrift: window.syncSSH,
  });
}
if (params.has("backups")) {
  localStorage.setItem("1pannel-react-nav", JSON.stringify({ workspace: "config", configSection: "backups" }));
  let isDeleted = false;
  Object.assign(api, {
    getPanelConfigOverview: async () => ({ panelPath: "/demo/panel.json" }),
    listApplicationBackups: async () => isDeleted ? [] : Array.from({ length: params.has("many") ? 500 : 1 }, (_, i) => ({
      path: i ? `/demo/${i}.zip` : "/demo/a.zip", name: i ? `${i}.zip` : "a.zip",
      hosts: 3 + i, groups: 1, dataFiles: 4, sshFiles: 1,
      createdAt: 1800000000000 - i * 86400000, sourceOS: "darwin", size: 4096,
    })),
    applicationRestoreError: async () => "",
    pickAndBackupApplicationData: () => window.saveBackup(),
    applicationBackupFingerprint: window.backupFingerprint,
    deleteApplicationBackup: async (path: string, fingerprint: string) => {
      await window.deleteBackup(path, fingerprint);
      isDeleted = true;
    },
    pickApplicationBackup: window.pickBackup,
    previewApplicationBackup: window.previewBackup,
    restoreApplicationData: (path: string, fingerprint: string) => window.restoreBackup(path, fingerprint),
  });
}
if (params.has("localTree") || params.has("storage")) {
  const status = {
    state: "done", startedAt: 1700000000, finishedAt: 1700000010,
    scannedFiles: 101, scannedDirs: 6, scannedBytes: 7000, containerTotal: 10000, containerUsed: 7000, containerAvail: 3000,
    roots: ["/"], accessLevel: "ready", fullDiskAccessSupported: true,
  };
  let result = status;
  Object.assign(api, {
    localSysStorageStatus: async () => result,
    localSysStorageAccess: async () => ({ accessLevel: "ready", fullDiskAccessSupported: true }),
    localSysStorageScanStart: async () => result = params.has("stop")
      ? { ...status, state: "running", startedAt: status.finishedAt + 1, finishedAt: 0 } : status,
    localSysStorageScanStop: async () => result = status,
    localSysStorageSunburst: window.readDiskTree,
  });
}
if (params.has("diskAccess")) {
  const data = document.documentElement.dataset;
  const access = () => ({
    fullDiskAccessSupported: true, accessLevel: data.granted === "true" ? "ready" : "partial",
  });
  const status = api.localSysStorageStatus;
  Object.assign(api, {
    localSysStorageStatus: async () => ({ ...await status(), ...access() }),
    localSysStorageAccess: async () => access(),
    localSysStorageOpenPrivacy: async () => { data.opened = String(Number(data.opened || 0) + 1); },
    localSysStorageScanStart: async (isLimited: boolean) => {
      data.scope = isLimited ? "limited" : "regular";
      data.starts = String(Number(data.starts || 0) + 1);
      return { ...await status(), ...access(), limitedScan: isLimited };
    },
  });
}
if (params.has("storage")) {
  const counts = document.documentElement.dataset;
  const isLarge = params.has("many");
  const isFailing = params.has("fail");
  Object.assign(api, {
    localSysOverview: async () => ({ disks: [] }),
    localSysStorageApps: async () => {
      if (isFailing) throw new Error("应用占用读取失败");
      return Array.from({ length: isLarge ? 600 : 2 }, (_, i) => ({
        path: `/Applications/App${i}.app`, name: "App" + i, bundleId: "example." + i, total: 500 + i,
        parts: Array.from({ length: 4 }, (_, n) => ({
          label: "数据 " + n, path: `/data/${i}/${n}`, size: 100,
        })),
      }));
    },
    localSysStorageLargeFiles: async () => {
      if (isFailing) throw new Error("大文件读取失败");
      return Array.from({ length: isLarge ? 300 : 2 }, (_, i) => ({
        path: "/home/Demo" + i, size: 1234000 + i, modTime: 1700000000,
      }));
    },
    localSysPackageIcon: async () => {
      counts.iconCalls = String(Number(counts.iconCalls ?? 0) + 1);
      return "";
    },
    localSysStorageTree: async (path: string) => {
      if (isFailing) throw new Error("目录读取失败");
      counts.treePath = path;
      const example = params.has("win") ? "C:\\Program Files\\Example" : "/Applications/Example";
      return { path, size: 1000, children: path ? [] : Array.from({ length: isLarge ? 200 : 1 }, (_, i) => ({
        name: i ? "Folder" + i : "Example", path: i ? "/Folder" + i : example, isDir: true, size: 5,
      })) };
    },
    localSysStorageReveal: async () => { throw new Error("打开文件位置失败"); },
  });
}
if (params.has("largest")) {
  Object.assign(api, {
    collectDisks: async () => ["/", "/srv"].map(mount => ({
      mount, kind: "mount", filesystem: "disk-" + mount, fsType: "ext4", total: 1024, used: 100, percent: 10,
    })),
    collectLargestFiles: (host: string, mount: string, limit: number) => new CancellablePromise(
      resolve => resolve(window.scanLarge(host, mount, limit)), () => window.stopLarge(host, mount),
    ),
  });
}
if (params.has("setup")) {
  if (params.has("paused")) onlineManager.setOnline(false);
  Object.assign(api, {
    listHosts: async () => [{ name: "demo.invalid", connectionId: "qa-setup" }],
    inspectZsh: params.has("restore") ? window.checkSetup : async () => ({ supported: true, privileged: !params.has("manual"), user: "demo", manager: "apt-get" }),
    startHostSetup: window.setupStart, getZshSetup: window.setupTask,
    prepareHostSetupCommand: window.setupManual,
  });
}
if (params.has("instances")) {
  const isJava = params.has("java");
  const item = isJava ? { id: "java", name: "Java", category: "runtime" } : { id: "nginx", name: "Nginx", category: "server" };
  Object.assign(api, {
    listAppStoreItems: async () => ({
      supported: true, os: "Linux", arch: "amd64",
      categories: [{ id: "server", label: "服务端" }, { id: "runtime", label: "运行时" }],
      items: [{ ...item, summary: "HTTP", installed: "installed", installedMethods: ["apt"] }],
    }),
    componentSnapshot: async () => ({
      instances: Array.from({ length: 100 }, (_, index) => ({
        ...(isJava ? { ...javaInstance, javaKey: "spring:service-" + index } : {}),
        component: item.id, project: item.id, name: "service-" + index, pid: index + 1, start: "77", status: "running",
        cpu: 1, rss: 50000, entry: "/apps/demo-" + index, workDir: "/apps", ports: ["8080"], watchService: "demo-web",
      })),
    }),
    componentDetail: async () => ({}),
    componentLog: async () => ({ content: "demo" }),
  });
}
if (params.has("fleetCheck")) {
  Object.assign(api, {
    listHosts: async () => params.has("singleAgent")
      ? [{ name: "qa-host", hostName: document.documentElement.dataset.target ?? "first.invalid", connectionId: document.documentElement.dataset.target ? "next" : "first" }]
      : Array.from({ length: 500 }, (_, i) => ({ name: "qa-" + i, connectionId: "id-" + i })),
    agentLatestVersion: async () => "1.0",
    batchUninstallAgent: window.uninstallTargets,
    checkAgent: params.has("slow") ? window.fleetCheck : async (host: string) => {
      if (host === "qa-7") throw new Error("检查失败");
      const isOld = host === "qa-2";
      return { ok: !isOld, binaryState: host === "qa-4" ? "missing" : "installed",
        agentVersion: isOld ? "0.9" : "1.0", items: [] };
    },
  });
}
if (params.has("runLog")) {
  Object.assign(api, { listAppSessions: window.listAppSessions, clearAppSessions: window.clearAppSessions });
}
if (params.has("metrics")) {
  api.localSysOverview = window.readMetrics;
}
if (params.has("history")) {
  Object.assign(api, {
    agentRange: window.readRange,
    collectOverview: async () => ({
      cpuPercent: 12, cpuCount: 4, memPercent: 25, memTotal: 4096, memUsed: 1024,
      load1: 0.1, load5: 0.2, load15: 0.3, netRxBytes: 0, netTxBytes: 0, diskReadBytes: 0, diskWriteBytes: 0,
    }),
  });
}
if (params.has("ops")) {
  const { writeOperation } = window;
  const detailSize = Number(params.get("largeDetail"));
  Object.assign(api, {
    listHosts: async () => [{ name: "demo.invalid", connectionId: "qa-ops" }],
    collectCerts: async () => ({ certs: [{ name: "site.crt", hasKey: true, keyName: "site.key", revision: "c1", keyRevision: "k1", daysLeft: 300 }] }),
    collectProcesses: async () => [{ pid: 42, identity: "boot:42:1", user: "demo", cpu: 1, mem: 1, rss: 200, cmd: "demo-worker" }],
    deleteCertificate: writeOperation, killProcess: writeOperation,
    ...(params.has("timeout") && { collectProcesses: window.readProcesses, collectJavaDetail: window.readProcessInfo, killProcess: window.endRemoteProcess }),
    collectCrons: async () => [{ source: "user", user: "demo", line: "0 * * * * demo-job" }],
    collectServices: async () => [{ name: "alpha.service", active: "failed" }, { name: "beta.service", active: "active" }],
    collectServiceDetail: window.readService,
    collectPackages: async () => [
      { name: "alpha", version: "2.1", depends: 1 }, { name: "beta", version: "1.3", depends: 1 },
      { name: "cached", version: "3", depends: 1, depList: ["alpha"] },
    ],
    collectPackageDepends: window.readDeps,
    localAppsKill: window.endProcess,
    localAppsScan: params.has("verify") ? window.readLocalApps : async () => ({ apps: [{ key: "demo", name: "demo app", kind: "app", runtime: "go", procs: [
      { pid: 42, identity: "42:101", exe: "/bin/demo-worker", cmd: "demo-worker", ports: [1234], evidence: ["sample"],
        threads: params.has("largeDetail") ? Array.from({ length: detailSize || 100 }, (_, i) => ({ tid: i + 1, name: "thread-" + i })) : [] },
      { pid: 43, identity: "43:201", exe: "/bin/demo-helper", cmd: "demo-helper", ports: [], evidence: ["sample"] },
    ] }] }),
    localAppsResources: async () => ({
      resources: params.has("largeDetail") ? Array.from({ length: detailSize || 500 }, (_, i) => ({
        fd: i + 1, type: "file", name: "file-" + i, localAddress: i % 8 === 1 ? "/long".repeat(60) : "",
      })) : [],
    }),
  });
  if (params.has("many")) Object.assign(api, {
    localAppsScan: async () => ({ apps: Array.from({ length: 115 }, (_, i) => ({
      key: "app" + i, name: "app" + String(i).padStart(3, "0"), kind: "app", runtime: "go",
      procs: [{ pid: i + 101, identity: "id" + i, exe: "/bin/worker-" + i, cmd: "worker-" + i, ports: [] }],
    })) }),
    collectServices: async () => Array.from({ length: 100 }, (_, i) => ({
      name: "demo" + String(i).padStart(3, "0") + ".service", active: "active",
    })),
  });
}
if (params.has("java")) {
  const { saveSubscription } = window;
  Object.assign(api, {
    javaFrames: async () => [{ bootId: "qa", ts: 123, processes: [{ key: "spring:demo", pid: 42, start: "77" }] }],
    setNotifySubs: async (data: { javaSubscriptions: unknown[] }) => saveSubscription(data.javaSubscriptions),
  });
}
if (params.get("reader")) {
  const content = Array.from({ length: 320 }, (_, i) => `deb https://fixture.invalid/repo/ stable main # line ${i}`).join("\n");
  const files = [{ path: "/etc/apt/sources.list", name: "sources.list", size: content.length, content }];
  let reads = 0;
  const sources = async () => {
    const both = files.concat({ path: "/etc/apt/second", name: "second", content: "second-body", size: 11 });
    const choices = [both, files, both, [{ ...files[0], content: "", size: 0 }], []];
    return { distro: { name: "Demo", apt: true }, files: params.has("changes") ? choices[reads++] : files };
  };
  Object.assign(api, {
    localSysAptSources: sources,
    collectAptSources: sources,
    componentLog: async () => ({ content: "ERROR failure\n  at stack-line\nINFO running\n" + content, source: "qa-logs" }),
    localSysHosts: async () => ({ raw: content, path: "/home/demo/" + "source-directory/".repeat(15) + "hosts" }),
  });
}
if (params.has("files")) {
  const sftpWrite = params.has("folders") ? window.createEntry : window.sftpWrite;
  let homeReads = 0;
  Object.assign(api, {
    listHosts: async () => [{ name: "demo.invalid", connectionId: "qa-files" }],
    localHomeDir: async () => "/local",
    listLocalDir: window.previewLocalList ?? api.listLocalDir,
    readLocalFileImage: async () => ({
      name: "local.png", mime: "image/svg+xml", size: 10,
      dataUrl: "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="2" height="3"/>'),
    }),
    readFilePreview: window.readPreview,
    normalizeFileToLinux: window.normalizePreview,
    sftpHomeDir: async () => params.has("folders") && ++homeReads > 1 ? "/other-home" : "/demo",
    listSftp: params.has("folders") ? window.readDirectory : async () => ["demo.txt", "one.csv"].map(name => ({
      path: "/demo/" + name, name, revision: "123:1", size: 123, mode: "-rw-r--r--", isDir: false,
    })),
    deleteSftpPaths: (host: string, entries: { path: string }[]) => sftpWrite("删除", host, entries.map(entry => entry.path)),
    localConflicts: params.has("conflicts")
      ? (dir: string, paths: string[]) => CancellablePromise.resolve(window.checkFileConflicts(dir, paths))
      : () => CancellablePromise.resolve([]),
    sftpConflicts: () => CancellablePromise.resolve([]),
    downloadSftpPathsAs: params.has("conflicts") ? window.downloadFiles : (host: string, paths: string[]) => sftpWrite("下载", host, paths),
    sftpCreateFile: (host: string, path: string) => sftpWrite("文件", host, [path]),
    sftpMkdir: (host: string, path: string) => sftpWrite("目录", host, [path]),
  });
}
if (params.has("windowsPaths")) {
  if (params.has("jump")) saveSftpLocation("qa-files", { remoteCwd: "/logs/demo", remoteBack: ["/logs"] });
  Object.assign(api, {
    localHomeDir: async () => "C:\\Users\\Tester",
    listLocalDir: async (cwd: string) => {
      document.documentElement.dataset.localPath = cwd;
      return [{ name: "MyDocuments", path: cwd + "\\MyDocuments", isDir: true, size: 0, mode: "dir" }];
    },
    sftpHomeDir: params.has("jump") ? window.readRemoteHome : async () => "/remote/demo\\literal/sub",
    listSftp: async (_host: string, cwd: string) => {
      document.documentElement.dataset.remotePath = cwd;
      return [{ path: cwd + "/demo.csv", name: "demo.csv", revision: "1:2", size: 1, isDir: false, mode: "-rw-r--r--" }];
    },
  });
}
document.documentElement.classList.toggle("dark", matchMedia("(prefers-color-scheme: dark)").matches);
// 第一天固定六条，日期交界在首屏内，不随运行时间变化。
const now = new Date().setHours(0, 10, 0, 0);
api.listAlertHistory = async () => Array.from({ length: 2000 }, (_, i) => ({
  id: String(i), incidentId: String(i), host: `host-${i}`, kind: "cpu", state: "down",
  title: "测试告警", detail: "", level: "warn", stage: "fire", channels: ["inApp"],
  metric: "", value: "", threshold: "", peak: "", service: "", read: true, at: now - i * 120000,
}));

if (params.has("batch")) {
  Object.assign(api, {
    listAlertHistory: window.readBatchAlerts,
    markAlertsRead: window.markAlerts,
    deleteAlertHistory: window.deleteMessages,
  });
}

function AlertObserver() {
  useNotificationHistory(true);
  return null;
}

const hosts = Array.from({ length: 1000 }, (_, i) => ({ name: `host-${i}`, count: i }));

function GroupTable() {
  const [order, setOrder] = useState(["name", "count"]);
  const [sort, setSort] = useState<[string | null, InteractiveSortOrder]>([null, null]);
  return <InteractiveDataTable
    data={hosts} getRowId={row => row.name}
    columns={[
      { key: "name", label: "主机", width: 200, render: row => row.name, sortValue: row => row.name },
      { key: "count", label: "进程", width: 160, render: row => row.count, sortValue: row => row.count },
    ]}
    columnOrder={order} onColumnOrderChange={setOrder}
    sortKey={sort[0]} sortOrder={sort[1]} onSortChange={(key, direction) => setSort([key, direction])}
  />;
}

function FieldTest() {
  const [commits, setCommits] = useState<number[]>([]);
  return <>
    <InputNumber min={1} max={99} value={commits[commits.length - 1] ?? 85} onCommit={value => setCommits(list => [...list, value])} />
    <output>{commits.join(",")}</output>
  </>;
}

function SelectTest() {
  const [value, setValue] = useState("b");
  const [count, setCount] = useState(0);
  return <main className="flex items-center gap-4" style={{ padding: "4rem" }}>
    <button>上一个</button>
    <Select className="w-40" aria-label="分组" value={value} onChange={setValue} options={[
      { label: "未分组", value: "" }, { label: "开发", value: "b" },
      { label: "不可用", value: "c", disabled: true }, { label: "测试", value: "d" },
    ]} />
    <button onClick={() => setCount(count + 1)}>下一个 {count}</button>
  </main>;
}

function Readings() {
  const { overview, error, cpuSeries, loadSeries, memSeries, ioSeries, netSeries } = useLocalMetrics();
  const counts = [cpuSeries, loadSeries, memSeries, ioSeries, netSeries].map(series => series.length);
  return <output aria-label="本机读数">{error ?? overview?.cpuPercent ?? "-"} / {counts.join(",")}</output>;
}

function Metrics() {
  const [isVisible, setVisible] = useState(false);
  const [result, setResult] = useState("");
  return <>
    <button onClick={() => setVisible(!isVisible)}>切换本机页</button>
    <button onClick={() => refreshLocalMetrics().then(() => setResult("已刷新"), e => setResult(String(e)))}>刷新本机</button>
    <span>{result}</span>
    {isVisible && <><Readings /><Readings /></>}
  </>;
}

function History() {
  const [host, setHost] = useState("demo.invalid");
  const [result, setResult] = useState("");
  const { run } = usePageRefresh();
  return <>
    <div>
      <button onClick={() => setHost("other.invalid")}>切换主机</button>
      <button onClick={() => run().then(setResult, error => setResult(String(error)))}>刷新监控</button>
      <output>{result}</output>
    </div>
    <HostToolPage host={host} tool="monitor" />
  </>;
}

function Choices() {
  const [appearance, setAppearance] = useState<"dark" | "light" | "system">("system");
  const [theme, setTheme] = useState<"classic" | "malt">("classic");
  const [view, setView] = useState("current");
  return <main className="flex min-h-0 flex-col gap-4 p-6">
    <AppearancePreviews os="mac" value={appearance} onChange={setAppearance} colorTheme={theme} />
    <ThemePreviews value={theme} onChange={setTheme} />
    <TextViewTabs label="配置视图" items={[{ key: "current", label: "当前" }, { key: "backup", label: "备份" }]} value={view} onChange={setView} />
    <JavaList host="demo.invalid" rows={[javaInstance]} history={new Map()} isUnknown={false} filter="" onInspect={() => {}} onLogs={() => {}} />
  </main>;
}

const offlinePages = {
  localSysOverview: LocalMonitorPage,
  localSysHosts: LocalHostsPage, localSysAptSources: AptSourcesPage, localSysNginx: LocalNginxPage,
  localSysPackages: LocalPackagesPage, localSysNetwork: LocalNetworkPage,
};
const localRead = params.get("offline") as keyof typeof offlinePages | null;
if (localRead) {
  onlineManager.setOnline(false);
  Object.assign(api, { [localRead]: async () => {
    document.documentElement.dataset.localRead = localRead;
    if (localRead === "localSysOverview") return { cpuPercent: 11, cpuCount: 4, memPercent: 33, memTotal: 1000, memUsed: 330, load1: 0.5, load5: 0.7, load15: 0.8, swapUsed: 0 };
    return localRead === "localSysPackages" ? [] : {};
  } });
}

function SingleAgent() {
  const session = useSession();
  const [isOpen, setIsOpen] = useState(true);
  if (!session.hosts.length) return null;
  return <>
    <button onClick={() => setIsOpen(true)}>再次检查</button>
    <button id="replace-host" onClick={() => {
      document.documentElement.dataset.target = "second.invalid";
      void session.refresh();
    }}>更换连接</button>
    <DialogHost />
    {params.has("fleetMode") ? isOpen && <AgentFleetCheckDialog hosts={["qa-host"]} latestVersion="1.0" onClose={() => setIsOpen(false)} />
      : <AgentCheckDialog host={isOpen ? "qa-host" : ""} onClose={() => setIsOpen(false)} />}
  </>;
}

function Fixture() {
  const session = useSession();
  const { run } = usePageRefresh();
  const [focus, setFocus] = useState(params.get("focus") ?? "");
  const [range, setRange] = useState<DateRangeValue>(["2026-12-10T11:13", "2026-12-20T22:18"]);
  const [isSubscribed, setSubscribed] = useState(false);
  if (localRead) {
    const LocalPage = offlinePages[localRead];
    return <LocalPage />;
  }
  if (params.has("nginx")) return <main className="p-4">
    <Suspense>{params.get("nginx") === "remote" ? <NginxLogDownload host="demo.invalid" connectionId="nginx-connection" />
      : <NginxLogDownload isLocal logPath="/demo/log/access.log" />}</Suspense>
  </main>;
  if (params.has("migration")) return <>
    <button onClick={() => setFocus(focus ? "" : "again")}>重新进入设置</button>
    <Suspense><SettingsPage key={focus} /></Suspense>
  </>;
  if (params.has("backups") || params.has("sshSync")) return <>
    <button onClick={() => setFocus(focus ? "" : "again")}>重新进入备份页</button>
    <Suspense><ConfigDataPage key={focus} /></Suspense>
    <DialogHost />
  </>;
  if (params.has("largest")) return <>
    <button onClick={() => setFocus(focus ? "" : "second")}>切换主机</button>
    <HostToolPage host={focus || "first"} tool="disk" />
  </>;
  if (params.has("setup")) return <>
    <button onClick={() => openHostSetup("demo.invalid")}>打开初始化</button>
    <HostSetupDialogHost />
  </>;
  if (params.has("instances")) return <AppStorePage host="demo.invalid" />;
  if (params.has("singleAgent")) return <SingleAgent />;
  if (params.has("fleetCheck")) return focus || !session.hosts.length ? null : <AgentFleetCheckDialog
    latestVersion="1.0" hosts={Array.from({ length: 500 }, (_, i) => "qa-" + i)} onClose={() => setFocus("closed")} />;
  if (params.has("runLog")) return <>
    <button onClick={() => setFocus(focus ? "" : "again")}>重新进入运行日志</button>
    <RunLogPage key={focus} />
    <DialogHost />
  </>;
  if (params.has("metrics")) return <Metrics />;
  if (params.has("history")) return <History />;
  const ops = params.get("ops");
  if (ops === "local") return <LocalAppsPage />;
  if (ops === "certs" || ops === "processes" || ops === "services" || ops === "packages" || ops === "cron") return <HostToolPage host="demo.invalid" tool={ops} />;
  if (ops === "queue") return <>
    <button onClick={async () => {
      const results = await Promise.all(["第一个", "第二个"].map(title => confirmDialog({ title })));
      setFocus(results.join(","));
    }}>连续确认</button>
    <p>{focus}</p>
    <DialogHost />
  </>;
  if (params.has("choices")) return <Choices />;
  if (params.has("storage")) return <LocalStoragePage />;
  if (params.has("localTree")) return <LocalSunburstPage />;
  if (params.has("mounts")) return <SunburstView host="demo.invalid" path={focus || "/etc"} onNavigate={params.has("copy") ? setFocus : window.navDisk}
    mounts={[{ mount: "/", total: 10000, used: 7000, avail: 3000 }, { mount: "/srv", total: 10000, used: 1000, avail: 9000 }]}
    volume={{ mount: "/", total: 10000, used: 7000, avail: 3000 }} scanID="demo"
    live={{ name: "/", path: "/", size: 7000, isDir: true, children: [
      { name: "etc", path: "/etc", size: 5000, isDir: true, children: [{ name: "test", path: "/etc/test", size: 5000, isDir: true }] },
    ] }} />;
  if (params.has("scan")) return <SunburstView host="demo.invalid" path="/" onNavigate={() => {}}
    volume={{ mount: "/", total: 10000, used: 7000, avail: 3000 }} started={Date.now()} scanID="demo"
    live={{ name: "/", path: "/", size: 7000, isDir: true, children: [
      { name: "etc", path: "/etc", size: 5000, isDir: true }, { name: "tmp", path: "/tmp", size: 1900, isDir: true },
      ...Array.from({ length: 20 }, (_, i) => ({ name: "f" + i, path: "/f" + i, size: 5, isDir: false })),
    ] }} />;
  if (params.has("java")) return isSubscribed ? <p>已订阅</p> : <JavaSubscription host="demo.invalid"
    group={{ id: "demo", key: "spring:demo", name: "demo", rows: [javaInstance] }}
    onClose={() => setSubscribed(true)} />;
  if (params.has("copy")) return <main className="p-4">
    <TextCopy text={focus || "alpha"} label="复制内容" variant={params.has("code") ? "code" : "inline"} />
    <button onClick={() => setFocus("beta")}>切换内容</button>
  </main>;
  if (params.get("reader") === "local" || params.get("reader") === "remote") return <>
    {params.has("changes") && <button onClick={() => void run()}>刷新软件源</button>}
    {params.get("reader") === "local" ? <AptSourcesPage /> : <HostFilePage host="demo.invalid" tool="apt" />}
  </>;
  if (params.get("reader") === "logs") return <AppLogDialog host="demo.invalid" row={javaInstance} onClose={noop} />;
  if (params.get("reader") === "hosts") return <LocalHostsPage />;
  if (params.has("reader")) return <main className="p-4" style={{ width: "15rem" }}>
    <TextFileList location="/etc" path="" onSelect={() => {}} files={[
      { name: "a.txt", path: "/etc/a.txt" },
      { name: "production-access-20261201-backup.log", path: "/etc/production-access-20261201-backup.log" },
    ]} />
  </main>;
  if (params.has("fields")) return <FieldTest />;
  if (params.has("calendar")) return <main style={{ padding: "4rem" }}><DateRangePicker value={range} onChange={setRange} /></main>;
  if (params.has("select")) return <SelectTest />;
  if (params.has("messages"))
    return <>
      {params.has("batch") && <><AlertObserver /><DialogHost /></>}
      <MessagesPage kind="metricMessages" focusAlertId={focus} onFocusConsumed={() => setFocus("")} />
    </>;
  if (params.has("table")) return <GroupTable />;
  if (params.has("files")) return <SftpPage host="demo.invalid" />;
  return <Interactions />;
}

createRoot(document.getElementById("app")!).render(
  <QueryClientProvider client={new QueryClient()}>
    <SessionProvider>
      <PageRefreshProvider>
        <div className="flex flex-col" style={{ height: "100vh" }}><Fixture /></div>
        <FlashToaster />
        <TooltipLayer />
      </PageRefreshProvider>
    </SessionProvider>
  </QueryClientProvider>,
);
