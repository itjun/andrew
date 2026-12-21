/**
 * Wails v3 绑定封装
 * 所有后端调用统一走 wails3 generate bindings 生成的强类型绑定（frontend/bindings/）
 */
import * as Hosts from "../../bindings/andrew/internal/app/hosts";
import * as Groups from "../../bindings/andrew/internal/app/groups";
import * as Overview from "../../bindings/andrew/internal/app/overview";
import * as Monitor from "../../bindings/andrew/internal/app/monitor";
import * as Agent from "../../bindings/andrew/internal/app/agent";
import * as Files from "../../bindings/andrew/internal/app/files";
import * as Certs from "../../bindings/andrew/internal/app/certs";
import * as Icons from "../../bindings/andrew/internal/app/icons";
import * as System from "../../bindings/andrew/internal/app/system";
import * as Backup from "../../bindings/andrew/internal/app/backup";
import * as AlertHistory from "../../bindings/andrew/internal/app/alerthistory";
import * as NotifySubs from "../../bindings/andrew/internal/app/notifysubs";
import * as CertNotify from "../../bindings/andrew/internal/app/certnotify";
import * as LocalApps from "../../bindings/andrew/internal/app/localapps";
import * as LocalSys from "../../bindings/andrew/internal/app/localsys";
import * as PanelConfig from "../../bindings/andrew/internal/app/panelconfig";
import * as SpeedTest from "../../bindings/andrew/internal/app/speedtest";
import * as AppUpdate from "../../bindings/andrew/internal/app/appupdate";
import * as AppSession from "../../bindings/andrew/internal/app/appsession";
import * as AppStore from "../../bindings/andrew/internal/app/appstore";

// 模型类型命名空间（与 v2 的 @wailsjs/go/models 对应）
export * as monitor from "../../bindings/andrew/internal/monitor/models";
export * as aptsource from "../../bindings/andrew/internal/aptsource/models";
export * as agentcli from "../../bindings/andrew/internal/agentcli/models";
export * as agentapi from "../../bindings/andrew/internal/agentapi/models";
export * as agentinstall from "../../bindings/andrew/internal/agentinstall/models";
export * as sshconfig from "../../bindings/andrew/internal/sshconfig/models";
export * as groups from "../../bindings/andrew/internal/groups/models";
export * as filetext from "../../bindings/andrew/internal/filetext/models";
export * as alerthistory from "../../bindings/andrew/internal/alerthistory/models";
export * as appsession from "../../bindings/andrew/internal/appsession/models";
export * as notifysubs from "../../bindings/andrew/internal/notifysubs/models";
export * as certnotify from "../../bindings/andrew/internal/certnotify/models";
export * as localapps from "../../bindings/andrew/internal/localapps/models";
export * as localsys from "../../bindings/andrew/internal/localsys/models";
export * as panelstore from "../../bindings/andrew/internal/panelstore/models";
export * as sysfonts from "../../bindings/andrew/internal/sysfonts/models";
// 保留 main 类型别名供现有前端使用；模型实际来自 Go 的 internal/app 包。
export * as main from "../../bindings/andrew/internal/app/models";
export * as speedtest from "../../bindings/andrew/internal/speedtest/models";

import type { CancellablePromise } from "@wailsio/runtime";
import type * as agentcli from "../../bindings/andrew/internal/agentcli/models";
import type * as agentinstall from "../../bindings/andrew/internal/agentinstall/models";
import type * as aptsource from "../../bindings/andrew/internal/aptsource/models";
import type * as alerthistory from "../../bindings/andrew/internal/alerthistory/models";
import type * as appsession from "../../bindings/andrew/internal/appsession/models";
import type * as notifysubs from "../../bindings/andrew/internal/notifysubs/models";
import type * as certnotify from "../../bindings/andrew/internal/certnotify/models";
import type * as filetext from "../../bindings/andrew/internal/filetext/models";
import type * as groups from "../../bindings/andrew/internal/groups/models";
import type * as localapps from "../../bindings/andrew/internal/localapps/models";
import type * as localsys from "../../bindings/andrew/internal/localsys/models";
import type * as main from "../../bindings/andrew/internal/app/models";
import type * as monitor from "../../bindings/andrew/internal/monitor/models";
import type * as sshconfig from "../../bindings/andrew/internal/sshconfig/models";
import type * as panelstore from "../../bindings/andrew/internal/panelstore/models";
import type * as sysfonts from "../../bindings/andrew/internal/sysfonts/models";
import type * as speedtest from "../../bindings/andrew/internal/speedtest/models";
import { noteBackendCall } from "@/utils/uxPerf";

// 保留原有类型导出名，视图层零改动
export type HostIcon = main.HostIcon;
export type RuntimeCounts = monitor.RuntimeCounts;
export type LocalTextCheck = main.LocalTextCheck;
export type CertInfo = monitor.CertInfo;
export type CertListResult = monitor.CertListResult;
export type CertPairCheck = main.CertPairCheck;

/** v3 调用可能以 null 解析（如后端返回零值时），统一兜底 */
async function arr<T>(p: CancellablePromise<T[] | null>): Promise<T[]> {
  return (await p) ?? [];
}
async function str(p: CancellablePromise<string | null>): Promise<string> {
  return (await p) ?? "";
}
async function must<T>(p: CancellablePromise<T | null>): Promise<T> {
  const r = await p;
  if (r === null || r === undefined) throw new Error("后端返回空值");
  return r;
}

const apiImpl = {
  listHosts: () => arr(Hosts.ListHosts()),
  listHostsAll: () => arr(Hosts.ListHostsAll()),
  addHost: (input: main.AddHostInput): Promise<string> =>
    str(Hosts.AddHost(input)),
  testConnection: (input: main.AddHostInput): Promise<string> =>
    str(Hosts.TestConnection(input)),
  renameHost: async (oldName: string, newName: string): Promise<void> => {
    await Hosts.RenameHost(oldName, newName);
  },
  updateHost: (input: main.UpdateHostInput): Promise<string> =>
    str(Hosts.UpdateHost(input)),
  deleteHost: async (name: string): Promise<void> => {
    await Hosts.DeleteHost(name);
  },
  setHostNote: async (name: string, note: string): Promise<void> => {
    await Hosts.SetHostNote(name, note);
  },
  getHostPassword: (name: string): Promise<string> =>
    str(Hosts.GetHostPassword(name)),
  formatHostInfo: (name: string): Promise<string> =>
    str(Hosts.FormatHostInfo(name)),

  // ============ Panel JSON / OpenSSH 单向同步 ============
  getPanelState: (): Promise<panelstore.State> =>
    must(PanelConfig.GetPanelState()),
  getPanelConfigOverview: (): Promise<main.PanelConfigOverview> =>
    must(PanelConfig.GetOverview()),
  resolveConfigDrift: async (revision: number, configHash: string, source: "local" | "app"): Promise<void> => {
    await PanelConfig.ResolveConfigDrift(revision, configHash, source);
  },
  getPanelConfigTree: (): Promise<main.PanelConfigFile[]> =>
    arr(PanelConfig.GetConfigTree()),
  getEditablePanelState: (): Promise<main.PanelStateDraft> =>
    must(PanelConfig.GetEditablePanelState()),
  getPanelConfigStatus: () => must(PanelConfig.GetStatus()),
  savePanelState: async (state: panelstore.State): Promise<void> => {
    await PanelConfig.SaveState(state);
  },

  listGroups: () => arr(Groups.ListGroups()),
  upsertGroup: async (g: groups.Group): Promise<void> => {
    await Groups.UpsertGroup(g);
  },
  renameGroup: (id: string, newName: string): Promise<string> =>
    str(Groups.RenameGroup(id, newName)),
  setBoardTitle: async (id: string, title: string): Promise<void> => {
    await Groups.SetBoardTitle(id, title);
  },
  moveGroup: async (id: string, parentID: string): Promise<void> => {
    await Groups.MoveGroup(id, parentID);
  },
  reorderGroups: async (parentID: string, orderedIDs: string[]): Promise<void> => {
    await Groups.ReorderGroups(parentID, orderedIDs);
  },
  reorderGroupHosts: async (groupID: string, orderedNames: string[]): Promise<void> => {
    await Groups.ReorderHosts(groupID, orderedNames);
  },
  previewDeleteGroup: (id: string) =>
    must(Groups.PreviewDeleteGroup(id)),
  deleteGroup: async (id: string): Promise<void> => {
    await Groups.DeleteGroup(id);
  },
  assignHost: async (host: string, groupID: string): Promise<void> => {
    await Groups.AssignHost(host, groupID);
  },
  subtreeHostNames: (id: string) => arr(Groups.SubtreeHostNames(id)),

  listGroupOverview: () => arr(Overview.ListGroupOverview()),
  getHostCardSnapshot: (host: string, isDetailsIncluded: boolean): Promise<main.HostCardSnapshot> =>
    must(Overview.GetHostCardSnapshot(host, isDetailsIncluded)),
  listOneGroupOverview: (groupID: string): Promise<main.GroupOverview> =>
    must(Overview.ListOneGroupOverview(groupID)),

  /** 本地已记录的发行版图标，不访问远程 */
  listHostIcons: () => arr(Icons.ListHostIcons()),
  /** 强制远程探测一台主机并落盘 */
  refreshHostIcon: (host: string): Promise<main.HostIcon> =>
    must(Icons.RefreshHostIcon(host)),
  /** 只补齐没有记录的主机 */
  refreshMissingHostIcons: () => arr(Icons.RefreshMissingHostIcons()),
  /** 强制重新探测全部主机 */
  refreshAllHostIcons: () => arr(Icons.RefreshAllHostIcons()),

  // ============ Agent（状态与历史数据，来自目标主机上的 spanel-agent） ============
  agentStatus: (host: string, force = false): Promise<agentcli.Status> =>
    must(Agent.AgentStatus(host, force)),
  agentCurrent: (host: string): Promise<agentcli.CurrentResponse> =>
    must(Agent.AgentCurrent(host)),
  agentRange: (
    host: string,
    from: number,
    to: number,
    src = "auto"
  ): Promise<agentcli.RangeResponse> => must(Agent.AgentRange(host, from, to, src)),
  agentSummary: (host: string): Promise<agentcli.SummaryRange[]> =>
    arr(Agent.AgentSummary(host)),
  agentEvents: (host: string): Promise<agentcli.AgentEvent[]> =>
    arr(Agent.AgentEvents(host)),
  agentWatchStatus: (host: string) => arr(Agent.AgentWatchStatus(host)),
  agentWatchInstances: (host: string) => arr(Agent.AgentWatchInstances(host)),
  agentAppShutdown: (
    host: string,
    req: agentcli.AppShutdownReq
  ): Promise<agentcli.AppShutdownResult> => must(Agent.AgentAppShutdown(host, req)),
  agentWatchRange: (
    host: string,
    service: string,
    from: number,
    to: number
  ): Promise<agentcli.WatchRangeResponse> =>
    must(Agent.AgentWatchRange(host, service, from, to)),
  agentWatchEvents: (
    host: string,
    service: string,
    from: number,
    to: number
  ) => arr(Agent.AgentWatchEvents(host, service, from, to)),
  agentGetWatch: (host: string): Promise<agentcli.WatchYAML> =>
    must(Agent.AgentGetWatch(host)),
  agentPutWatch: async (host: string, yamlText: string): Promise<void> => {
    await Agent.AgentPutWatch(host, yamlText);
  },

  agentProbeInfo: (host: string): Promise<agentinstall.ProbeInfo> =>
    must(Agent.AgentProbeInfo(host)),
  agentLatestVersion: (): Promise<string> => str(Agent.AgentLatestVersion()),
  checkAgent: (host: string): Promise<agentcli.CheckReport> =>
    must(Agent.CheckAgent(host)),
  installAgent: async (host: string): Promise<void> => {
    await Agent.InstallAgent(host);
  },
  batchInstallAgent: async (
    hosts: string[] | null
  ): Promise<main.AgentBatchResult[]> => arr(Agent.AgentBatchInstall(hosts ?? [])),
  batchRepairAgent: async (
    targets: main.AgentRepairTarget[]
  ): Promise<main.AgentBatchResult[]> => arr(Agent.AgentBatchRepair(targets)),
  uninstallAgent: async (host: string, keepData: boolean): Promise<void> => {
    await Agent.UninstallAgent(host, keepData);
  },
  batchUninstallAgent: async (
    hosts: string[],
    keepData: boolean
  ): Promise<main.AgentBatchResult[]> => arr(Agent.AgentBatchUninstall(hosts, keepData)),

  collectOverview: (host: string): Promise<monitor.Overview> =>
    must(Monitor.CollectOverview(host)),
  collectDisks: (host: string) => arr(Monitor.CollectDisks(host)),
  collectProcesses: (host: string, limit: number) =>
    arr(Monitor.CollectProcesses(host, limit)),
  collectJava: (host: string) => arr(Monitor.CollectJava(host)),
  /** 运行时进程列表（java/go/node/bun/python，含部署方式/端口/入口） */
  collectRuntimeProcs: (host: string, runtime: string) =>
    arr(Monitor.CollectRuntimeProcs(host, runtime)),
  /** 各运行时正在运行的进程数（进程页标签数字徽标） */
  collectRuntimeCounts: (host: string): Promise<monitor.RuntimeCounts> =>
    must(Monitor.CollectRuntimeCounts(host)),
  /** 单个运行时进程补充详情（悬浮卡片：工作目录/exe 路径/磁盘 IO） */
  collectJavaDetail: (host: string, pid: number): Promise<monitor.JavaProcDetail> =>
    must(Monitor.CollectJavaProcDetail(host, pid)),
  collectRuntimes: (host: string) => arr(Monitor.CollectRuntimes(host)),
  collectNetwork: (host: string): Promise<monitor.NetworkSnapshot> =>
    must(Monitor.CollectNetwork(host)),
  /** 远程主机 /etc/hosts（只读） */
  collectHosts: (host: string): Promise<monitor.HostsInfo> =>
    must(Monitor.CollectHosts(host)),
  collectAptSources: (host: string) => must(Monitor.CollectAptSources(host)),
  collectDocker: (host: string): Promise<monitor.DockerInfo> =>
    must(Monitor.CollectDocker(host)),
  collectServices: (host: string) => arr(Monitor.CollectServices(host)),
  collectServiceDetail: (host: string, name: string): Promise<monitor.ServiceDetail> =>
    must(Monitor.CollectServiceDetail(host, name)),
  collectCrons: (host: string) => arr(Monitor.CollectCrons(host)),
  /** 识别 /etc/nginx/cert 下的证书 */
  collectCerts: (host: string): Promise<monitor.CertListResult> =>
    must(Monitor.CollectCerts(host)),
  /** spanel-agent 每天留下的证书日检快照。旧 agent 没有该端点时抛错。 */
  collectCertCheck: (host: string): Promise<agentcli.CertCheckSnapshot> =>
    must(Monitor.CollectCertCheck(host)),
  /** 本地校验证书+私钥配对（不上传） */
  checkCertPair: (localPaths: string[]): Promise<main.CertPairCheck> =>
    must(Certs.CheckCertPair(localPaths)),
  /** 上传已配对的证书+私钥到远程 /etc/nginx/cert */
  uploadCertPair: async (host: string, certPath: string, keyPath: string): Promise<void> => {
    await Certs.UploadCertPair(host, certPath, keyPath);
  },
  collectPackages: (host: string) => arr(Monitor.CollectPackages(host)),

  // ============ 组件监测（只读） ============
  listAppStoreItems: (host: string): Promise<main.AppStoreListResult> =>
    must(AppStore.ListItems(host)),
  componentSnapshot: (host: string): Promise<main.ComponentSnapshot> =>
    must(AppStore.Snapshot(host)),
  javaFrames: (host: string, key = "", seconds = 0) => arr(AppStore.JavaFrames(host, key, seconds)),
  componentDetail: (host: string, target: main.ComponentTarget): Promise<main.ComponentDetail> =>
    must(AppStore.Detail(host, target)),
  componentLog: (host: string, target: main.ComponentTarget, lines: number): Promise<main.AppLogResult> =>
    must(AppStore.ReadLog(host, target, lines)),
  collectPackageDepends: (host: string, pkgName: string) =>
    arr(Monitor.CollectPackageDepends(host, pkgName)),
  collectLargestFiles: (host: string, root: string, limit = 10) =>
    Monitor.CollectLargestFiles(host, root, limit),
  /** 远程挂载点目录树（扇形图） */
  collectDiskTree: (host: string, root: string, requestID: string) =>
    Monitor.CollectDiskTree(host, root, 6, 48, requestID),
  collectLog: (host: string, logType: string, lines: number): Promise<monitor.LogResult> =>
    must(Monitor.CollectLog(host, logType, lines)),
  readAppLog: (host: string, req: main.AppLogRequest): Promise<main.AppLogResult> =>
    must(Files.ReadAppLog(host, req)),

  listDir: (host: string, dir: string) => arr(Monitor.ListDir(host, dir)),
  /** 远程登录用户家目录（文件管理默认打开路径） */
  getHomeDir: (host: string): Promise<string> => str(Monitor.GetHomeDir(host)),
  readFileText: (host: string, file: string): Promise<string> =>
    str(Monitor.ReadFileText(host, file)),
  /** 文本预览：含编码 / 换行检测 */
  readFilePreview: (host: string, file: string): Promise<filetext.Preview> =>
    must(Files.ReadFilePreview(host, file)),
  /** 远程文本 → UTF-8 + LF（写前自动备份） */
  normalizeFileToLinux: (host: string, file: string): Promise<filetext.Preview> =>
    must(Files.NormalizeFileToLinux(host, file)),
  /** 本机文本预览（XFPT 左栏） */
  readLocalFilePreview: (file: string): Promise<filetext.Preview> =>
    must(Files.ReadLocalFilePreview(file)),
  /** 本机文本 → UTF-8 + LF（写前自动备份） */
  normalizeLocalFileToLinux: (file: string): Promise<filetext.Preview> =>
    must(Files.NormalizeLocalFileToLinux(file)),
  /** 远程图片预览（data URL） */
  readFileImage: (host: string, file: string): Promise<main.ImagePreview> =>
    must(Files.ReadFileImage(host, file)),
  /** 本机图片预览（data URL） */
  readLocalFileImage: (file: string): Promise<main.ImagePreview> =>
    must(Files.ReadLocalFileImage(file)),
  uploadFile: (
    host: string,
    localPath: string,
    remoteDir: string,
    normalize = false
  ): Promise<string> => str(Files.UploadFile(host, localPath, remoteDir, normalize)),
  /** 递归上传文件夹，保留目录结构；normalize=true 时文本文件转 UTF-8+LF */
  uploadDir: (
    host: string,
    localDir: string,
    remoteDir: string,
    normalize = false
  ): Promise<string> => str(Files.UploadDir(host, localDir, remoteDir, normalize)),
  /** 拖拽批量上传：localPaths 文件/文件夹混合；convertPaths 命中的文件转 UTF-8+LF */
  uploadPaths: async (
    host: string,
    localPaths: string[],
    convertPaths: string[],
    remoteDir: string
  ): Promise<void> => {
    await Files.UploadPaths(host, localPaths, convertPaths, remoteDir);
  },
  /** 上传，并按 overwrite / rename 处理同名文件 */
  uploadPathsAs: async (
    host: string,
    localPaths: string[],
    remoteDir: string,
    mode: "overwrite" | "rename"
  ): Promise<void> => {
    await Files.UploadPathsAs(host, localPaths, remoteDir, mode);
  },
  /** 上传前检测本地路径（文件/文件夹），返回所有「非标准文本」文件清单 */
  checkLocalPaths: (localPaths: string[]) => arr(Files.CheckLocalPaths(localPaths)),
  listSftp: (host: string, dir: string) => arr(Files.ListSftp(host, dir)),
  sftpExistingNames: (host: string, dir: string, names: string[]) =>
    arr(Files.SftpExistingNames(host, dir, names)),
  localExistingNames: (dir: string, names: string[]) => arr(Files.LocalExistingNames(dir, names)),
  sftpHomeDir: (host: string): Promise<string> => str(Files.SftpHomeDir(host)),
  listLocalDir: (dir: string) => arr(Files.ListLocalDir(dir)),
  localHomeDir: (): Promise<string> => str(Files.LocalHomeDir()),
  downloadSftp: (host: string, remotePath: string, localDir: string): Promise<string> =>
    str(Files.DownloadSftp(host, remotePath, localDir)),
  /** 一次连接下载多个远程文件/目录到同一本机目录 */
  downloadSftpPaths: async (
    host: string,
    remotePaths: string[],
    localDir: string
  ): Promise<void> => {
    await Files.DownloadSftpPaths(host, remotePaths, localDir);
  },
  /** 下载，并按 overwrite / rename 处理同名文件 */
  downloadSftpPathsAs: async (
    host: string,
    remotePaths: string[],
    localDir: string,
    mode: "overwrite" | "rename"
  ): Promise<void> => {
    await Files.DownloadSftpPathsAs(host, remotePaths, localDir, mode);
  },
  /** 删除本机文件/目录（递归） */
  deleteLocalPaths: async (paths: string[]): Promise<void> => {
    await Files.DeleteLocalPaths(paths);
  },
  /** 用 SFTP 删除远程文件/目录（递归，不走 agent） */
  deleteSftpPaths: async (host: string, paths: string[]): Promise<void> => {
    await Files.DeleteSftpPaths(host, paths);
  },
  /** 用 SFTP 在远程创建目录；名字已占用时报错 */
  sftpMkdir: async (host: string, dir: string): Promise<void> => {
    await Files.SftpMkdir(host, dir);
  },
  /** 用 SFTP 在远程创建空文件；名字已占用时不覆盖、报错 */
  sftpCreateFile: async (host: string, file: string): Promise<void> => {
    await Files.SftpCreateFile(host, file);
  },
  /** 删除远程文件/目录（递归，不可恢复） */
  deletePaths: (host: string, paths: string[]): Promise<string> =>
    str(Monitor.DeletePaths(host, paths)),

  killProcess: async (host: string, pid: number, force: boolean): Promise<void> => {
    await Monitor.KillProcess(host, pid, force);
  },

  /** 本机应用扫描快照（macOS；不经 SSH） */
  localAppsScan: (): Promise<localapps.Snapshot> => must(LocalApps.Scan()),
  /** 本机单个进程详情（含线程） */
  localAppsDetail: (pid: number): Promise<localapps.ProcNode> =>
    must(LocalApps.ProcDetail(pid)),
  /** 按需读取单个本机进程的文件描述符资源 */
  localAppsResources: (pid: number): Promise<localapps.ResourceSnapshot> =>
    must(LocalApps.Resources(pid)),
  /** 结束本机进程；force=true 发 SIGKILL */
  localAppsKill: async (pid: number, force: boolean): Promise<void> => {
    await LocalApps.Kill(pid, force);
  },

  /** 本机系统概览 */
  localSysOverview: (): Promise<localsys.Overview> => must(LocalSys.Overview()),
  /** 本机网络信息 */
  localSysNetwork: (): Promise<localsys.NetworkSnapshot> => must(LocalSys.Network()),
  /** 本机已安装软件 */
  localSysPackages: (): Promise<localsys.Package[]> => arr(LocalSys.Packages()),
  /** 本机已安装应用本体与数据占用（较慢） */
  localSysPackageSizes: (): Promise<localsys.PackageSize[]> => arr(LocalSys.PackageSizes()),
  /** 本机已安装应用图标（PNG data URL，空串表示无） */
  localSysPackageIcon: (path: string): Promise<string> => str(LocalSys.PackageIcon(path)),
  pickAndDownloadNginxLogs: (host: string, logDir: string, temporaryDir: string, requestID: string): CancellablePromise<string> =>
    Files.PickAndDownloadNginxLogs(host, logDir, temporaryDir, requestID),

  isNginxInstalled: (host: string): Promise<boolean> => Files.IsNginxInstalled(host),

  /** 本机 Nginx 配置列表 */
  localSysNginx: (): Promise<localsys.NginxInfo> => must(LocalSys.Nginx()),
  localSysNginxLog: (kind: string, lines: number): Promise<localsys.NginxLogResult> => LocalSys.NginxLog(kind, lines),
  localSysNginxLogExportDefaults: () => must(LocalSys.NginxLogExportDefaults()),
  localSysExportNginxLogs: (logDir: string, temporaryDir: string, requestID: string): CancellablePromise<string> =>
    LocalSys.ExportNginxLogs(logDir, temporaryDir, requestID),
  /** 本机 Nginx 配置文件内容（只读） */
  localSysNginxRead: (path: string): Promise<string> => str(LocalSys.NginxRead(path)),
  /** 本机 /etc/hosts */
  localSysHosts: (): Promise<localsys.HostsInfo> => must(LocalSys.Hosts()),

  localSysAptSources: (): Promise<aptsource.Snapshot> => must(LocalSys.AptSources()),

  /** 授权跟进只检查当前进程的访问能力，不重新采集磁盘容量。 */
  localSysStorageAccess: (): Promise<localsys.StorageAccess> => LocalSys.StorageAccess(),
  localSysStorageScanStop: (): Promise<localsys.StorageStatus> => must(LocalSys.StorageScanStop()),
  localSysStorageScanStart: (isLimited = false): Promise<localsys.StorageStatus> =>
    must(LocalSys.StorageScanStart(isLimited)),
  /** 本机磁盘占用：扫描状态 */
  localSysStorageStatus: (): Promise<localsys.StorageStatus> =>
    must(LocalSys.StorageStatus()),
  /** 本机磁盘占用：目录树一层 */
  localSysStorageTree: (path: string): Promise<localsys.StorageNode> =>
    must(LocalSys.StorageTree(path)),
  /** 本机磁盘占用：多级树（扇形图） */
  localSysStorageSunburst: (path: string, depth = 4): Promise<localsys.StorageNode> =>
    must(LocalSys.StorageSunburst(path, depth)),
  /** 本机磁盘占用：按应用汇总 */
  localSysStorageApps: (): Promise<localsys.StorageApp[]> =>
    arr(LocalSys.StorageApps()),
  /** 本机磁盘占用：大文件榜 */
  localSysStorageLargeFiles: (): Promise<localsys.StorageFile[]> =>
    arr(LocalSys.StorageLargeFiles()),
  /** 在 Finder 中显示 */
  localSysStorageReveal: async (path: string): Promise<void> => {
    await LocalSys.StorageReveal(path);
  },
  /** 打开「完全磁盘访问」设置 */
  localSysStorageOpenPrivacy: async (): Promise<void> => {
    await LocalSys.StorageOpenPrivacy();
  },

  dockerAction: (host: string, action: string, container: string): Promise<string> =>
    str(Monitor.DockerAction(host, action, container)),
  /** 查询单个容器的 docker inspect 原始 JSON（悬浮详情卡片用） */
  dockerInspect: (host: string, container: string): Promise<string> =>
    str(Monitor.DockerInspect(host, container)),

  inspectZsh: (host: string): Promise<main.ZshEnvironment> => must(System.InspectZsh(host)),
  prepareHostSetupCommand: (host: string): Promise<string> => str(System.PrepareHostSetupCommand(host)),
  startHostSetup: (host: string): Promise<main.ZshSetupTask> => must(System.StartHostSetup(host)),
  getZshSetup: (host: string): Promise<main.ZshSetupTask> => must(System.GetZshSetup(host)),
  copySSHID: (input: main.CopyIDInput): Promise<string> => str(Hosts.CopySSHID(input)),
  /** 本机出口公网 IP 与归属地（来自 myip.ipip.net） */
  getMyEgress: (): Promise<monitor.EgressInfo> => must(System.GetMyEgress()),

  /** 面板侧主机连接失败 / 恢复 → 企微告警（webhook 空则跳过） */
  notifyHostConn: async (input: main.HostConnNotify): Promise<void> => {
    await System.NotifyHostConn(input);
  },

  /** 面板侧 CPU/内存/磁盘/负载超阈值或回落 → 企微 */
  notifyHostAlert: async (input: main.HostAlertNotify): Promise<void> => {
    await System.NotifyHostAlert(input);
  },
  previewHostAlertMarkdown: (input: main.HostAlertNotify): Promise<string> =>
    str(System.PreviewHostAlertMarkdown(input)),

  /**
   * 本机系统通知（Wails 原生通知中心）。
   * meta 可选：host / eventId / kind，写入通知 Data，供点击跳转。
   */
  notifyDesktop: async (
    title: string,
    body: string,
    meta?: { host?: string; eventId?: string; kind?: string },
  ): Promise<void> => {
    await System.NotifyDesktop({
      title,
      body,
      host: meta?.host ?? "",
      eventId: meta?.eventId ?? "",
      kind: meta?.kind ?? "",
    });
  },

  // ============ 应用内告警历史 ============
  listAlertHistory: (limit: number): Promise<alerthistory.Event[]> =>
    arr(AlertHistory.List(limit)),
  listAlertHistoryByHost: (host: string, limit: number): Promise<alerthistory.Event[]> =>
    arr(AlertHistory.ListByHost(host, limit)),
  appendAlertHistory: (event: alerthistory.Event): Promise<alerthistory.Event> =>
    must(AlertHistory.Append(event)),
  markAlertRead: async (id: string): Promise<void> => {
    await AlertHistory.MarkRead(id);
  },
  markAllAlertsRead: async (host = ""): Promise<void> => {
    await AlertHistory.MarkAllRead(host);
  },
  deleteAlertHistory: (ids: string[]): Promise<number> => AlertHistory.Delete(ids),
  clearAlertHistory: async (): Promise<void> => {
    await AlertHistory.Clear();
  },
  unreadAlertCount: (): Promise<number> => AlertHistory.UnreadCount(),

  // ============ 应用运行日志（启动 / 退出） ============
  listAppSessions: (limit = 0): Promise<appsession.Session[]> =>
    arr(AppSession.List(limit)),
  currentAppSession: (): Promise<appsession.Session> => AppSession.Current(),
  clearAppSessions: async (): Promise<void> => {
    await AppSession.Clear();
  },

  getNotifySubs: (): Promise<notifysubs.Data> => must(NotifySubs.Get()),
  planCertNotify: (
    host: string,
    snap: agentcli.CertCheckSnapshot,
    nagging: string[]
  ): Promise<certnotify.Result> => must(CertNotify.Plan(host, snap, nagging)),
  getCertNotifyCursor: (host: string): Promise<certnotify.Cursor> =>
    must(CertNotify.GetCursor(host)),
  commitCertNotifyCursor: async (
    host: string,
    cursor: certnotify.Cursor
  ): Promise<void> => {
    await CertNotify.CommitCursor(host, cursor);
  },
  renameCertNotifyCursor: async (from: string, to: string): Promise<void> => {
    await CertNotify.RenameCursor(from, to);
  },
  setNotifySubs: async (d: notifysubs.Data): Promise<void> => {
    await NotifySubs.Set(d);
  },

  /** 向企业微信发测试消息；失败则抛错，前端据此禁止保存新地址 */
  testWecomWebhook: async (webhook: string): Promise<void> => {
    await System.TestWecomWebhook(webhook);
  },

  /** 隐藏/恢复 macOS 窗口红绿灯（卡片最大化时使用，v3 原生按钮状态 API） */
  setTrafficLightsHidden: async (hidden: boolean): Promise<void> => {
    await System.SetTrafficLightsHidden(hidden);
  },
  getLaunchAtLoginState: (): Promise<main.LaunchAtLoginState> => must(System.GetLaunchAtLoginState()),
  setLaunchAtLogin: (enabled: boolean): Promise<main.LaunchAtLoginState> => must(System.SetLaunchAtLogin(enabled)),
  /** 同步原生窗口外观 light/dark/auto */
  setThemeAppearance: async (mode: string): Promise<void> => {
    await System.SetThemeAppearance(mode);
  },
  getWindowThemeState: (): Promise<main.WindowThemeState> => must(System.GetWindowThemeState()),
  windowThemeReady: (revision: number): Promise<boolean> => System.WindowThemeReady(revision),
  /** 本机已安装的字体家族（设置页「自定义字体」列表） */
  listSystemFonts: (): Promise<sysfonts.SystemFont[]> => arr(System.ListSystemFonts()),
  /** 看板 HTTP 配置 */
  getBoardHTTPConfig: (): Promise<main.BoardHTTPConfig> =>
    must(System.GetBoardHTTPConfig()),
  setBoardHTTPConfig: async (cfg: main.BoardHTTPConfig): Promise<void> => {
    await System.SetBoardHTTPConfig(cfg);
  },
  /** 该分组看板内网链接列表 */
  listBoardURLs: (groupName: string): Promise<string[]> =>
    arr(System.ListBoardURLs(groupName)),
  /** 系统浏览器打开看板 */
  openBoardInBrowser: async (groupName: string): Promise<void> => {
    await System.OpenBoardInBrowser(groupName);
  },
  /** 显示并聚焦主窗口 */
  focusMainWindow: async (): Promise<void> => {
    await System.FocusMainWindow();
  },
  /** 本机可选用的终端。 */
  listTerminalApps: (): Promise<main.TerminalApp[]> => arr(System.ListTerminalApps()),
  /** 把 SSH Host 别名交给选中的终端打开（支持多台）。
   *  terminalApp 为空时用本机默认项。
   *  mode="tab" 在最近窗口新建标签页（默认），"window" 打开新窗口，只对支持的终端生效。 */
  openHostsInTerminal: async (
    hosts: string[],
    mode?: "tab" | "window",
    terminalApp?: string,
  ): Promise<void> => {
    await System.OpenHostsInTerminal(hosts, mode || "tab", terminalApp || "");
  },
  /** 应用与运行环境信息（设置页「关于」） */
  getAppInfo: (): Promise<main.AppInfo> => must(System.GetAppInfo()),
  /** 用系统默认浏览器打开 http(s) 链接（无返回值，不可套 must） */
  openExternalURL: async (target: string): Promise<void> => {
    await System.OpenExternalURL(target);
  },

  // ============ 应用内更新 ============
  getUpdateState: (): Promise<main.UpdateState> => must(AppUpdate.GetUpdateState()),
  /** 立即检查更新；失败时抛出原因 */
  checkUpdate: (): Promise<main.UpdateState> => must(AppUpdate.CheckUpdate()),
  /** 窗口重新可见时请求尽快补一次检查（后端按 10 分钟节流） */
  pokeUpdateCheck: async (): Promise<void> => {
    await AppUpdate.PokeUpdateCheck();
  },
  /** 后台下载并安装，完成后应用自动重启；进度走 update-state 事件 */
  startUpdate: async (): Promise<void> => {
    await AppUpdate.StartUpdate();
  },
  cancelUpdate: async (): Promise<void> => {
    await AppUpdate.CancelUpdate();
  },
  skipUpdateVersion: async (version: string): Promise<void> => {
    await AppUpdate.SkipVersion(version);
  },
  remindUpdateLater: async (): Promise<void> => {
    await AppUpdate.RemindLater();
  },
  setUpdateAutoCheck: async (on: boolean): Promise<void> => {
    await AppUpdate.SetAutoCheck(on);
  },

  // ============ 跨平台迁移（主机配置 .zip） ============
  pickAndBackupApplicationData: (preferences: Record<string, string>) => Backup.PickAndBackupApplicationData(preferences),
  listApplicationBackups: () => arr(Backup.ListApplicationBackups()),
  deleteApplicationBackup: async (path: string) => { await Backup.DeleteApplicationBackup(path); },
  openApplicationBackupDirectory: async () => { await Backup.OpenApplicationBackupDirectory(); },
  pickApplicationBackup: () => str(Backup.PickApplicationBackup()),
  previewApplicationBackup: (path: string) => must(Backup.PreviewApplicationBackup(path)),
  restoreApplicationData: async (path: string, fingerprint: string, preferences: Record<string, string>) => {
    await Backup.RestoreApplicationData(path, fingerprint, preferences);
  },
  restoredApplicationPreferences: () => Backup.RestoredApplicationPreferences(),
  acknowledgeApplicationPreferences: async (id: string) => { await Backup.AcknowledgeApplicationPreferences(id); },
  applicationRestoreError: () => str(Backup.ApplicationRestoreError()),
  /** 弹出系统保存框，由用户选择位置后导出；取消时返回空字符串 */
  pickAndExportBackup: (): Promise<string> => str(Backup.PickAndExportBackup()),
  /** 导出迁移包到 path，返回摘要文案 */
  exportBackup: (path: string): Promise<string> => str(Backup.ExportBackup(path)),
  /** 读取迁移包，返回恢复预览 */
  previewBackup: (path: string): Promise<main.BackupPreview> => must(Backup.PreviewBackup(path)),
  /** 从迁移包恢复；overwrite=true 时同名主机以备份为准 */
  restoreBackup: (path: string, overwrite: boolean): Promise<main.ImportResult> =>
    must(Backup.RestoreBackup(path, overwrite)),

  // ============ 网络测速（内置 iperf3） ============
  /** 识别 A、B 之间的局域网 / 广域网路径（实测连通）；port=0 自动 */
  speedtestDetect: (a: string, b: string, port = 0): Promise<speedtest.PathReport> =>
    must(SpeedTest.DetectPaths(a, b, port)),
  speedtestStart: (req: speedtest.StartRequest): Promise<string> => str(SpeedTest.Start(req)),
  speedtestStartGroup: (req: speedtest.GroupRequest): Promise<string> =>
    str(SpeedTest.StartGroup(req)),
  speedtestStop: async (id: string): Promise<void> => {
    await SpeedTest.Stop(id);
  },
  speedtestActiveId: (): Promise<string> => str(SpeedTest.ActiveID()),
  speedtestHistory: (): Promise<speedtest.HistoryItem[]> => arr(SpeedTest.ListHistory()),
  speedtestRecord: (id: string): Promise<speedtest.Record> => must(SpeedTest.GetHistory(id)),
  speedtestDeleteRecord: async (id: string): Promise<void> => {
    await SpeedTest.DeleteHistory(id);
  },
};

/** 包一层，只为数后台调用次数，不改变各方法的参数和返回值 */
export const api: typeof apiImpl = new Proxy(apiImpl, {
  get(target, prop, receiver) {
    const value = Reflect.get(target, prop, receiver);
    if (typeof prop !== "string" || typeof value !== "function") return value;
    return (...args: unknown[]) => {
      noteBackendCall(prop);
      return (value as (...a: unknown[]) => unknown).apply(target, args);
    };
  },
});
