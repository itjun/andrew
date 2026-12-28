import { DndContext, DragOverlay, PointerSensor, useDraggable, useSensor, useSensors, type Modifier, type PointerSensorProps } from "@dnd-kit/core";
import { arrayMove } from "@dnd-kit/sortable";
import { Slot } from "@radix-ui/react-slot";
import { createPortal, flushSync } from "react-dom";
import { Card } from "@/react/components/ui/card";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { ActionMenu, MenuItem, menuNavigation } from "@/react/components/ui/action-menu";
import { CancelDragOnBlur } from "@/react/components/ui/cancel-drag-on-blur";
import { submitOnce, useIsSubmitting } from "@/react/lib/submit-once";
import { Label } from "@/react/components/ui/label";
import { Input } from "@/react/components/ui/input";
import {
  lazy,
  startTransition,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { Pencil, Plus, Search, X } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { agentLatestQuery, CONNECTION_CHANGED } from "@/react/lib/host-queries";
import { api, type sshconfig } from "@/api";
import {
  moveGroupInRacks,
  reconcileHostRacks,
  PINNED_RACK,
  UNGROUPED_RACK,
  type HostRack,
  type RackDropMark,
} from "@/utils/hostRacks";
import { captureHostRackRefresh } from "@/react/lib/host-rack-reveal";
import { useHostRackMotion } from "@/react/lib/use-host-rack-motion";
import { useHostRackColumns } from "@/react/lib/use-host-rack-columns";
import { hostRackGroupColumns } from "@/utils/hostRackLayout";
import { HostCardContent, hostCardVariants } from "@/react/components/host-card";
import { HostRackGrid, HOST_GRID_THRESHOLD } from "@/react/components/host-rack-grid";
import { HostScrollHint } from "@/react/components/host-scroll-hint";
import { HostSshConfigNotice } from "@/react/components/host-ssh-config-notice";
import { useHostCards } from "@/react/lib/use-host-cards";
import { hostCardSurfaceState, summarizeHostAgents, summarizeHostCards, type HostCardHighlight } from "@/utils/hostCardModel";
import { AgentCheckDialog, AgentFleetCheckButton } from "@/react/components/agent-check-dialog";
import { hostSetupDialogQuery, openHostSetup } from "@/react/components/host-setup";
import { Button } from "@/react/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from "@/react/components/ui/dialog";
import { ConfirmDialog } from "@/react/components/ui/confirm-dialog";
import { Notice } from "@/react/components/page";
import { isPrimaryModifier, shortcutLabel } from "@/react/lib/platform";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { updateSettings, useSettings } from "@/react/state/settings";
import { UNGROUPED_ID, useSession } from "@/react/state/session";
import { useRegisterPageRefresh } from "@/react/state/page-refresh";
import { copyWithFeedback } from "@/react/lib/use-copy-feedback";
import { formatErr } from "@/utils/format";

const HostRenameDialog = lazy(() => import("@/react/components/host-rename-dialog"));
const GroupSettingsDialog = lazy(() => import("@/react/components/group-settings-dialog")
  .then(module => ({ default: module.GroupSettingsDialog })));

type RackEditor = { kind: "host"; name: string; connectionId: string } | { kind: "group"; id: string; name: string };

const PINNED_SECTION = "pinned";

type HostHomePageProps = {
  /** 打开新建主机表单；groupId 空字符串表示未分组 / 不预选。 */
  onCreateHost: (groupId?: string) => void;
  onCreateGroup: () => void;
};

type HostMenuState = {
  host: string;
  connectionId: string;
  x: number;
  y: number;
};

type GroupMenuState = {
  id: string;
  name: string;
  x: number;
  y: number;
};

type DeleteTarget =
  | { kind: "hosts"; names: string[]; connections: Map<string, string> }
  | { kind: "group"; id: string; name: string; detail: string; revision: string };

type BlankMenuState = { x: number; y: number };

type RackItem = { name: string; sectionId: string } & ({ kind: "host"; connectionId: string } | { kind: "group" });
type RackTarget = RackDropMark
  | { kind: "sortHost"; sectionId: string; target: string; after: boolean }
  | { kind: "moveHost"; sectionId: string };

class RackPointerSensor extends PointerSensor {
  constructor(props: PointerSensorProps) {
    const isGroup = props.activeNode.data.current?.kind === "group";
    super({
      ...props,
      options: { activationConstraint: { distance: isGroup ? 4 : 6 } },
      onStart(point) {
        // 指针移出卡片后仍能读到松手位置，快速拖放时以该位置为准。
        props.activeNode.node.current?.setPointerCapture((props.event as PointerEvent).pointerId);
        // 移动和松手可能在同一帧到达。先让 dnd kit 记录 active，避免漏掉这次松手。
        flushSync(() => props.onStart(point));
      },
    });
  }
}

function RackHandle({ item, disabled, children }: { item: RackItem; disabled?: boolean; children: ReactNode }) {
  const { setNodeRef, listeners, attributes } = useDraggable({
    id: JSON.stringify([item.kind, item.sectionId, item.name]), data: item, disabled,
  });
  return (
    <Slot ref={setNodeRef} aria-describedby={disabled ? undefined : attributes["aria-describedby"]}
      onPointerDown={(event) => {
        if (item.kind === "host" && (isAdditiveSelect(event) || event.shiftKey)) return;
        listeners?.onPointerDown(event);
      }}>
      {children}
    </Slot>
  );
}

type Section = {
  id: string;
  name: string;
  isPinned: boolean;
  hosts: sshconfig.HostConfig[];
};

function isAdditiveSelect(event: {
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
}) {
  if (event.shiftKey) return false;
  return isPrimaryModifier(event);
}

const rackMenuClass = "[&_button]:h-auto [&_button]:py-2";

export function HostHomePage({ onCreateHost, onCreateGroup }: HostHomePageProps) {
  const session = useSession();
  const queryClient = useQueryClient();
  const [isRefreshing, setIsRefreshing] = useState(false);
  const refreshTransition = useRef<ReturnType<typeof captureHostRackRefresh> | null>(null);
  useEffect(() => () => refreshTransition.current?.dispose(), []);
  useRegisterPageRefresh(async () => {
    refreshTransition.current?.dispose();
    const transition = rackRef.current && scrollRef.current
      ? captureHostRackRefresh(rackRef.current, scrollRef.current) : null;
    refreshTransition.current = transition;
    setIsRefreshing(true);
    try {
      await Promise.all([
        session.refresh(),
        queryClient.refetchQueries({ type: "active" }, { throwOnError: true }),
      ]);
      transition?.play();
      return true;
    } catch (error) {
      transition?.dispose();
      throw error;
    } finally {
      setIsRefreshing(false);
    }
  }, isRefreshing);
  const settings = useSettings(({ hostHomeRacks, terminalOpenMode, terminalApp }) =>
    ({ hostHomeRacks, terminalOpenMode, terminalApp }));
  const editHost = useCallback((name: string) => session.openHostForm({ kind: "edit", name }), [session.openHostForm]);
  const [visibleHosts, setVisibleHosts] = useState<string[]>([]);
  const allNames = useMemo(() => [...session.hostsByName.keys()], [session.hostsByName]);
  const latestAgentVersion = useQuery(agentLatestQuery);
  const hostCards = useHostCards(allNames, visibleHosts, session.hostsByName, latestAgentVersion.data);
  const latestVersion = latestAgentVersion.data?.trim().replace(/^v/, "");
  const searchRef = useRef<HTMLInputElement>(null);
  const suppressClick = useRef(false);
  const rackRef = useRef<HTMLDivElement>(null);
  const rackColumns = useHostRackColumns(rackRef);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sensors = useSensors(useSensor(RackPointerSensor));
  const pointer = useRef({ x: 0, y: 0 });
  const [dragItem, setDragItem] = useState<RackItem | null>(null);
  const [target, setTarget] = useState<RackTarget | null>(null);
  const isDraggingHost = dragItem?.kind === "host";
  const draggingGroupId = dragItem?.kind === "group" ? dragItem.sectionId : null;
  const insertMark = target?.kind === "sortHost" ? target : null;
  const dropTargetId = target?.kind === "moveHost" ? target.sectionId : null;
  const groupInsert = target?.kind === "block" || target?.kind === "newRow" || target?.kind === "rack" ? target : null;

  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState<HostCardHighlight | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [selectionSection, setSelectionSection] = useState<string | null>(null);
  const [preferredGroupId, setPreferredGroupId] = useState<string>("");
  const [hostMenu, setHostMenu] = useState<HostMenuState | null>(null);
  const [groupMenu, setGroupMenu] = useState<GroupMenuState | null>(null);
  const [blankMenu, setBlankMenu] = useState<BlankMenuState | null>(null);
  const createButton = useRef<HTMLButtonElement>(null);
  const [isCreateMenuOpen, setCreateMenuOpen] = useState(false);

  const groupPreview = useRef<{ id: string } | null>(null);
  const deleteLock = useRef(false);
  const [deleteTarget, setDeleteTarget] = useState<(DeleteTarget & { recheck?: string }) | null>(null);
  const deleteKeys = deleteTarget?.kind === "group"
    ? ["group:" + deleteTarget.id]
    : (deleteTarget?.names ?? []).map(name => "host:" + name);
  const isDeleting = useIsSubmitting(deleteKeys);
  const [deleteError, setDeleteError] = useState("");
  const [editor, setEditor] = useState<RackEditor | null>(null);
  const loadedEditors = useRef({ host: false, group: false });
  const [rackSettings, setRackSettings] = useState<{ id: string; name: string } | null>(null);
  const [checkHost, setCheckHost] = useState("");
  const flash = useFlashMessage();
  const { showToast, showError } = flash;

  const keyword = query.trim().toLowerCase();

  const migrateGroups = useMemo(
    () => [...session.groups].sort((a, b) => a.order - b.order),
    [session.groups],
  );
  const sections = useMemo(() => {
    const pinnedHosts = session.pinned
      .map(name => session.hostsByName.get(name))
      .filter((host): host is sshconfig.HostConfig => !!host);
    const list: Section[] = [
      { id: PINNED_SECTION, name: "置顶", isPinned: true, hosts: pinnedHosts },
      ...migrateGroups.map((group) => ({
        id: group.id,
        name: group.name,
        isPinned: false,
        hosts: session.hostsOf(group.id),
      })),
      {
        id: UNGROUPED_ID,
        name: "未分组",
        isPinned: false,
        hosts: session.hostsOf(UNGROUPED_ID),
      },
    ];
    if (!keyword) {
      return list.filter((section) => {
        if (section.hosts.length > 0) return true;
        if (section.id === PINNED_SECTION) return false;
        // 空的「未分组」只在拖拽中作为移出分组的落点出现
        if (section.id === UNGROUPED_ID) return isDraggingHost;
        return true;
      });
    }
    return list
      .map((section) => ({
        ...section,
        hosts: section.hosts.filter((host) =>
          `${host.name} ${host.hostName} ${host.user}`.toLowerCase().includes(keyword),
        ),
      }))
      .filter((section) => {
        if (section.hosts.length > 0) return true;
        return section.id === UNGROUPED_ID && isDraggingHost;
      });
  }, [keyword, migrateGroups, session.hostsOf, session.hostsByName, session.pinned, isDraggingHost]);

  // 移动插入线不改变采样、筛选和阈值，避免在每个落点重新汇总整批主机。
  const sectionStatus = useMemo(() => new Map(sections.map(section => [
    section.id, summarizeHostCards(section.hosts.map(host => host.name), hostCards),
  ])), [sections, hostCards]);
  const fleetNames = useMemo(() => {
    if (!keyword) return allNames;
    return [...new Set(sections.filter(section => !section.isPinned).flatMap(section => section.hosts.map(host => host.name)))];
  }, [keyword, sections, allNames]);
  // 保留跨搜索的选择，但所有批量操作只取当前筛选结果。虚拟列表未挂载的匹配项也要算上。
  const menuHosts = useMemo(() => {
    if (!hostMenu || session.hostsByName.get(hostMenu.host)?.connectionId !== hostMenu.connectionId) return [];
    const matches = new Set(fleetNames);
    return matches.has(hostMenu.host) ? selected.filter(name => matches.has(name)) : [];
  }, [hostMenu, selected, fleetNames, session.hostsByName]);
  const isSingleHostMenu = menuHosts.length === 1;
  useEffect(() => {
    if (isSingleHostMenu) void queryClient.prefetchQuery(hostSetupDialogQuery);
  }, [isSingleHostMenu, queryClient]);
  const fleetStatus = useMemo(() => summarizeHostCards(fleetNames, hostCards),
    [fleetNames, hostCards]);
  const agentStatus = useMemo(() => summarizeHostAgents(fleetNames, hostCards),
    [fleetNames, hostCards]);

  const isOrderUncertain = session.rackOrder === "unknown";
  const pendingOrder = session.rackOrder === "unknown" ? null : session.rackOrder;
  const { isOrderLocked } = session;
  const layout = pendingOrder?.kind === "groups" ? pendingOrder.racks : settings.hostHomeRacks;
  const groupRacks = useMemo(
    () => reconcileHostRacks(layout, migrateGroups.map((group) => group.id)),
    [layout, migrateGroups],
  );

  function openEditor(target: RackEditor) {
    // 仅首次加载模块需要过渡。之后和关闭菜单一起更新，避免重复渲染整个机柜。
    if (loadedEditors.current[target.kind]) setEditor(target);
    else startTransition(() => setEditor(target));
  }

  function closeEditor() {
    if (editor) loadedEditors.current[editor.kind] = true;
    setEditor(null);
  }

  function closeAllMenus() {
    setHostMenu(null);
    setGroupMenu(null);
    setBlankMenu(null);
  }

  function requestCreateHost(groupId?: string) {
    closeAllMenus();
    const gid = groupId === undefined ? preferredGroupId : groupId;
    onCreateHost(gid || undefined);
  }

  const selectHost = useCallback(
    (
      sectionId: string,
      name: string,
      event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean },
    ) => {
      if (isAdditiveSelect(event)) {
        setSelectionSection(sectionId);
        setSelected((prev) =>
          prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name],
        );
        return;
      }
      if (event.shiftKey && selectionSection === sectionId && selected.length > 0) {
        const section = sections.find((item) => item.id === sectionId);
        if (!section) return;
        const names = section.hosts.map((host) => host.name);
        const anchor = selected[selected.length - 1]!;
        const from = names.indexOf(anchor);
        const to = names.indexOf(name);
        if (from >= 0 && to >= 0) {
          const [a, b] = from < to ? [from, to] : [to, from];
          setSelected(names.slice(a, b + 1));
          return;
        }
      }
      setSelectionSection(sectionId);
      setSelected([name]);
    },
    [sections, selected, selectionSection],
  );

  async function reorderNear(
    sectionId: string,
    dragged: string,
    target: string,
    after: boolean,
  ) {
    if (dragged === target || sectionId === UNGROUPED_ID) return;
    const isPinned = sectionId === PINNED_SECTION;
    const group = session.groups.find((item) => item.id === sectionId);
    const names = (isPinned ? session.pinned : group?.hosts || []).filter(Boolean);
    const from = names.indexOf(dragged);
    const near = names.indexOf(target);
    if (from < 0 || near < 0) return;
    const to = near + Number(after) - Number(from < near);
    if (from === to) return;
    const next = arrayMove(names, from, to);
    if (isPinned) {
      session.reorderPinned(next);
      return;
    }
    await session.saveRackOrder({ kind: "hosts", groupId: sectionId, names: next });
  }

  async function moveHostToGroup(host: string, groupId: string, connectionId: string) {
    // groupId 空或未分组 id → 清分组
    const target =
      !groupId || groupId === UNGROUPED_ID || groupId === PINNED_SECTION ? "" : groupId;
    if (target) {
      const g = session.groups.find((item) => item.id === target);
      if (g?.hosts?.includes(host)) {
        showToast(`${host} 已在「${g.name}」中`);
        return;
      }
    } else {
      const inAny = session.groups.some((g) => (g.hosts || []).includes(host));
      if (!inAny) {
        showToast(`${host} 已在未分组`);
        return;
      }
    }
    try {
      await session.saveRackOrder({ kind: "move", host, groupId: target, connectionId });
      const label = target
        ? session.groups.find((g) => g.id === target)?.name || "分组"
        : "未分组";
      showToast(`已将 ${host} 移至「${label}」`);
    } catch (err) {
      showError(formatErr(err));
    }
  }

  async function pinHostByDrop(host: string) {
    if (session.pinned.includes(host)) {
      showToast(`${host} 已置顶`);
      return;
    }
    session.togglePin(host);
    showToast(`已置顶 ${host}`);
  }

  function getDropTarget(item: RackItem): RackTarget | null {
    const { x, y } = pointer.current;
    if (item.kind === "group") {
      const mark = groupDropAt(x, y);
      return mark?.kind === "block" && mark.target === item.sectionId ? null : mark;
    }
    const node = document.elementFromPoint(x, y);
    const sectionId = node?.closest<HTMLElement>("[data-drop-group]")?.dataset.dropGroup;
    if (!sectionId) return null;
    if (sectionId !== item.sectionId) return { kind: "moveHost", sectionId };
    const card = node?.closest<HTMLElement>("[data-host-sort]");
    const name = card?.dataset.hostSort;
    if (!card || !name || name === item.name || sectionId === UNGROUPED_ID) return null;
    const rect = card.getBoundingClientRect();
    return { kind: "sortHost", sectionId, target: name, after: x > rect.left + rect.width / 2 };
  }

  function rememberPointer(event: ReactPointerEvent) {
    if (event.isPrimary) pointer.current = { x: event.clientX, y: event.clientY };
  }

  function updateDropTarget(item: RackItem) {
    const next = getDropTarget(item);
    setTarget((prev) => JSON.stringify(prev) === JSON.stringify(next) ? prev : next);
  }

  async function drop(item: RackItem) {
    const mark = getDropTarget(item);
    setDragItem(null);
    setTarget(null);
    if (!mark) return;
    if (item.kind === "host" && session.hostsByName.get(item.name)?.connectionId !== item.connectionId) {
      showError(CONNECTION_CHANGED);
      return;
    }
    try {
      if (mark.kind === "sortHost") await reorderNear(item.sectionId, item.name, mark.target, mark.after);
      else if (mark.kind === "moveHost") {
        if (mark.sectionId === PINNED_SECTION) await pinHostByDrop(item.name);
        else if (item.kind === "host") await moveHostToGroup(item.name, mark.sectionId, item.connectionId);
      } else await moveGroupTo(item.sectionId, mark);
    } catch (err) {
      showError(formatErr(err));
    }
  }


  const followPointer: Modifier = ({ transform, overlayNodeRect, windowRect }) => {
    const { x, y } = pointer.current;
    const width = overlayNodeRect?.width ?? 0;
    const height = overlayNodeRect?.height ?? 0;
    return {
      ...transform,
      x: Math.max(8, windowRect && x + width + 20 >= windowRect.width ? x - width - 16 : x + 16),
      y: Math.max(8, windowRect && y + height + 20 >= windowRect.height ? y - height - 16 : y + 16),
    };
  };

  function isSortableGroup(section: Section) {
    if (section.id === PINNED_SECTION) return false;
    if (section.id === UNGROUPED_ID) return false;
    return true;
  }

  /** 布局落地：写 UI 偏好，并按「从上到下、从左到右」展开同步分组 order */
  async function persistGroupRows(nextRacks: HostRack[]) {
    const flat = nextRacks.flatMap((rack) => rack.groups);
    const current = migrateGroups.map((group) => group.id);
    const same = flat.length === current.length && flat.every((id, i) => id === current[i]);
    if (same) updateSettings({ hostHomeRacks: nextRacks });
    else await session.saveRackOrder({ kind: "groups", racks: nextRacks, ids: flat });
  }

  async function moveGroupTo(dragged: string, mark: RackDropMark) {
    const nextRacks = moveGroupInRacks(groupRacks, dragged, mark, crypto.randomUUID());
    if (JSON.stringify(nextRacks) === JSON.stringify(groupRacks)) return;
    await persistGroupRows(nextRacks);
  }

  // 落点判定：
  // 1. 指针在「新建一排」落区内或其下方 → 追加新排
  // 2. 固定置顶机柜隐藏时，允许在第一个可见普通机柜前插入新排
  // 3. 否则找指针所在的排：最后一个顶部在指针上方的排（排下方空白到下一排之前都算该排）
  // 4. 指针在该排底部与下一排顶部之间的间隙 → 在两排之间插入新排
  // 5. 否则在该排内：先按块顶部分子行（排内折行），再按 x 与块中线比较求插入点
  // 排号取 data-rack-row（groupRacks 下标）；筛选和隐藏空机柜不会改变身份
  function groupDropAt(clientX: number, clientY: number): RackDropMark | null {
    const rack = rackRef.current;
    if (!rack) return null;
    const bounds = scrollRef.current?.getBoundingClientRect();
    if (!bounds || clientX < bounds.left || clientX > bounds.right || clientY < bounds.top || clientY > bounds.bottom) {
      return null;
    }
    const rowEls = Array.from(rack.querySelectorAll<HTMLElement>("[data-rack-row]"));
    const newRowEl = rack.querySelector<HTMLElement>("[data-rack-new-row]");
    if (newRowEl && clientY >= newRowEl.getBoundingClientRect().top) {
      return { kind: "newRow", beforeRow: groupRacks.length - 1 };
    }
    if (rowEls.length === 0) {
      return null;
    }
    if (Number(rowEls[0]!.dataset.rackRow) > 0 && clientY < rowEls[0]!.getBoundingClientRect().top) {
      return { kind: "newRow", beforeRow: Number(rowEls[0]!.dataset.rackRow) };
    }

    let rowIndex = 0;
    for (let i = 0; i < rowEls.length; i++) {
      if (clientY >= rowEls[i]!.getBoundingClientRect().top) rowIndex = i;
    }
    const rowEl = rowEls[rowIndex]!;
    const rowRect = rowEl.getBoundingClientRect();
    const hasNextRow = rowIndex < rowEls.length - 1;
    if (clientY > rowRect.bottom && hasNextRow) {
      return { kind: "newRow", beforeRow: Number(rowEls[rowIndex + 1]!.dataset.rackRow) };
    }

    const lines: { top: number; blocks: { el: HTMLElement; rect: DOMRect }[] }[] = [];
    for (const el of Array.from(rowEl.querySelectorAll<HTMLElement>("[data-group-sortable]"))) {
      const rect = el.getBoundingClientRect();
      const top = Math.round(rect.top);
      let line = lines.find((item) => item.top === top);
      if (!line) {
        line = { top, blocks: [] };
        lines.push(line);
      }
      line.blocks.push({ el, rect });
    }
    lines.sort((a, b) => a.top - b.top);
    let targetLine = lines[0];
    for (const line of lines) {
      if (clientY >= line.top) targetLine = line;
    }
    if (!targetLine) {
      return { kind: "rack", rackId: groupRacks[Number(rowEl.dataset.rackRow)]!.id };
    }
    for (const block of targetLine.blocks) {
      if (clientX < block.rect.left + block.rect.width / 2) {
        return { kind: "block", target: block.el.dataset.groupSortable || "", after: false };
      }
    }
    const last = targetLine.blocks[targetLine.blocks.length - 1]!;
    return { kind: "block", target: last.el.dataset.groupSortable || "", after: true };
  }

  async function openDeleteGroup(id: string, name: string) {
    if (groupPreview.current?.id === id || deleteLock.current) return;
    const request = { id };
    groupPreview.current = request;
    try {
      const stats = await api.previewDeleteGroup(id);
      if (groupPreview.current !== request) return;
      setDeleteError("");
      setDeleteTarget({
        kind: "group", id, name, revision: stats.revision,
        detail: `确定删除分组「${name}」？\n将删除 ${stats.groupCount} 个分组（含自身与子分组），${stats.hostCount} 台主机回到未分组。主机本身不会被删除。`,
      });
    } catch (error) {
      if (groupPreview.current === request) showError(`删除分组预览失败：${formatErr(error)}`);
    } finally {
      if (groupPreview.current === request) groupPreview.current = null;
    }
  }

  function clearSelection(names: string[]) {
    if (!names.length) return;
    const removed = new Set(names);
    setSelected(current => current.filter(name => !removed.has(name)));
  }

  const isDeleteStale = deleteTarget?.kind === "hosts" && deleteTarget.names.some(name =>
    !deleteTarget.connections.get(name) || session.hostsByName.get(name)?.connectionId !== deleteTarget.connections.get(name));

  useEffect(() => {
    if (!isDeleteStale || isDeleting || deleteLock.current) return;
    setDeleteTarget(null);
    setSelected([]);
    showError(CONNECTION_CHANGED);
  }, [isDeleteStale, isDeleting, showError]);

  // 删除报错时，本地配置可能已经生效。先读回列表，不能再按旧名单重发删除。
  async function checkDeletion(target: DeleteTarget, failure: string) {
    try {
      const current = await session.refresh();
      if (!current) throw new Error("主机列表正在更新");
      let pending: DeleteTarget | null = null;
      if (target.kind === "hosts") {
        const existing = new Map(current.hosts.map(host => [host.name, host.connectionId]));
        const names = target.names.filter(name => existing.has(name));
        if (names.some(name => existing.get(name) !== target.connections.get(name))) {
          setDeleteTarget(null);
          clearSelection(target.names);
          showError(CONNECTION_CHANGED);
          return;
        }
        clearSelection(target.names.filter(name => !existing.has(name)));
        if (names.length) pending = { ...target, names };
      } else if (current.groups.some(group => group.id === target.id)) {
        const stats = await api.previewDeleteGroup(target.id);
        if (stats.revision !== target.revision) {
          setDeleteTarget(null);
          showError("分组内容已变化，请重新确认删除。");
          return;
        }
        pending = target;
      }
      setDeleteTarget(pending);
      if (pending) setDeleteError(`删除失败：${failure}`);
      else showError(`列表中已移除，删除时报告错误：${failure}`);
    } catch (error) {
      setDeleteTarget({ ...target, recheck: failure });
      setDeleteError(`${failure}。刷新列表失败：${formatErr(error)}。重试时会先核对列表。`);
    }
  }

  const confirmDelete = submitOnce(deleteLock, async () => {
    if (!deleteTarget || isDeleteStale) return;
    setDeleteError("");
    const { recheck, ...target } = deleteTarget;
    if (recheck) return checkDeletion(target, recheck);
    if (isOrderLocked) {
      setDeleteError("请等主机列表更新后再删除");
      return;
    }
    let completed = 0;
    try {
      if (deleteTarget.kind === "group") {
        await api.deleteGroup(deleteTarget.id, deleteTarget.revision);
      } else {
        for (const name of deleteTarget.names) {
          await api.deleteHost(name, deleteTarget.connections.get(name)!);
          completed++;
        }
        clearSelection(deleteTarget.names);
      }
      setDeleteTarget(null);
    } catch (error) {
      if (deleteTarget.kind === "group") return checkDeletion(deleteTarget, formatErr(error));
      clearSelection(deleteTarget.names.slice(0, completed));
      return checkDeletion({ ...deleteTarget, names: deleteTarget.names.slice(completed) }, formatErr(error));
    }
    try {
      await session.refresh();
      showToast(deleteTarget.kind === "group" ? `已删除分组 ${deleteTarget.name}` : "已删除");
    } catch (error) {
      showError(`已删除，刷新列表失败：${formatErr(error)}`);
    }
  }, deleteKeys);

  // 快捷键：⌘F 筛选
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (
          e.defaultPrevented ||
          e.target === searchRef.current ||
          document.querySelector('[role="dialog"], [role="alertdialog"]')
        ) {
          return;
        }
        if (highlight !== null) setHighlight(null);
        return;
      }
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;

      if (e.code === "KeyF") {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [highlight]);

  // 置顶归属固定机柜；筛选和拖空都不会改变机柜身份。
  const sectionById = new Map(sections.map((section) => [section.id, section]));
  const visibleRows: { index: number; rack: HostRack; sections: Section[] }[] = [];
  groupRacks.forEach((rack, index) => {
    const ids = rack.id === PINNED_RACK ? [PINNED_SECTION, ...rack.groups]
      : rack.id === UNGROUPED_RACK ? [UNGROUPED_ID] : rack.groups;
    const rowSections = ids.map((id) => sectionById.get(id)).filter((section): section is Section => !!section);
    if (rowSections.length || (!keyword && rack.id !== UNGROUPED_RACK && (rack.name || draggingGroupId))) {
      visibleRows.push({ index, rack, sections: rowSections });
    }
  });

  function saveRackName() {
    if (!rackSettings) return;
    updateSettings({ hostHomeRacks: groupRacks.map((rack) => rack.id === rackSettings.id
      ? { ...rack, name: rackSettings.name.trim() } : rack) });
    setRackSettings(null);
    showToast("机柜名称已保存");
  }

  const isLarge = session.hosts.length > HOST_GRID_THRESHOLD;
  const rackLayoutKey = useMemo(() => JSON.stringify([rackColumns, groupRacks, sections.map(section => [
    section.id, isLarge ? section.hosts.length : section.hosts.map(host => host.name),
  ])]), [rackColumns, groupRacks, sections, isLarge]);
  useHostRackMotion({
    root: rackRef,
    viewport: scrollRef,
    layoutKey: rackLayoutKey,
    isEnabled: !isLarge && !isRefreshing,
    isDragging: !!dragItem,
    revealKey: JSON.stringify([rackColumns, keyword]),
  });

  const cardObserver = useRef<IntersectionObserver | null>(null);
  const visibleCards = useRef(new Set<HTMLElement>());
  const updateVisible = useCallback(() => {
    setVisibleHosts([...new Set([...visibleCards.current].map(card => card.dataset.hostSort!))]);
  }, []);
  const observeCard = useCallback((card: HTMLDivElement | null) => {
    if (!card) return;
    cardObserver.current?.observe(card);
    return () => {
      cardObserver.current?.unobserve(card);
      if (visibleCards.current.delete(card)) updateVisible();
    };
  }, [updateVisible]);

  useEffect(() => {
    const scroller = scrollRef.current;
    const rack = rackRef.current;
    if (!scroller || !rack) return;
    const shown = visibleCards.current;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) shown.add(entry.target as HTMLElement);
        else shown.delete(entry.target as HTMLElement);
      }
      updateVisible();
    }, { root: scroller, rootMargin: "200px 0px" });
    cardObserver.current = observer;
    rack.querySelectorAll<HTMLElement>("[data-host-sort]").forEach((card) => observer.observe(card));
    return () => {
      observer.disconnect();
      cardObserver.current = null;
      shown.clear();
    };
  }, [updateVisible]);

  function renderSection(section: Section) {
    const status = sectionStatus.get(section.id)!;
    const columns = hostRackGroupColumns(section.hosts.length, rackColumns);
    const isDrop = dropTargetId === section.id;
    const sortable = !keyword && isSortableGroup(section);
    let insertSide: string | null = null;
    if (groupInsert && groupInsert.kind === "block" && groupInsert.target === section.id) {
      if (groupInsert.after) {
        insertSide = "after";
      } else {
        insertSide = "before";
      }
    }
    return (
      <section
        key={section.id}
        className="relative min-w-0 max-w-full rounded-panel transition-[background-color,opacity] duration-(--duration-base) ease-standard data-drag-source:opacity-45 data-[drop-active=true]:bg-accent-soft data-[drop-active=true]:outline-2 data-[drop-active=true]:-outline-offset-2 data-[drop-active=true]:outline-accent motion-reduce:transition-none"
        style={{ gridColumn: `span ${columns}` }}
        data-drag-source={draggingGroupId === section.id || undefined}
        data-drop-group={section.id}
        data-drop-active={isDrop ? "true" : undefined}
        data-group-sortable={sortable ? section.id : undefined}
      >
        {insertSide ? (
          <div className="absolute top-0 bottom-0 w-[3px] bg-accent [box-shadow:0_0_0_2px_var(--color-accent-soft)] data-[side=before]:left-[calc(var(--gap-card)/-2-1.5px)] data-[side=after]:right-[calc(var(--gap-card)/-2-1.5px)]" data-side={insertSide} />
        ) : null}
        <RackHandle item={{ kind: "group", sectionId: section.id, name: section.name }} disabled={!sortable || isOrderLocked}>
          <Button variant="row"
            data-group-head
            className={`h-9 min-w-0 touch-none gap-2 rounded-control px-3 hover:bg-item-hover hover:text-ink ${sortable ? "cursor-grab" : ""}`}
            onContextMenu={(event) => {
              if (section.isPinned) return;
              event.preventDefault();
              event.stopPropagation();
              closeAllMenus();
              setGroupMenu({
                id: section.id,
                name: section.name,
                x: event.clientX,
                y: event.clientY,
              });
            }}
            onClick={(event) => {
              if (suppressClick.current && event.detail > 0) return;
              if (section.isPinned) return;
              setPreferredGroupId(
                section.id === UNGROUPED_ID ? "" : section.id,
              );
              setSelected([]);
              setSelectionSection(null);
            }}
          >
            <span className="truncate text-sm font-semibold text-ink" data-tip={section.name} data-tip-overflow="">
              {section.name}
            </span>
            <span className="shrink-0 text-xs tabular-nums text-muted">
              {section.hosts.length} 台
            </span>
            {status.attention > 0 ? (
              <span className="ml-auto shrink-0 text-[12px] font-normal text-warn data-[tone=danger]:text-danger" data-tone={status.danger > 0 ? "danger" : undefined}>
                {status.attention} 异常
              </span>
            ) : null}
          </Button>
        </RackHandle>

        <HostRackGrid hosts={section.hosts} columns={columns} viewport={scrollRef} isLarge={isLarge}
          layoutKey={rackLayoutKey} dragName={dragItem?.sectionId === section.id ? dragItem.name : undefined}
          empty={!keyword && (
            <p className="m-0 flex h-10 items-center px-2 text-muted">
              {isDraggingHost ? (isDrop ? "松开鼠标，移入此分组" : "拖拽主机到这里") : "没有主机"}
            </p>
          )}>
          {(host, gridRow) => {
            const selectedRow = selected.includes(host.name);
            const view = hostCards.get(host.name)!;
            const surface = hostCardSurfaceState(view, highlight);
            const mark =
              insertMark?.sectionId === section.id &&
              insertMark.target === host.name
                ? insertMark.after
                  ? "after"
                  : "before"
                : null;
            return (
              <RackHandle key={host.name} item={{ kind: "host", name: host.name, sectionId: section.id, connectionId: host.connectionId ?? "" }} disabled={isOrderLocked}>
                <Card variant="plain"
                  ref={observeCard} style={{ gridRow }}
                  data-host-row
                  data-drag-source={(dragItem?.kind === "host" && dragItem.name === host.name && dragItem.sectionId === section.id) || undefined}
                  data-host-sort={host.name}
                  data-host-tone={surface.tone}
                  tabIndex={0}
                  role="group"
                  aria-label={`${host.name} 主机${selectedRow ? "，已选中" : ""}`}
                  className={hostCardVariants({ tone: surface.tone, isSelected: selectedRow, isDimmed: surface.isDimmed })}
                  onClick={(event) => {
                    if (suppressClick.current && event.detail > 0) return;
                    selectHost(section.id, host.name, event);
                  }}
                  onDoubleClick={() => {
                    if (suppressClick.current) return;
                    session.openHost(host.name);
                  }}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === "Enter") {
                      session.openHost(host.name);
                    }
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    if (!selectedRow) {
                      setSelected([host.name]);
                      setSelectionSection(section.id);
                    }
                    closeAllMenus();
                    setHostMenu({
                      host: host.name,
                      connectionId: host.connectionId ?? "",
                      x: event.clientX,
                      y: event.clientY,
                    });
                  }}
                >
                  {mark === "before" ? (
                    <div className="pointer-events-none absolute inset-y-2 left-0 w-0.5 rounded-[1px] bg-accent motion-safe:animate-[motion-fade-in_var(--duration-base)_var(--ease-out)]" data-side="before" />
                  ) : null}
                  {mark === "after" ? (
                    <div className="pointer-events-none absolute inset-y-2 right-0 w-0.5 rounded-[1px] bg-accent motion-safe:animate-[motion-fade-in_var(--duration-base)_var(--ease-out)]" data-side="after" />
                  ) : null}
                  <HostCardContent view={view} osRelease={session.osRelease[host.name]} onEdit={editHost} />
                </Card>
              </RackHandle>
            );
          }}
        </HostRackGrid>
      </section>
    );
  }

  function renderRack(row: (typeof visibleRows)[number]) {
    const showGapLine = groupInsert?.kind === "newRow" && groupInsert.beforeRow === row.index;
    const rackName = row.rack.name || (row.rack.id === PINNED_RACK ? "置顶机柜"
      : row.rack.id === UNGROUPED_RACK ? "未分组机柜" : `机柜 ${row.index + 1}`);
    return (
      <section key={row.rack.id} className="relative flex flex-col gap-2"
        data-rack-row={row.rack.id === UNGROUPED_RACK ? undefined : row.index}
        aria-label={rackName}>
        {showGapLine ? <div className="absolute left-0 right-0 top-[calc(var(--gap-section)_/_-2_-_1.5px)] h-[3px] bg-accent [box-shadow:0_0_0_2px_var(--color-accent-soft)]" /> : null}
        <Button variant="plain"
          className="group/rack-name flex h-6 w-fit max-w-full items-center gap-2 rounded-control px-1 text-xs text-muted hover:bg-item-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent-focus"
          aria-label={`设置机柜名称：${rackName}`} data-tip="设置机柜名称"
          disabled={isOrderLocked}
          onClick={() => setRackSettings({ id: row.rack.id, name: row.rack.name })}>
          <span className="truncate">{rackName}</span><Pencil size={12} className="shrink-0 opacity-0 group-hover/rack-name:opacity-100 group-focus-visible/rack-name:opacity-100" />
        </Button>
        <div className="relative grid items-start gap-(--gap-card) data-[rack-active=true]:rounded-panel data-[rack-active=true]:outline-2 data-[rack-active=true]:outline-offset-2 data-[rack-active=true]:outline-accent" style={{ gridTemplateColumns: `repeat(${rackColumns}, minmax(0, 1fr))` }}
          data-rack-active={groupInsert?.kind === "rack" && groupInsert.rackId === row.rack.id || undefined}>
          {row.sections.map((section) => renderSection(section))}
          {!row.sections.length ? <div className="flex items-center justify-center w-(--host-rack-column) max-w-full min-h-14 border border-dashed border-line-strong rounded-panel text-muted">拖动分组到此机柜</div> : null}
        </div>
      </section>
    );
  }

  const summaryValues = "flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[12px] leading-5 text-muted tabular-nums [&_span]:whitespace-nowrap [&_strong]:text-[14px] [&_strong]:font-semibold [&_span:not([data-tone])_strong]:text-ink";

  function renderHighlightCount(id: HostCardHighlight, label: string, count: number, tone: "warn" | "danger" | "info") {
    const isActive = highlight === id;
    return <Button variant="unstyled" className="-my-[3px] -mx-1.5 py-[3px] px-1.5 rounded-control whitespace-nowrap cursor-pointer enabled:not-aria-pressed:hover:bg-item-hover aria-pressed:bg-item-selected focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-default data-[tone=empty]:text-muted data-[tone=warn]:text-warn data-[tone=danger]:text-danger data-[tone=info]:text-info"
      data-tone={count > 0 ? tone : "empty"} aria-pressed={isActive} disabled={count === 0 && !isActive}
      aria-label={`${id.startsWith("host-") ? "主机状态" : "Agent"}：${label} ${count} 台`}
      data-tip={isActive ? "取消高亮" : "高亮对应主机"}
      onClick={() => setHighlight(isActive ? null : id)}>{label} <strong>{count}</strong></Button>;
  }

  let dragHint = "拖到分组中移动";
  if (dragItem?.kind === "group") {
    dragHint = groupInsert?.kind === "newRow" ? "松手后放到新的一排" : groupInsert?.kind === "block"
      ? `放到「${sectionById.get(groupInsert.target)?.name || "分组"}」${groupInsert.after ? "右侧" : "左侧"}` : groupInsert?.kind === "rack" ? "松手后放入此机柜" : "拖动调整分组位置";
  } else if (insertMark) {
    dragHint = `放到 ${insertMark.target} ${insertMark.after ? "之后" : "之前"}`;
  } else if (dropTargetId) {
    dragHint = dropTargetId === PINNED_SECTION ? "松手后置顶显示" : `移至「${sectionById.get(dropTargetId)?.name || "未分组"}」`;
  }

  const createActions = (
    <>
      <MenuItem label="添加主机" onClick={() => requestCreateHost()} />
      <MenuItem label="新建分组" onClick={onCreateGroup} />
    </>
  );

  return (
    <div
      className={`[--gap-card:12px] [--gap-section:12px] [--spacing-section:12px] flex h-full min-h-0 flex-col ${dragItem ? "select-none cursor-grabbing! **:cursor-grabbing!" : ""}`}
      onContextMenu={(event) => {
        const el = (event.target as HTMLElement).closest(
          "[data-group-head], [data-host-row], .host-home-toolbar, button, input, textarea",
        );
        if (el) return;
        event.preventDefault();
        closeAllMenus();
        setBlankMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      <div className="content-float relative flex min-w-0 flex-1 flex-col pt-4">
      <header className="uiux-page-tools drag-region mx-4 mb-3 flex min-h-8 shrink-0 flex-wrap items-center gap-3 border-b border-line pb-3">
        <h1 className="shrink-0 text-[20px] leading-[1.4] font-semibold">全部主机</h1>
        {pendingOrder && <span role="status" className="min-w-0 flex-1 truncate text-xs text-muted">
          {pendingOrder.kind === "move" ? "正在移动主机…" : "正在保存顺序…"}
        </span>}
        {isOrderUncertain && <span role="status" className="min-w-0 flex-1 truncate text-xs text-warn">分组及顺序尚未确认，请刷新主机列表</span>}
      <div className="host-home-toolbar ml-auto flex w-[min(20rem,100%)] min-w-0 items-center gap-2">
        <Label data-tip={`搜索主机（${shortcutLabel("F")}）`} className="motion-field box-border flex h-8 min-w-0 flex-1 cursor-text items-center gap-1.5 rounded-control pl-2 pr-1.5">
          <Search size={14} className="shrink-0 text-muted" aria-hidden="true" />
          <Input variant="inline"
            ref={searchRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                if (query) {
                  event.stopPropagation();
                  setQuery("");
                  return;
                }
                (event.target as HTMLInputElement).blur();
              }
            }}
            placeholder="搜索主机"
            aria-label="筛选主机"
            className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-sm leading-none text-ink outline-none placeholder:text-placeholder"
          />
          {query ? (
            <Button variant="icon"
              aria-label="清空筛选"
              className="motion-colors inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-control text-muted hover:bg-item-hover hover:text-ink"
              onClick={() => {
                setQuery("");
                searchRef.current?.focus();
              }}
            >
              <X size={12} aria-hidden="true" />
            </Button>
          ) : null}
        </Label>
        <Menu.Root open={isCreateMenuOpen} onOpenChange={setCreateMenuOpen} modal={false}>
          <Menu.Trigger asChild>
            <Button ref={createButton} variant="secondary" aria-label="新建" data-tip="新建" className="w-8 shrink-0 p-0">
              <Plus size={18} aria-hidden="true" />
            </Button>
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content loop align="end" sideOffset={4} collisionPadding={8}
              {...menuNavigation(createButton, setCreateMenuOpen)} inert={!isCreateMenuOpen}
              onCloseAutoFocus={event => {
                if (document.activeElement?.closest('[data-slot="sheet"]')) event.preventDefault();
              }}
              className={`react-popup motion-menu-panel z-[61] min-w-[180px] rounded-panel border border-line bg-surface py-1 text-sm outline-none ${rackMenuClass}`}>
              {createActions}
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      </div>
      </header>

      <HostSshConfigNotice onOpen={() => session.setConfigSection("ssh")} />
      <div className="grid grid-cols-3 shrink-0 gap-3 my-0 mx-4" aria-label={keyword ? "匹配主机概况" : "全部主机概况"}>
        <Card variant="plain" className="min-w-0 rounded-control bg-raised px-4 py-3" role="group" aria-label="主机数量">
          <span className="block mb-1.5 text-muted text-[12px] leading-4.5">{keyword ? "匹配主机" : "主机"}</span>
          <div className={summaryValues}>
            <span><strong>{fleetNames.length}</strong> 台</span>
            {!keyword ? <span><strong>{session.groups.length}</strong> 个分组</span> : null}
          </div>
        </Card>
        <Card variant="plain" className="min-w-0 rounded-control bg-raised px-4 py-3" role="group" aria-label="主机状态">
          <span className="block mb-1.5 text-muted text-[12px] leading-4.5">主机状态</span>
          <div className={summaryValues}>
            <span className="data-[tone=ok]:text-success-text" data-tone={fleetStatus.normal > 0 ? "ok" : "empty"}>正常 <strong>{fleetStatus.normal}</strong></span>
            {renderHighlightCount("host-attention", "需关注", fleetStatus.attention, fleetStatus.danger > 0 ? "danger" : "warn")}
            {renderHighlightCount("host-unknown", "待确认", fleetStatus.unknown, "info")}
            {fleetStatus.unmonitored > 0 || highlight === "host-unmonitored"
              ? renderHighlightCount("host-unmonitored", "未监控", fleetStatus.unmonitored, "info") : null}
          </div>
        </Card>
        <Card variant="plain" className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-control bg-raised px-4 py-3 [&>div]:min-w-0" role="group" aria-label="Agent">
          <div>
            <span className="mb-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[12px] leading-4.5 text-muted">
              <span>Agent</span>
              <span>最新版本 <strong className="font-semibold text-ink">{latestVersion ? `v${latestVersion}` : latestAgentVersion.isPending ? "获取中…" : "暂不可用"}</strong></span>
            </span>
            <div className={summaryValues}>
              <span className="data-[tone=ok]:text-success-text" data-tone={agentStatus.running > 0 ? "ok" : "empty"}>运行中 <strong>{agentStatus.running}</strong></span>
              {renderHighlightCount("agent-problem", "未运行", agentStatus.problem, "warn")}
              {renderHighlightCount("agent-unknown", "待确认", agentStatus.unknown, "info")}
              {agentStatus.outdated > 0 || highlight === "agent-outdated"
                ? renderHighlightCount("agent-outdated", "需处理", agentStatus.outdated, "warn") : null}
            </div>
          </div>
          <AgentFleetCheckButton className="bg-surface" hosts={fleetNames} latestVersion={latestAgentVersion.data || ""} />
        </Card>
      </div>

      {/* 内容区左右下 16px 安全边距（顶部由工具行下内边距承担）；分组为机柜式块，按用户自定义的排纵向堆叠（docs/design/specification.md §9）。
          整块禁选：拖动超过阈值前浏览器已开始划选文字，事后再禁选清不掉选区 */}
      <div className="relative flex min-h-0 flex-1">
        <div
          ref={scrollRef}
          onPointerDownCapture={() => { suppressClick.current = false; }}
          onPointerMoveCapture={rememberPointer}
          onPointerUpCapture={rememberPointer}
          className="host-home-scroll [overflow-anchor:none] focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2 relative flex min-h-0 flex-1 select-none flex-col gap-card overflow-auto px-4 pb-4 pt-3"
          role="region"
          aria-label="主机列表"
          aria-busy={!!pendingOrder}
          tabIndex={0}
        >
          {keyword && sections.length === 0 ? (
            <p className="m-0 text-sm text-muted">无匹配主机</p>
          ) : null}
          {!keyword && sections.length === 0 ? (
            <p className="m-0 text-sm text-muted">暂无主机</p>
          ) : null}

          <DndContext sensors={sensors}
            accessibility={{
              screenReaderInstructions: { draggable: "拖动调整位置，按 Escape 取消" },
              announcements: {
                onDragStart: () => undefined, onDragOver: () => undefined,
                onDragCancel: () => "已取消拖动", onDragEnd: () => "拖动结束",
              },
            }}
            autoScroll={{
              // 拖动分组时会展开空机柜，保持滚动位置以便放入。
              layoutShiftCompensation: false,
              threshold: { x: 0, y: 48 / (scrollRef.current?.clientHeight || 600) },
              interval: 16, acceleration: 12, canScroll: (element) => element === scrollRef.current,
            }}
            onDragStart={({ active }) => {
              closeAllMenus();
              suppressClick.current = true;
              const item = active.data.current as RackItem;
              setDragItem(item);
              updateDropTarget(item);
            }}
            onDragMove={({ active }) => updateDropTarget(active.data.current as RackItem)}
            onDragEnd={() => { if (dragItem) void drop(dragItem); }}
            onDragCancel={() => { setDragItem(null); setTarget(null); }}
          >
            <CancelDragOnBlur />
            <div ref={rackRef} className="flex flex-col gap-section">
              {visibleRows.filter((row) => row.rack.id !== UNGROUPED_RACK).map(renderRack)}
              {draggingGroupId ? (
                <div
                  className="host-rack-new-row flex items-center justify-center h-14 border border-dashed border-line-strong rounded-panel text-muted transition-[color,background-color,border-color] duration-(--duration-base) ease-standard data-[active=true]:border-accent data-[active=true]:bg-accent-soft data-[active=true]:text-accent motion-reduce:transition-none"
                  data-rack-new-row
                  data-active={
                    groupInsert?.kind === "newRow" && groupInsert.beforeRow === groupRacks.length - 1
                      ? "true"
                      : undefined
                  }
                >
                  拖到这里新建一排
                </div>
              ) : null}
              {visibleRows.filter((row) => row.rack.id === UNGROUPED_RACK).map(renderRack)}
            </div>
            {createPortal(
              <DragOverlay modifiers={[followPointer]} dropAnimation={null} zIndex={110}
                className="pointer-events-none max-w-[min(var(--host-rack-column),calc(100vw_-_16px))] select-none"
                style={{ top: 0, left: 0, width: "max-content", height: "auto" }}>
                {dragItem && <div aria-hidden className="truncate rounded-control bg-accent-soft px-3 leading-10 text-ink opacity-75">{dragItem.name}</div>}
              </DragOverlay>, document.body,
            )}
          </DndContext>
        </div>
        <HostScrollHint viewport={scrollRef} content={rackRef} isDragging={!!dragItem} />
      </div>
      </div>

      <span className="sr-only" role="status" aria-live="polite">{dragItem ? `${dragItem.name}，${dragHint}，按 Escape 取消` : ""}</span>

      {/* 空白 / 新建快捷菜单 */}
      {blankMenu ? (
        <ActionMenu {...blankMenu} label="新建" onClose={closeAllMenus} className={rackMenuClass}>
          {createActions}
        </ActionMenu>
      ) : null}

      {/* 分组右键 */}
      {groupMenu ? (
        <ActionMenu x={groupMenu.x} y={groupMenu.y} label="分组操作" onClose={closeAllMenus} className={rackMenuClass}>
          <MenuItem
            label="打开列表"
            onClick={() => session.openGroup(groupMenu.id)}
          />
          {groupMenu.id !== UNGROUPED_ID ? (
            <>
              <Menu.Separator className="my-1 h-px bg-line" />
              <MenuItem
                label="分组设置…"
                disabled={isOrderLocked && (session.loading || session.pendingRename?.id !== groupMenu.id)}
                onClick={() => openEditor({ kind: "group", id: groupMenu.id, name: groupMenu.name })}
              />
            </>
          ) : null}
          <Menu.Separator className="my-1 h-px bg-line" />
          <MenuItem
            label="添加主机"
            onClick={() => {
              const gid = groupMenu.id === UNGROUPED_ID ? "" : groupMenu.id;
              requestCreateHost(gid);
            }}
          />
          {groupMenu.id !== UNGROUPED_ID ? (
            <>
              <Menu.Separator className="my-1 h-px bg-line" />
              <MenuItem
                label="删除分组…"
                disabled={isOrderLocked}
                danger
                onClick={() => {
                  const { id, name } = groupMenu;
                  void openDeleteGroup(id, name);
                }}
              />
            </>
          ) : null}
        </ActionMenu>
      ) : null}

      {/* 主机右键 */}
      {hostMenu && menuHosts.length > 0 ? (
        <ActionMenu x={hostMenu.x} y={hostMenu.y} label="主机操作" onClose={closeAllMenus}
          className={`min-w-[200px] ${rackMenuClass}`}>
          {menuHosts.length > 1 ? (
            <div className="px-3 py-1.5 text-xs text-muted">
              已选 {menuHosts.length} 台
            </div>
          ) : null}
          <MenuItem
            label="打开面板"
            onClick={() => {
              for (const name of menuHosts) session.openHost(name);
            }}
          />
          {/* 「打开」沿用当前横向标签（docs/design/specification.md §4.6 功能维度全局），文件 / 监控为指定标签的快捷入口 */}
          <MenuItem
            label="打开文件"
            onClick={() => {
              for (const name of menuHosts) session.openHost(name, "files");
            }}
          />
          <MenuItem
            label="打开监控"
            onClick={() => {
              for (const name of menuHosts) session.openHost(name, "monitor");
            }}
          />
          <MenuItem
            label="打开终端"
            onClick={() => {
              clearSelection(menuHosts);
              void api
                .openHostsInTerminal(menuHosts, settings.terminalOpenMode, settings.terminalApp)
                .catch((err) => showError(`终端打开失败: ${formatErr(err)}`));
            }}
          />
          {isSingleHostMenu ? (
            <>
              <MenuItem label="初始化" onClick={() => openHostSetup(hostMenu.host)} />
              <Menu.Separator className="my-1 h-px bg-line" />
              <MenuItem
                label="重命名"
                disabled={isOrderLocked}
                onClick={() => openEditor({ kind: "host", name: hostMenu.host, connectionId: hostMenu.connectionId })}
              />
              <MenuItem
                label="编辑主机"
                onClick={() => session.openHostForm({ kind: "edit", name: hostMenu.host })}
              />
              <MenuItem
                label="复制信息"
                onClick={() => {
                  const name = hostMenu.host;
                  void copyWithFeedback(() => api.formatHostInfo(name), flash, "已复制主机信息",
                    error => `复制失败: ${formatErr(error)}`);
                }}
              />
              <MenuItem
                label="更新图标"
                onClick={() => {
                  const name = hostMenu.host;
                  void api
                    .refreshHostIcon(name)
                    .then(async (icon) => {
                      await session.refresh();
                      showToast(`${name}：${icon.osRelease || "图标已更新"}`);
                    })
                    .catch((err) =>
                      showError(`更新图标失败: ${formatErr(err)}`),
                    );
                }}
              />
              <MenuItem
                label={
                  session.pinned.includes(hostMenu.host) ? "取消置顶" : "置顶显示"
                }
                onClick={() => {
                  const name = hostMenu.host;
                  const was = session.pinned.includes(name);
                  session.togglePin(name);
                  showToast(was ? `已取消置顶 ${name}` : `已置顶 ${name}`);
                }}
              />
              <Menu.Sub>
                <Menu.SubTrigger asChild disabled={isOrderLocked}>
                  <Button variant="menu" className="justify-between data-highlighted:bg-item-hover">
                    <span>迁移分组</span>
                    <span aria-hidden className="text-muted">›</span>
                  </Button>
                </Menu.SubTrigger>
                <Menu.Portal>
                  <Menu.SubContent loop sideOffset={4} collisionPadding={8}
                    className={`react-popup motion-menu-panel z-[62] max-h-[min(280px,var(--radix-dropdown-menu-content-available-height))] min-w-[148px] overflow-y-auto rounded-panel border border-line bg-surface py-1 text-sm outline-none ${rackMenuClass}`}>
                    {[{ id: "", name: "未分组" }, ...migrateGroups].map((group) => (
                      <MenuItem key={group.id} label={group.name} disabled={isOrderLocked}
                        className={session.groupIdOf(hostMenu.host) === group.id ? "bg-item-selected font-semibold text-item-selected-text" : undefined}
                        onClick={() => void moveHostToGroup(hostMenu.host, group.id, hostMenu.connectionId)} />
                    ))}
                    {!migrateGroups.length && <Menu.Label className="px-3 py-2 text-xs text-muted">暂无分组，请先新建</Menu.Label>}
                  </Menu.SubContent>
                </Menu.Portal>
              </Menu.Sub>
              <Menu.Separator className="my-1 h-px bg-line" />
              <MenuItem
                label="检查 Agent"
                onClick={() => {
                  const name = hostMenu.host;
                  setCheckHost(name);
                }}
              />
            </>
          ) : null}
          <Menu.Separator className="my-1 h-px bg-line" />
          <MenuItem label="删除" danger disabled={isOrderLocked} onClick={() => {
            if (deleteLock.current) return;
            groupPreview.current = null;
            setDeleteError("");
            const connections = new Map(menuHosts.map(name => [name, session.hostsByName.get(name)?.connectionId || ""]));
            setDeleteTarget({ kind: "hosts", names: menuHosts, connections });
          }} />
        </ActionMenu>
      ) : null}

      <Dialog open={!!rackSettings} onOpenChange={(open) => !open && setRackSettings(null)}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>机柜名称</DialogTitle>
          <form onSubmit={(event) => { event.preventDefault(); saveRackName(); }}>
            <Label htmlFor="host-rack-name" className="mt-3 block text-sm text-muted">名称</Label>
            <Input id="host-rack-name" autoFocus maxLength={80}
              className="mt-1 h-9 w-full rounded-control px-3"
              placeholder="例如：生产环境、测试环境"
              value={rackSettings?.name || ""}
              onChange={(event) => setRackSettings((prev) => prev ? { ...prev, name: event.target.value } : prev)} />
            <DialogFooter>
              <Button type="button" onClick={() => setRackSettings(null)}>取消</Button>
              <Button type="submit" variant="primary">保存</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deleteTarget}
        title={deleteTarget?.kind === "group" ? "删除分组" : "删除主机"}
        body={deleteTarget?.kind === "hosts"
          ? `确定删除 ${deleteTarget.names.join("、")}？本机的 SSH 配置和主机指纹也会一并删除。`
          : deleteTarget?.detail}
        confirmText="删除" isBusy={isDeleting} onConfirm={confirmDelete}
        onClose={() => { if (!deleteLock.current) setDeleteTarget(null); }}
      >
        {deleteError && <Notice text={deleteError} />}
      </ConfirmDialog>

      <Suspense fallback={null}>
        {editor?.kind === "group" && (
          <GroupSettingsDialog id={editor.id} name={editor.name} isCompact
            onClose={closeEditor} onSaved={(_, warning) => warning ? showError(warning) : showToast("已保存")} />
        )}
        {editor?.kind === "host" && <HostRenameDialog host={editor.name} connectionId={editor.connectionId} onClose={closeEditor} />}
      </Suspense>

      <AgentCheckDialog host={checkHost} onClose={() => setCheckHost("")} />
    </div>
  );
}
