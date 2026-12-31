import {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { api, type groups, type sshconfig } from "@/api";
import { Events } from "@wailsio/runtime";
import {
  readMainScreen,
  writeMainScreen,
  type NormalizedScreen,
} from "@/utils/lastScreen";
import { openHostNav } from "@/react/state/host-navigation";
import { CONNECTION_CHANGED } from "@/react/lib/host-queries";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { useAlertFocus } from "@/react/lib/use-notification-history";
import { readSettings, updateSettings } from "@/react/state/settings";
import { shallow } from "zustand/vanilla/shallow";
import { formatErr } from "@/utils/format";
import { SETTINGS_SECTIONS } from "@/react/lib/settings-model";
import {
  configSectionFromLegacySettings,
  normalizeConfigSection,
} from "@/react/lib/config-model";
import { reconcileHostRacks, verifyGroupRename, type HostRack } from "@/utils/hostRacks";
import type { PersistTool } from "@/utils/workspaceMigrate";
import { readPendingFdaFollowUp } from "@/react/components/local/fda-followup";
import { isMacPlatform } from "@/react/lib/platform";

export const UNGROUPED_ID = "__ungrouped__";
const NAV_KEY = "1pannel-react-nav";

const WORKSPACES = ["remote", "local", "notify", "config"] as const;
export type Workspace = (typeof WORKSPACES)[number];

export type Tool =
  | "overview"
  | "monitor"
  | "apps"
  | "appstore"
  | "nginx"
  | "certs"
  | "files"
  | "disk"
  | "network"
  | "processes"
  | "services"
  | "logs"
  | "packages"
  | "cron";

export type LocalSection =
  | "overview"
  | "monitor"
  | "procs"
  | "storage"
  | "network"
  | "nginx"
  | "packages"
  | "cron"
  | "runLog";

export type NotifySection =
  | "metricMessages"
  | "appMessages"
  | "metricSubs"
  | "appSubs"
  | "metricRules"
  | "appRules"
  | "certMessages"
  | "certRules"
  | "setup";

export type ConfigSection = "backups" | "json" | "ssh";
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]["id"];
type HomeView = "home" | "group";

export type OpenedHost = {
  name: string;
  tool: Tool;
};

export const HOST_TOOLS: { id: Tool; label: string; requiresNginx?: boolean }[] = [
  { id: "overview", label: "概览" },
  { id: "monitor", label: "监控" },
  { id: "apps", label: "应用" },
  { id: "appstore", label: "组件" },
  { id: "nginx", label: "Nginx", requiresNginx: true },
  { id: "certs", label: "证书", requiresNginx: true },
  { id: "files", label: "文件" },
  { id: "disk", label: "磁盘" },
  { id: "network", label: "网络" },
  { id: "processes", label: "进程" },
  { id: "services", label: "服务" },
  { id: "logs", label: "日志" },
  { id: "packages", label: "软件" },
  { id: "cron", label: "定时任务" },
];

const TOOL_IDS = new Set<string>(HOST_TOOLS.map((item) => item.id));
const LOCAL_SECTION_IDS = new Set<string>([
  "overview",
  "monitor",
  "procs",
  "storage",
  "network",
  "nginx",
  "packages",
  "cron",
  "runLog",
]);

function normalizeHostTool(raw: unknown): Tool | null {
  if (typeof raw !== "string") return null;
  if (raw === "terminal") return null;
  if (raw === "info") return "overview";
  if (raw === "sftp" || raw === "file-manager") return "files";
  if (raw === "sunburst") return "disk";
  if (raw === "hosts") return "network";
  if (raw === "apt") return "packages";
  if (TOOL_IDS.has(raw)) return raw as Tool;
  return null;
}

function normalizeLocalSection(raw: unknown): LocalSection {
  if (typeof raw !== "string") return "overview";
  if (raw === "sysinfo") return "overview";
  if (raw === "sunburst") return "storage";
  if (raw === "hosts") return "network";
  if (raw === "apt") return "packages";
  if (LOCAL_SECTION_IDS.has(raw)) return raw as LocalSection;
  return "overview";
}

function persistToolToReact(tool: PersistTool): Tool | null {
  return normalizeHostTool(tool);
}

function reactToolToPersist(tool: Tool): PersistTool {
  if (tool === "overview") return "info";
  if (tool === "files") return "sftp";
  return tool;
}

type Nav = {
  workspace: Workspace;
  settingsOpen: boolean;
  localSection: LocalSection;
  notifySection: NotifySection;
  configSection: ConfigSection;
  settingsSection: SettingsSection;
  homeView: HomeView;
  activeGroupId: string;
  activeHost: string;
  activeTool: Tool;
  pinned: string[];
  openedHosts: OpenedHost[];
};

const defaultNav = (): Nav => ({
  workspace: "remote",
  settingsOpen: false,
  localSection: "overview",
  notifySection: "metricMessages",
  configSection: "backups",
  settingsSection: "look",
  homeView: "home",
  activeGroupId: "",
  activeHost: "",
  activeTool: "overview",
  pinned: [],
  openedHosts: [],
});

function applyPendingFdaNav(nav: Nav): Nav {
  if (!isMacPlatform()) return nav;
  const pendingFda = readPendingFdaFollowUp();
  if (!pendingFda) return nav;
  return {
    ...nav,
    settingsOpen: false,
    workspace: "local",
    localSection: "storage",
  };
}

function restoreNav(): Nav {
  const nav = navFromMainScreen(readMainScreen());
  try {
    const raw = localStorage.getItem(NAV_KEY);
    if (!raw) {
      const pinned = localStorage.getItem("1pannel-pinned-hosts");
      if (pinned) nav.pinned = JSON.parse(pinned) as string[];
      return applyPendingFdaNav(nav);
    }
    const saved = JSON.parse(raw) as Partial<Omit<Nav, "workspace">> & {
      workspace?: string;
      inspectSection?: unknown;
    };
    const { inspectSection: _legacyInspectSection, ...parsed } = saved;
    let openedHosts = nav.openedHosts;
    if (Array.isArray(parsed.openedHosts)) {
      openedHosts = [];
      const seen = new Set<string>();
      for (const item of parsed.openedHosts) {
        if (!item || typeof item !== "object") continue;
        const name = typeof item.name === "string" ? item.name.trim() : "";
        if (!name || seen.has(name)) continue;
        const tool = normalizeHostTool(item.tool) ?? "overview";
        seen.add(name);
        openedHosts.push({ name, tool });
      }
    }
    // 旧版保存的已删除工作区回落到主机。
    const workspace = WORKSPACES.find((item) => item === parsed.workspace) ?? "remote";
    const merged = {
      ...nav,
      ...parsed,
      workspace,
      openedHosts,
    };
    if (!merged.openedHosts.some((item) => item.name === merged.activeHost)) {
      merged.activeHost = "";
    }
    merged.localSection = normalizeLocalSection(merged.localSection);
    // 运行日志从通知迁到本机；仅在旧页面正在显示时迁移工作区。
    if ((merged.notifySection as string) === "runLog") {
      merged.notifySection = "metricMessages";
      if (merged.workspace === "notify") {
        merged.workspace = "local";
        merged.localSection = "runLog";
      }
    }
    merged.activeTool = normalizeHostTool(merged.activeTool) ?? "overview";
    if (merged.homeView !== "home" && merged.homeView !== "group") {
      merged.homeView = "home";
    }
    const legacyConfigSection = merged.settingsOpen
      ? configSectionFromLegacySettings(merged.settingsSection)
      : null;
    if (legacyConfigSection) {
      merged.settingsOpen = false;
      merged.workspace = "config";
      merged.configSection = legacyConfigSection;
    }
    if (!SETTINGS_SECTIONS.some((section) => section.id === merged.settingsSection)) {
      merged.settingsSection = "look";
    }
    if (merged.workspace === "config") {
      merged.configSection = normalizeConfigSection(merged.configSection);
    }
    return applyPendingFdaNav(merged);
  } catch {
    return applyPendingFdaNav(nav);
  }
}

/** 兼容只有主窗口快照的旧版，当前版本优先恢复完整导航记录。 */
function navFromMainScreen(screen: NormalizedScreen | null): Nav {
  const nav = defaultNav();
  if (!screen) return nav;
  nav.workspace = screen.workspace;
  nav.settingsOpen = screen.settingsOpen;
  nav.activeGroupId = screen.activeGroupId || "";
  nav.homeView = nav.activeGroupId ? "group" : "home";
  const seen = new Set<string>();
  for (const item of screen.hostSessions) {
    if (item.role !== "host") continue;
    const name = (item.host || item.id || "").trim();
    if (!name || seen.has(name)) continue;
    const tool = persistToolToReact(item.tool);
    if (!tool) continue;
    seen.add(name);
    nav.openedHosts.push({ name, tool });
    if (item.id === screen.activeHostSessionId || name === screen.activeHostSessionId) {
      nav.activeHost = name;
      nav.activeTool = tool;
    }
  }
  return nav;
}

function writeMainFromNav(nav: Nav) {
  const prev = readMainScreen();
  const hostSessions = nav.openedHosts.map((item) => {
    const tool =
      item.name === nav.activeHost ? nav.activeTool : item.tool;
    return {
      id: item.name,
      host: item.name,
      role: "host" as const,
      tool: reactToolToPersist(tool),
      title: item.name,
      titleCustom: false,
      terminals: [],
      activeTerminalId: "",
    };
  });
  writeMainScreen({
    workspace: "remote",
    settingsOpen: false,
    activeHostSessionId: nav.activeHost || "",
    activeGroupId: "",
    activeTerminalId: prev?.activeTerminalId || "",
    hostSessions,
    desks: prev?.desks || [],
  });
}

/**
 * 分组顺序以首页机柜布局（hostHomeRacks，从上到下、从左到右）为准：
 * 后端 order 与布局展开不一致时写回后端，使所有页面的分组列表与首页同序。
 */
async function alignGroupOrder(listed: groups.Group[]): Promise<groups.Group[]> {
  const byOrder = [...listed].sort((a, b) => a.order - b.order);
  const ids = byOrder.map((group) => group.id);
  const flat = reconcileHostRacks(readSettings().hostHomeRacks, ids).flatMap((rack) => rack.groups);
  const rank = new Map(flat.map((id, i) => [id, i]));
  const byLayout = (list: groups.Group[]) =>
    [...list].sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
  if (flat.every((id, i) => id === ids[i])) return byOrder;
  try {
    await api.reorderGroups("", flat);
    return byLayout(await api.listGroups());
  } catch {
    return byLayout(listed);
  }
}

type PendingRename = { kind: "rename"; id: string; name: string } & (
  | { isSaved: true; warning?: string }
  | { isSaved: false; before: groups.Group[]; error: string }
);

type RackOrder =
  | { kind: "move"; groupId: string; host: string; connectionId: string }
  | { kind: "hosts"; groupId: string; names: string[] }
  | { kind: "groups"; racks: HostRack[]; ids: string[] };

// 主存储可能已提交，随后同步旧存储才失败。核对时只读，不调用会反写的 alignGroupOrder。
function verifyRackOrder(order: RackOrder, listed: groups.Group[]) {
  if (order.kind === "move") {
    return (listed.find(group => group.hosts?.includes(order.host))?.id || "") === order.groupId;
  }
  if (order.kind === "hosts") {
    return shallow(listed.find(group => group.id === order.groupId)?.hosts, order.names);
  }
  const ids = listed.map(group => group.id);
  const isSaved = shallow(ids, order.ids);
  restoreGroupOrder(ids, isSaved ? order.racks : undefined);
  return isSaved;
}

function restoreGroupOrder(ids: string[], saved?: HostRack[]) {
  const racks = reconcileHostRacks(saved ?? readSettings().hostHomeRacks, ids);
  if (!saved && shallow(ids, racks.flatMap(rack => rack.groups))) return;
  // 若期间发生导入、删除等操作，保留机柜及其容量，用实际顺序填回各排。
  let index = 0;
  const hostHomeRacks = racks.map(rack => ({ ...rack, groups: rack.groups.map(() => ids[index++]!) }));
  updateSettings({ hostHomeRacks });
}

type CreateTarget = { kind: "host" | "group"; groupId?: string };
export type HostFormTarget = CreateTarget | { kind: "edit"; host: sshconfig.HostConfig };
type HostFormRequest = CreateTarget | { kind: "edit"; name: string };

type SessionValue = Nav & {
  hosts: sshconfig.HostConfig[];
  hostsByName: ReadonlyMap<string, sshconfig.HostConfig>;
  isCurrentConnection: (host: string, connectionId: string) => boolean;
  groups: groups.Group[];
  /** 全部主机按首页顺序排列：分组顺序 → 组内顺序，最后是未分组 */
  orderedHosts: sshconfig.HostConfig[];
  osRelease: Record<string, string>;
  loading: boolean;
  refresh: () => Promise<Pick<SessionValue, "hosts" | "groups"> | undefined>;
  rackOrder: RackOrder | "unknown" | null;
  isOrderLocked: boolean;
  pendingRename?: Pick<PendingRename, "id" | "name" | "isSaved">;
  renameGroup: (id: string, name: string) => Promise<{ id: string; warning?: string }>;
  saveRackOrder: (order: RackOrder, beforeMove?: () => Promise<string>) => Promise<void>;
  setWorkspace: (workspace: Workspace) => void;
  openSettings: (open?: boolean) => void;
  setLocalSection: (section: LocalSection) => void;
  setNotifySection: (section: NotifySection, eventId?: string) => void;
  setConfigSection: (section: ConfigSection) => void;
  setSettingsSection: (section: SettingsSection) => void;
  goHome: () => void;
  openGroup: (id: string) => void;
  openHost: (name: string, tool?: Tool) => void;
  closeHost: (name: string) => void;
  /** 按给定顺序重排侧栏已打开的主机。 */
  reorderOpenedHosts: (orderedNames: string[]) => void;
  setTool: (tool: Tool) => void;
  togglePin: (name: string) => void;
  /** 按给定顺序重排置顶列表（只保留仍在置顶集合内的名字）。 */
  reorderPinned: (orderedNames: string[]) => void;
  groupName: (id: string) => string;
  hostsOf: (groupId: string) => sshconfig.HostConfig[];
  /** 主机当前所在分组 id；未分组返回空字符串。 */
  groupIdOf: (hostName: string) => string;
  hostForm: (HostFormTarget & { id: number }) | null;
  hostFormSaving: RefObject<boolean>;
  openHostForm: (target: HostFormRequest) => void;
  closeHostForm: () => void;
  /** 主机改名后，把导航里按主机名记录的引用（当前主机、已打开、置顶）换成新名。 */
  renameHostRefs: (oldName: string, newName: string) => void;
};

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [nav, setNav] = useState<Nav>(restoreNav);
  const [hosts, setHosts] = useState<sshconfig.HostConfig[]>([]);
  const [groups, setGroups] = useState<groups.Group[]>([]);
  const [osRelease, setOsRelease] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [hostForm, setHostForm] = useState<SessionValue["hostForm"]>(null);
  const nextFormId = useRef(0);
  const hostFormSaving = useRef(false);
  const patch = useCallback((partial: Partial<Nav>) => {
    setNav((prev) => ({ ...prev, ...partial }));
  }, []);

  // 用户已离开通知中心，不让迟到的定位在返回时再次生效。
  useLayoutEffect(() => {
    if ((nav.workspace !== "notify" || nav.settingsOpen) && useAlertFocus.getState().target) {
      useAlertFocus.setState({ target: undefined });
    }
  }, [nav.workspace, nav.settingsOpen]);

  const [rackOrder, setRackOrder] = useState<SessionValue["rackOrder"] | PendingRename>(null);
  const pendingOrder = useRef<Promise<void> | null>(null);
  const uncertainOrder = useRef<RackOrder | PendingRename | null>(null);
  const activeRefresh = useRef<symbol | null>(null);

  const trackOrder = useCallback((save: Promise<unknown>) => {
    const release = () => {
      pendingOrder.current = null;
      const order = uncertainOrder.current;
      setRackOrder(order && order.kind !== "rename" ? "unknown" : order);
    };
    pendingOrder.current = save.then(release, release);
  }, []);

  // 改名也会改变机柜的分组 ID。即使弹窗关闭，刷新也得先解决这次改名再对齐顺序。
  const renameGroup = useCallback(async (id: string, name: string) => {
    if (pendingOrder.current || activeRefresh.current) throw new Error("主机列表正在更新，请稍后再试");
    const pending = uncertainOrder.current;
    if (!pending && !groups.some(group => group.id === id)) throw new Error("分组信息已变化，请刷新列表后核对");
    if (pending && (pending.kind !== "rename" || pending.id !== id || pending.name !== name)) {
      throw new Error("顺序尚未确认，请先刷新主机列表");
    }
    // 直到列表读回新 ID 才释放顺序锁。关窗后也不能按旧 ID 再写一次。
    const saved = (nextId: string, warning?: string) => {
      uncertainOrder.current = { kind: "rename", id, name: nextId, isSaved: true, warning };
      return { id: nextId, warning };
    };
    const verify = async (rename: PendingRename) => {
      if (rename.isSaved) return { id: rename.name, warning: rename.warning };
      const result = verifyGroupRename(rename.before, await api.listGroups(), id, name);
      if (result === "changed") throw new Error("分组信息已变化，请刷新列表后核对");
      if (result === "renamed") return saved(name, `名称已保存，改名时报告错误：${rename.error}`);
      uncertainOrder.current = null;
      if (result === "taken") throw new Error(rename.error);
    };
    const save = Promise.resolve().then(async () => {
      if (pending) {
        const confirmed = await verify(pending);
        if (confirmed) return confirmed;
      }
      let nextId: string;
      try {
        nextId = await api.renameGroup(id, name);
      } catch (error) {
        const rename: PendingRename = { kind: "rename", isSaved: false, before: groups, id, name, error: formatErr(error) };
        uncertainOrder.current = rename;
        const confirmed = await verify(rename);
        if (confirmed) return confirmed;
        throw error;
      }
      return saved(nextId);
    });
    trackOrder(save);
    return save;
  }, [groups, trackOrder]);

  const saveRackOrder = useCallback(async (order: RackOrder, beforeMove?: () => Promise<string>) => {
    // 表单保存后若写入和回读都超时，只允许核对原来的移动，不能重新保存主机或分组。
    const isRechecking = !!uncertainOrder.current;
    if (isRechecking && (beforeMove || order.kind !== "move" || !shallow(uncertainOrder.current, order))) {
      throw new Error("顺序尚未确认，请先刷新主机列表");
    }
    if (pendingOrder.current || activeRefresh.current) throw new Error("主机列表正在更新，请稍后再试");
    const originalRacks = readSettings().hostHomeRacks;
    setRackOrder(order);
    if (order.kind === "hosts") {
      setGroups(current => current.map(group => group.id === order.groupId ? { ...group, hosts: order.names } : group));
    }

    // 先登记本次保存。导入配置、跨组移动等触发的刷新要等它结束后再读取成员。
    const save = Promise.resolve().then(async () => {
      // 表单需要先保存主机。此时已占用机柜，主机保存失败时也不会误判成分组写入失败。
      const submitted = order.kind === "move" && beforeMove ? { ...order, connectionId: await beforeMove() } : order;
      let failure: string | null = null;
      try {
        if (submitted.kind === "move") {
          if (!isRechecking) await api.assignHost(submitted.host, submitted.groupId, submitted.connectionId);
        } else if (submitted.kind === "hosts") await api.reorderGroupHosts(submitted.groupId, submitted.names);
        else await api.reorderGroups("", submitted.ids);
      } catch (error) {
        failure = formatErr(error);
      }
      // 跨组后的组内顺序由后端决定。这里只取分组，不重载整批主机和图标。
      if (failure !== null || order.kind === "move") {
        let listed: groups.Group[];
        try {
          listed = (await api.listGroups()).sort((a, b) => a.order - b.order);
        } catch (readError) {
          uncertainOrder.current = submitted;
          let result = isRechecking ? "移动结果尚未确认" : "移动已提交";
          if (failure !== null) result = `保存出错：${failure}`;
          throw new Error(`${result}。回读出错：${formatErr(readError)}。请先刷新主机列表`);
        }
        uncertainOrder.current = null;
        setGroups(listed);
        const isSaved = verifyRackOrder(order, listed);
        if (order.kind === "move") {
          if (failure === null && isSaved) return;
          const message = isSaved ? "主机已移动，同步出错" : "主机未移至目标分组";
          throw new Error(failure === null ? message : `${message}：${failure}`);
        }
        throw new Error(`${isSaved ? "新顺序已保存，同步出错" : "排序未保存，已恢复实际顺序"}：${failure}`);
      }
      if (order.kind === "groups" && readSettings().hostHomeRacks === originalRacks) {
        const rank = new Map(order.ids.map((id, index) => [id, index]));
        setGroups(current => current.map(group => ({ ...group, order: rank.get(group.id) ?? group.order }))
          .sort((a, b) => a.order - b.order));
        updateSettings({ hostHomeRacks: order.racks });
      }
    });
    trackOrder(save);
    return save;
  }, [trackOrder]);

  const refresh = useCallback(async () => {
    const request = Symbol();
    activeRefresh.current = request;
    setLoading(true);
    try {
      if (pendingOrder.current) await pendingOrder.current;
      if (activeRefresh.current !== request) return;
      const [nextHosts, listedGroups, icons] = await Promise.all([
        api.listHosts(),
        api.listGroups(),
        api.listHostIcons().catch(() => []),
      ]);
      if (activeRefresh.current !== request) return;
      const order = uncertainOrder.current;
      const nextGroups = order ? listedGroups.sort((a, b) => a.order - b.order) : await alignGroupOrder(listedGroups);
      if (activeRefresh.current !== request) return;
      if (order) {
        if (order.kind === "rename") {
          const ids = nextGroups.map(group => group.id);
          const isRenamed = order.isSaved ? ids.includes(order.name)
            : verifyGroupRename(order.before, nextGroups, order.id, order.name) === "renamed";
          if (order.isSaved && !isRenamed && ids.includes(order.id)) throw new Error("分组列表尚未同步，请重新刷新");
          if (isRenamed) {
            const racks = readSettings().hostHomeRacks.map(rack => ({
              ...rack, groups: rack.groups.map(item => item === order.id ? order.name : item),
            }));
            restoreGroupOrder(ids, racks);
            setNav(current => current.activeGroupId === order.id ? { ...current, activeGroupId: order.name } : current);
          } else restoreGroupOrder(ids);
        } else verifyRackOrder(order, nextGroups);
        uncertainOrder.current = null;
        setRackOrder(null);
      }
      setHosts(nextHosts);
      setGroups(nextGroups);
      const map: Record<string, string> = {};
      for (const icon of icons) {
        if (icon.host && icon.osRelease) map[icon.host] = icon.osRelease;
      }
      setOsRelease(map);
      return { hosts: nextHosts, groups: nextGroups };
    } finally {
      if (activeRefresh.current === request) {
        activeRefresh.current = null;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const off = Events.On("panel-config-imported", () => void refresh());
    return () => off();
  }, [refresh]);

  useEffect(() => {
    localStorage.setItem(NAV_KEY, JSON.stringify(nav));
    localStorage.setItem("1pannel-pinned-hosts", JSON.stringify(nav.pinned));
  }, [nav]);

  const groupName = useCallback(
    (id: string) => {
      if (id === UNGROUPED_ID) return "未分组";
      return groups.find((group) => group.id === id)?.name || id;
    },
    [groups],
  );

  const byName = useMemo(() => new Map(hosts.map(host => [host.name, host])), [hosts]);
  // 切页后仍需完成原连接的传输反馈和超时回读。只有连接版本变更才丢弃结果。
  const currentHosts = useRef(byName);
  useLayoutEffect(() => { currentHosts.current = byName; }, [byName]);
  const isCurrentConnection = useCallback((host: string, connectionId: string) =>
    !!connectionId && currentHosts.current.get(host)?.connectionId === connectionId, []);
  const hostsOf = useCallback(
    (groupId: string) => {
      if (groupId === UNGROUPED_ID) {
        const assigned = new Set(groups.flatMap((group) => group.hosts || []));
        return hosts.filter((host) => !assigned.has(host.name));
      }
      const names = groups.find((group) => group.id === groupId)?.hosts || [];
      // 按分组内 hosts 顺序返回，便于拖拽重排后立刻反映
      return names
        .map((name) => byName.get(name))
        .filter((host): host is sshconfig.HostConfig => !!host);
    },
    [groups, hosts, byName],
  );

  const groupIdOf = useCallback(
    (hostName: string) => {
      const found = groups.find((group) => (group.hosts || []).includes(hostName));
      return found?.id || "";
    },
    [groups],
  );

  const orderedHosts = useMemo(() => {
    const seen = new Set<string>();
    const list: sshconfig.HostConfig[] = [];
    for (const id of [...groups.map((group) => group.id), UNGROUPED_ID]) {
      for (const host of hostsOf(id)) {
        if (seen.has(host.name)) continue;
        seen.add(host.name);
        list.push(host);
      }
    }
    return list;
  }, [groups, hostsOf]);

  const openHostForm = useCallback((target: HostFormRequest) => {
    if (hostFormSaving.current) return;
    // 包括懒加载期间，表单始终使用打开时的主机。列表移除该主机后仍保留禁用的草稿。
    const id = ++nextFormId.current;
    if (target.kind !== "edit") return setHostForm({ ...target, id });
    const host = byName.get(target.name);
    if (host) setHostForm({ kind: "edit", host, id });
  }, [byName]);

  const value = useMemo<SessionValue>(
    () => ({
      ...nav,
      hosts,
      hostsByName: byName,
      isCurrentConnection,
      groups,
      orderedHosts,
      osRelease,
      loading,
      refresh,
      ...(rackOrder && rackOrder !== "unknown" && rackOrder.kind === "rename"
        ? { rackOrder: "unknown" as const, pendingRename: rackOrder }
        : { rackOrder }),
      isOrderLocked: !!rackOrder || loading,
      renameGroup,
      saveRackOrder,
      setWorkspace: (workspace) => patch({ workspace, settingsOpen: false }),
      openSettings: (open = true) =>
        patch(open ? { settingsOpen: true } : { settingsOpen: false }),
      setLocalSection: (localSection) =>
        patch({ localSection, workspace: "local", settingsOpen: false }),
      setNotifySection: (notifySection, eventId) => {
        // 手动切换（包括再次点击当前分区）会取代未完成的定位。
        if (eventId || useAlertFocus.getState().target) {
          useAlertFocus.setState({ target: eventId ? { eventId, isLocatingRow: true } : undefined });
        }
        patch({ notifySection, workspace: "notify", settingsOpen: false });
      },
      setConfigSection: (configSection) =>
        patch({ configSection, workspace: "config", settingsOpen: false }),
      setSettingsSection: (settingsSection) =>
        patch({ settingsSection, settingsOpen: true }),
      goHome: () => {
        setNav((prev) => {
          const next = {
            ...prev,
            workspace: "remote" as const,
            settingsOpen: false,
            homeView: "home" as const,
            activeHost: "",
          };
          writeMainFromNav(next);
          return next;
        });
      },
      openGroup: (activeGroupId) => {
        setNav((prev) => {
          const next = {
            ...prev,
            workspace: "remote" as const,
            settingsOpen: false,
            homeView: "group" as const,
            activeGroupId,
            activeHost: "",
          };
          writeMainFromNav(next);
          return next;
        });
      },
      openHost: (name, tool) => {
        const hostName = name.trim();
        if (!hostName) return;
        // 低优先级切换：应用/日志等重页挂载时不堵死侧栏与标签点击
        startTransition(() => {
          setNav((prev) => {
            const next = openHostNav(prev, hostName, tool);
            writeMainFromNav(next);
            return next;
          });
        });
      },
      reorderOpenedHosts: (orderedNames) => {
        setNav((prev) => {
          const byName = new Map(prev.openedHosts.map((item) => [item.name, item]));
          const openedHosts: OpenedHost[] = [];
          for (const name of orderedNames) {
            const item = byName.get(name);
            if (item) openedHosts.push(item);
          }
          for (const item of prev.openedHosts) {
            if (!openedHosts.some((row) => row.name === item.name)) openedHosts.push(item);
          }
          const next = { ...prev, openedHosts };
          writeMainFromNav(next);
          return next;
        });
      },
      closeHost: (name) => {
        const hostName = name.trim();
        if (!hostName) return;
        if (!hostFormSaving.current) {
          setHostForm(current => current?.kind === "edit" && current.host.name === hostName ? null : current);
        }
        setNav((prev) => {
          const openedHosts = prev.openedHosts.filter((item) => item.name !== hostName);
          const closingActive = prev.activeHost === hostName;
          const next = {
            ...prev,
            openedHosts,
            ...(closingActive
              ? {
                  activeHost: "",
                  homeView: "home" as const,
                  workspace: "remote" as const,
                  settingsOpen: false,
                }
              : {}),
          };
          writeMainFromNav(next);
          return next;
        });
      },
      setTool: (activeTool) => {
        // 与 openHost 相同：切到应用/进程等重页时不堵死通栏与侧栏
        startTransition(() => {
          setNav((prev) => {
            const openedHosts = prev.activeHost
              ? prev.openedHosts.map((item) =>
                  item.name === prev.activeHost ? { ...item, tool: activeTool } : item,
                )
              : prev.openedHosts;
            const next = { ...prev, activeTool, openedHosts };
            writeMainFromNav(next);
            return next;
          });
        });
      },
      togglePin: (name) =>
        patch({
          pinned: nav.pinned.includes(name)
            ? nav.pinned.filter((item) => item !== name)
            : [...nav.pinned, name],
        }),
      reorderPinned: (orderedNames) => {
        const allowed = new Set(nav.pinned);
        const next = orderedNames.filter((name) => allowed.has(name));
        for (const name of nav.pinned) {
          if (!next.includes(name)) next.push(name);
        }
        patch({ pinned: next });
      },
      groupName,
      hostsOf,
      groupIdOf,
      hostForm,
      hostFormSaving,
      openHostForm,
      closeHostForm: () => setHostForm(current => current?.id === hostForm?.id ? null : current),
      renameHostRefs: (oldName, newName) => {
        if (!oldName || !newName || oldName === newName) return;
        // 主机已改名。即使后续读取分组失败，抽屉和各工作区也必须引用同一份主机。
        setHosts(current => current.map(host => host.name === oldName ? { ...host, name: newName } : host));
        setGroups(current => current.map(group => group.hosts?.includes(oldName)
          ? { ...group, hosts: group.hosts.map(name => name === oldName ? newName : name) }
          : group));
        setOsRelease(current => {
          if (!Object.prototype.hasOwnProperty.call(current, oldName)) return current;
          const { [oldName]: release, ...rest } = current;
          return { ...rest, [newName]: release };
        });
        setNav((prev) => {
          let activeHost = prev.activeHost;
          if (activeHost === oldName) {
            activeHost = newName;
          }
          const openedHosts = prev.openedHosts.map((item) =>
            item.name === oldName ? { ...item, name: newName } : item,
          );
          const pinned = prev.pinned.map((name) => (name === oldName ? newName : name));
          const next = { ...prev, activeHost, openedHosts, pinned };
          writeMainFromNav(next);
          return next;
        });
      },
    }),
    [
      groupIdOf,
      groupName,
      groups,
      hosts,
      byName,
      isCurrentConnection,
      hostsOf,
      orderedHosts,
      loading,
      nav,
      osRelease,
      patch,
      refresh,
      rackOrder,
      renameGroup,
      saveRackOrder,
      hostForm,
      openHostForm,
    ],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession 必须在 SessionProvider 内使用");
  return value;
}

// 同名主机换连接时，旧弹窗与选区随工作区销毁。迟到的结果只属于发起操作的连接。
export function useHostTarget(host: string) {
  const { hostsByName, isCurrentConnection } = useSession();
  const connectionId = hostsByName.get(host)?.connectionId ?? "";
  const latest = useRef({ host, connectionId });
  const flash = useFlashMessage();
  useLayoutEffect(() => {
    const previous = latest.current;
    if (previous.host === host && previous.connectionId && previous.connectionId !== connectionId) {
      flash.showError(CONNECTION_CHANGED);
    }
    latest.current = { host, connectionId };
  }, [host, connectionId, flash]);
  return { host, connectionId, isCurrent: () => isCurrentConnection(host, connectionId) };
}
