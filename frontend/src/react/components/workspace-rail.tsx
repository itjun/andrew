/**
 * WorkspaceRail — 二级标签栏：当前一级模块的分区 / 已打开主机与分组。
 */

import { Button } from "@/react/components/ui/button";
import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { Folder, Server, type LucideIcon } from "lucide-react";
import { api } from "@/api";
import { HostContextMenu, type HostContextMenuState } from "@/react/components/host-context-menu";
import { hostSidebarLamp } from "@/react/components/workbench/host-summary";
import { SettingsNavigation } from "@/react/components/settings-navigation";
import { RailSelection } from "./rail-selection";
import { NotifyNavigation } from "@/react/components/notify/navigation";
import { alertDialog } from "@/react/components/ui/confirm-dialog";
import { CONFIG_SECTIONS } from "@/react/lib/config-model";
import { WORKSPACE_DESIGNS } from "@/react/lib/workspace-design";
import { cn } from "@/react/lib/utils";
import {
  UNGROUPED_ID,
  useSession,
  type SpeedtestSection,
} from "@/react/state/session";
import { readSettings } from "@/react/state/settings";
import { useSidebar } from "@/react/state/sidebar";
import { LOCAL_SECTIONS } from "@/react/lib/local-sections";
import { useHostCards } from "@/react/lib/use-host-cards";
import { clampContextMenuPos } from "@/utils/contextMenuPos";
import type { HostCardEntry } from "@/utils/hostCardPoller";
import {
  buildRailGroups,
  railOrderOf,
  reorderRailGroups,
  resolveRailDrop,
  type RailDrop,
} from "@/utils/railGroups";

const RAIL_ORDER_KEY = "1pannel-rail-order";
const VISITED_GROUPS_KEY = "1pannel-visited-groups";
const RAIL_ENTRY_MIME = "application/x-rail-entry";

const SPEEDTEST_SECTIONS: { id: SpeedtestSection; label: string }[] = [
  { id: "pair", label: "两机测速" },
  { id: "group", label: "分组测速" },
  { id: "history", label: "历史记录" },
];

type GroupMenu = { id: string; x: number; y: number };

function loadStringList(key: string): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter((x): x is string => typeof x === "string" && !!x);
  } catch {
    return [];
  }
}

function saveStringList(key: string, list: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

export function WorkspaceRail() {
  const session = useSession();
  const { width: sidebarWidth } = useSidebar();
  const [visitedGroupIds, setVisitedGroupIds] = useState(() =>
    loadStringList(VISITED_GROUPS_KEY),
  );
  const [railOrder, setRailOrder] = useState(() => loadStringList(RAIL_ORDER_KEY));
  const [selectedHostNames, setSelectedHostNames] = useState<string[]>([]);
  const hostAnchorRef = useRef("");
  const suppressHostClickRef = useRef(false);

  const [hostMenu, setHostMenu] = useState<HostContextMenuState | null>(null);
  const [groupMenu, setGroupMenu] = useState<GroupMenu | null>(null);

  const [railDragKey, setRailDragKey] = useState("");
  const [railDrop, setRailDrop] = useState<RailDrop | null>(null);
  // 会话行的悬停由 JS 记录单一行：WebKit 拖放结束后不刷新 :hover，拖过的行会残留高亮
  const [hoverKey, setHoverKey] = useState("");
  const isHostList = !session.settingsOpen && session.workspace === "remote";
  const openedHostNames = session.openedHosts.map((host) => host.name);
  const hostCards = useHostCards(isHostList ? openedHostNames : [], isHostList ? openedHostNames : []);

  // 打开过的分组记入侧栏（本组件本地持久化）
  useEffect(() => {
    if (session.settingsOpen) return;
    if (session.workspace !== "remote") return;
    if (session.homeView !== "group") return;
    const id = (session.activeGroupId || "").trim();
    if (!id) return;
    setVisitedGroupIds((prev) => {
      if (prev.includes(id)) return prev;
      const next = [...prev, id];
      saveStringList(VISITED_GROUPS_KEY, next);
      return next;
    });
  }, [
    session.activeGroupId,
    session.homeView,
    session.settingsOpen,
    session.workspace,
  ]);

  // 已关闭的主机从多选里剔除
  useEffect(() => {
    const names = new Set(session.openedHosts.map((h) => h.name));
    setSelectedHostNames((prev) => prev.filter((n) => names.has(n)));
  }, [session.openedHosts]);

  // 从首页 / 分组页等侧栏以外的入口切换当前主机时，旧多选不含新主机，重置为只选当前主机，
  // 否则上一台主机残留 selected 浅底，与新主机 active 叠出双高亮
  useEffect(() => {
    const host = session.activeHost;
    if (!host) return;
    setSelectedHostNames((prev) => {
      if (prev.includes(host)) return prev;
      hostAnchorRef.current = host;
      return [host];
    });
  }, [session.activeHost]);

  // 离开主机会话时清除旧选择，之后仍可在列表内重新多选。
  useEffect(() => {
    if (session.activeHost) return;
    setSelectedHostNames((prev) => (prev.length === 0 ? prev : []));
    hostAnchorRef.current = "";
  }, [session.activeGroupId, session.activeHost, session.homeView]);

  function closeGroupTab(id: string) {
    const gid = id.trim();
    if (!gid) return;
    setVisitedGroupIds((prev) => {
      const next = prev.filter((x) => x !== gid);
      saveStringList(VISITED_GROUPS_KEY, next);
      return next;
    });
    if (
      session.homeView === "group" &&
      session.activeGroupId === gid &&
      !session.activeHost
    ) {
      session.goHome();
    }
  }

  const railItems = buildRailGroups({
    openedHosts: session.openedHosts.map((host) => host.name),
    visitedGroupIds,
    railOrder,
    groupIdOf: session.groupIdOf,
    ungroupedId: UNGROUPED_ID,
  });
  const visibleHostNames = railItems.flatMap((item) => item.kind === "group" ? item.hosts : [item.name]);

  function moveRailEntry(sourceKey: string, drop: RailDrop) {
    const next = reorderRailGroups(railItems, sourceKey, drop);
    if (!next) return;
    const keys = railOrderOf(next);
    setRailOrder(keys);
    saveStringList(RAIL_ORDER_KEY, keys);
    // 主机顺序同步进 session（分组顺序只存在本组件）
    const hostNames = next.flatMap((item) => item.kind === "group" ? item.hosts : [item.name]);
    if (hostNames.length > 0) session.reorderOpenedHosts(hostNames);
  }

  function startRailDrag(event: DragEvent<HTMLButtonElement>, key: string) {
    suppressHostClickRef.current = true;
    setHoverKey("");
    setRailDrop(null);
    setRailDragKey(key);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(RAIL_ENTRY_MIME, key);
    event.dataTransfer.setData("text/plain", key);
    if (railItems.some((item) => item.kind === "group" && item.key === key)) {
      const block = event.currentTarget.closest<HTMLElement>("[data-rail-group]");
      if (block) {
        const rect = block.getBoundingClientRect();
        event.dataTransfer.setDragImage(block, event.clientX - rect.left, event.clientY - rect.top);
      }
    }
  }

  function dropAt(event: DragEvent<HTMLButtonElement>, targetKey: string, sourceKey: string) {
    const sourceIsTopLevel = railItems.some((item) =>
      (item.kind === "group" && item.key === sourceKey) || (item.kind === "host" && item.name === sourceKey),
    );
    const block = event.currentTarget.closest<HTMLElement>("[data-rail-group]");
    const target = sourceIsTopLevel && block ? block : event.currentTarget;
    const rect = target.getBoundingClientRect();
    return resolveRailDrop(railItems, sourceKey, targetKey, event.clientY < rect.top + rect.height / 2);
  }

  function overRailEntry(event: DragEvent<HTMLButtonElement>, key: string) {
    if (!Array.from(event.dataTransfer.types).includes(RAIL_ENTRY_MIME)) return;
    const drop = dropAt(event, key, railDragKey);
    setRailDrop(drop);
    if (!drop) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  }

  function dropRailEntry(event: DragEvent<HTMLButtonElement>, key: string) {
    if (!Array.from(event.dataTransfer.types).includes(RAIL_ENTRY_MIME)) return;
    event.preventDefault();
    const source = event.dataTransfer.getData(RAIL_ENTRY_MIME) || railDragKey;
    const drop = dropAt(event, key, source);
    setRailDrop(null);
    if (drop) moveRailEntry(source, drop);
  }

  function endRailDrag() {
    setHoverKey("");
    setRailDragKey("");
    setRailDrop(null);
    window.setTimeout(() => {
      suppressHostClickRef.current = false;
    }, 0);
  }

  /** 右键主机行：只弹主机操作菜单，不切换主机、不改多选。行在多选里就作用于整个多选。 */
  function openHostMenu(name: string, x: number, y: number) {
    let hosts = [name];
    if (selectedHostNames.length >= 2 && selectedHostNames.includes(name)) {
      hosts = visibleHostNames.filter((name) => selectedHostNames.includes(name));
    }
    setHostMenu({ host: name, hosts, x, y });
  }

  function clearHostSelection() {
    setSelectedHostNames([]);
    hostAnchorRef.current = "";
  }

  const listKind = session.settingsOpen
    ? "settings"
    : session.workspace === "remote"
      ? "hosts"
      : session.workspace;
  const selection = {
    hosts: session.activeHost ? `host:${session.activeHost}` : `${session.homeView}:${session.activeGroupId}`,
    local: session.localSection,
    notify: session.notifySection,
    config: session.configSection,
    settings: session.settingsSection,
    speedtest: session.speedtestSection,
  }[listKind];

  function hostRow(name: string, indented: boolean) {
    return (
      <RailSessionRow
        key={name}
        entryKey={name}
        onActivate={() => {
          setHostMenu(null);
          setSelectedHostNames([name]);
          hostAnchorRef.current = name;
          session.openHost(name);
        }}
        label={name}
        leading={<HostRailLamp entry={hostCards.entries[name]} now={hostCards.now} hostName={name} />}
        indented={indented}
        active={session.activeHost === name}
        selected={selectedHostNames.includes(name)}
        hovered={hoverKey === name || hostMenu?.host === name}
        onHoverChange={setHoverKey}
        dragging={railDragKey === name}
        dropEdge={railDrop?.key === name ? (railDrop.before ? "before" : "after") : null}
        onPointerDown={(e) => {
          if (e.button !== 0 || suppressHostClickRef.current) return;
          if (e.metaKey || e.ctrlKey) {
            e.preventDefault();
            setSelectedHostNames((prev) => {
              const next = new Set(prev);
              if (next.has(name)) next.delete(name);
              else next.add(name);
              return [...next];
            });
            hostAnchorRef.current = name;
            return;
          }
          if (e.shiftKey && hostAnchorRef.current) {
            e.preventDefault();
            const from = visibleHostNames.indexOf(hostAnchorRef.current);
            const to = visibleHostNames.indexOf(name);
            if (from < 0 || to < 0) return;
            const lo = Math.min(from, to);
            const hi = Math.max(from, to);
            setSelectedHostNames(visibleHostNames.slice(lo, hi + 1));
            return;
          }
          setHostMenu(null);
          setSelectedHostNames([name]);
          hostAnchorRef.current = name;
          session.openHost(name);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          openHostMenu(name, e.clientX, e.clientY);
        }}
        onDragStart={(e) => startRailDrag(e, name)}
        onDragOver={(e) => overRailEntry(e, name)}
        onDrop={(e) => dropRailEntry(e, name)}
        onDragEnd={endRailDrag}
      />
    );
  }

  return (
      <aside
        className="glass-chrome flex shrink-0 flex-col pb-2.5"
        style={{ width: sidebarWidth, minWidth: sidebarWidth }}
        aria-label="二级导航"
      >
      <div className="workspace-rail-heading drag-region flex h-10 min-h-10 max-h-10 shrink-0 items-center px-4 text-ink">
        <h2 className="m-0 text-base leading-6 font-semibold">{WORKSPACE_DESIGNS[session.settingsOpen ? "settings" : session.workspace].title}</h2>
      </div>
      <div
        key={listKind}
        className="motion-fade-in relative isolate flex min-h-0 flex-1 flex-col overflow-auto"
        onContextMenu={(e) => {
          if (listKind !== "hosts") return;
          if ((e.target as HTMLElement).closest("button")) return;
          e.preventDefault();
          setSelectedHostNames([]);
          hostAnchorRef.current = "";
        }}
      >
        <RailSelection selection={selection} />
        {listKind === "notify" ? <NotifyNavigation /> : null}

        {listKind === "local"
          ? LOCAL_SECTIONS.map((item) => (
              <RailNavButton
                key={item.id}
                label={item.label}
                active={session.localSection === item.id}
                onClick={() => session.setLocalSection(item.id)}
              />
            ))
          : null}

        {listKind === "settings" ? <SettingsNavigation /> : null}

        {listKind === "config"
          ? CONFIG_SECTIONS.map((item) => (
              <RailNavButton
                key={item.id}
                label={item.label}
                active={session.configSection === item.id}
                onClick={() => session.setConfigSection(item.id)}
              />
            ))
          : null}

        {listKind === "speedtest"
          ? SPEEDTEST_SECTIONS.map((item) => (
              <RailNavButton
                key={item.id}
                label={item.label}
                active={session.speedtestSection === item.id}
                onClick={() => session.setSpeedtestSection(item.id)}
              />
            ))
          : null}

        {listKind === "hosts" ? (
          <>
            <RailNavButton
              label="全部主机"
              icon={Server}
              active={
                session.workspace === "remote" &&
                !session.activeHost &&
                session.homeView === "home"
              }
              onClick={() => {
                clearHostSelection();
                session.goHome();
              }}
            />
            {railItems.length > 0 ? <div className="h-2 shrink-0" /> : null}
            {railItems.map((item) => {
              if (item.kind === "host") return hostRow(item.name, false);
              return (
              <div
                key={item.key}
                data-rail-group={item.key}
                className={cn(
                  "relative flex shrink-0 flex-col",
                  railDragKey === item.key && "opacity-40",
                )}
              >
                <RailSessionRow
                  entryKey={item.key}
                  onActivate={() => { clearHostSelection(); session.openGroup(item.id); }}
                  label={session.groupName(item.id) || item.id}
                  icon={Folder}
                  active={
                    !session.settingsOpen &&
                    session.homeView === "group" &&
                    !session.activeHost &&
                    session.activeGroupId === item.id
                  }
                  selected={false}
                  hovered={hoverKey === item.key}
                  onHoverChange={setHoverKey}
                  dragging={false}
                  dropEdge={null}
                  onPointerDown={(e) => {
                    if (e.button !== 0 || suppressHostClickRef.current) return;
                    clearHostSelection();
                    session.openGroup(item.id);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    const pos = clampContextMenuPos(e.clientX, e.clientY, 180, 96);
                    setGroupMenu({ id: item.id, x: pos.x, y: pos.y });
                  }}
                  onDragStart={(e) => startRailDrag(e, item.key)}
                  onDragOver={(e) => overRailEntry(e, item.key)}
                  onDrop={(e) => dropRailEntry(e, item.key)}
                  onDragEnd={endRailDrag}
                />
                {item.hosts.map((name) => hostRow(name, true))}
                {railDrop?.key === item.key ? (
                  <span
                    className={cn(
                      "pointer-events-none absolute inset-x-0 h-[3px] bg-accent",
                      railDrop.before ? "top-0" : "bottom-0",
                    )}
                  />
                ) : null}
              </div>
              );
            })}
          </>
        ) : null}
      </div>

      <HostContextMenu
        menu={hostMenu}
        pinned={session.pinned}
        onClose={() => setHostMenu(null)}
        onOpenInTerminal={(hosts) => {
          clearHostSelection();
          void api
            .openHostsInTerminal(hosts, readSettings().terminalOpenMode, readSettings().terminalApp)
            .catch((err) => {
              void alertDialog({
                theme: "danger",
                title: "终端打开失败",
                body: err instanceof Error ? err.message : String(err),
              });
            });
        }}
        onTogglePin={(host) => session.togglePin(host)}
        onEdit={(name) => session.setEditingHost(name)}
        onDisconnect={(hosts) => {
          for (const name of hosts) session.closeHost(name);
          clearHostSelection();
        }}
      />

      {groupMenu ? (
        <CtxMenu x={groupMenu.x} y={groupMenu.y} onClose={() => setGroupMenu(null)}>
          <CtxItem
            label="关闭分组页"
            onClick={() => {
              const id = groupMenu.id;
              setGroupMenu(null);
              closeGroupTab(id);
            }}
          />
        </CtxMenu>
      ) : null}
    </aside>
  );
}

function RailNavButton({
  label,
  icon: Icon,
  active,
  onClick,
}: {
  label: string;
  icon?: LucideIcon;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <Button variant="row"
      className={cn(
        "rail-item relative mx-2 h-11 min-h-11 w-[calc(100%-16px)] shrink-0 gap-2 rounded-panel px-3",
        active ? "rail-item-active" : "text-muted",
      )}
      aria-current={active ? "page" : undefined}
      onClick={onClick}
    >
      {Icon ? <Icon size={20} strokeWidth={1.5} aria-hidden className="shrink-0" /> : null}
      <span className="truncate">{label}</span>
    </Button>
  );
}

function HostRailLamp({ entry, now, hostName }: { entry?: HostCardEntry; now: number; hostName?: string }) {
  const status = hostSidebarLamp(entry, now, hostName);
  return (
    <span
      className="rail-host-lamp inline-grid size-5 shrink-0 place-items-center before:size-2 before:rounded-full before:bg-muted data-[tone=ok]:before:bg-(--meter-ok) data-[tone=warn]:before:bg-(--meter-warn) data-[tone=danger]:before:bg-(--meter-danger)"
      data-tone={status.tone}
      data-tip={status.text}
      role="img"
      aria-label={status.text}
    />
  );
}

function RailSessionRow({
  entryKey,
  label,
  icon: Icon,
  leading,
  prefix,
  indented = false,
  active,
  selected,
  hovered,
  onHoverChange,
  dragging,
  dropEdge,
  onPointerDown,
  onActivate,
  onContextMenu,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: {
  entryKey: string;
  label: string;
  icon?: LucideIcon;
  leading?: ReactNode;
  prefix?: string;
  indented?: boolean;
  active: boolean;
  selected: boolean;
  hovered: boolean;
  onHoverChange: (key: string) => void;
  dragging: boolean;
  dropEdge: "before" | "after" | null;
  onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onActivate: () => void;
  onContextMenu: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  onDragStart: (event: DragEvent<HTMLButtonElement>) => void;
  onDragOver: (event: DragEvent<HTMLButtonElement>) => void;
  onDrop: (event: DragEvent<HTMLButtonElement>) => void;
  onDragEnd: () => void;
}) {
  return (
    <Button variant="row"
      draggable
      data-rail-key={entryKey}
      aria-current={active ? "page" : undefined}
      aria-pressed={selected}
      data-hovered={hovered || undefined}
      onPointerMove={() => onHoverChange(entryKey)}
      onPointerLeave={() => onHoverChange("")}
      onClick={event => { if (event.detail === 0) onActivate(); }}
      className={cn(
        "rail-item relative mx-2 h-11 min-h-11 w-[calc(100%-16px)] shrink-0 cursor-grab gap-2 truncate rounded-panel pr-3 select-none active:cursor-grabbing",
        indented ? "pl-10" : "pl-3",
        active ? "rail-item-active" : "text-muted",
        dragging && "opacity-40",
      )}
      onPointerDown={onPointerDown}
      onContextMenu={onContextMenu}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
    >
      {dropEdge === "before" ? (
        <span className="pointer-events-none absolute inset-x-0 top-0 h-[3px] bg-accent" />
      ) : null}
      {leading ?? (Icon ? <Icon size={20} strokeWidth={1.5} aria-hidden className="shrink-0" /> : null)}
      {prefix ? <span className="shrink-0 text-xs opacity-70">{prefix}</span> : null}
      <span className="truncate">{label}</span>
      {dropEdge === "after" ? (
        <span className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-accent" />
      ) : null}
    </Button>
  );
}

function CtxMenu({
  x,
  y,
  onClose,
  children,
}: {
  x: number;
  y: number;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const pos = clampContextMenuPos(x, y, rect.width, rect.height);
    ref.current.style.left = `${pos.x}px`;
    ref.current.style.top = `${pos.y}px`;
  }, [x, y]);

  return (
    <>
      <div
        className="fixed inset-0 z-[60]"
        onMouseDown={onClose}
        onContextMenu={(e) => {
          e.preventDefault();
          onClose();
        }}
      />
      <div
        ref={ref}
        className="motion-menu-panel fixed z-[61] min-w-[180px] rounded-panel border border-line bg-surface py-1 text-sm text-ink"
        data-open="true"
        style={{ left: x, top: y }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </>
  );
}

function CtxItem({
  label,
  danger,
  onClick,
}: {
  label: string;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <Button variant={danger ? "menu-danger" : "menu"}
      className="h-auto py-2"
      onClick={onClick}
    >
      {label}
    </Button>
  );
}
