import { Card } from "@/react/components/ui/card";
import { Separator } from "@/react/components/ui/separator";
/**
 * 主机首页（分组列表 + 拖拽 + 右键 + 快捷键）。
 *
 * INTEGRATION:
 * - 需要 entry 改为使用本文件的 HostHomePage
 * - 新建表单改用 host-form.tsx 的 HostCreateForm（若已有就 import；没有就先用回调 props，不要空等）
 */
import { Label } from "@/react/components/ui/label";
import { Input } from "@/react/components/ui/input";
import {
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
import { usePointerDrag } from "@/react/lib/use-pointer-drag";
import { HostDragPreview, positionHostDragPreview, type HostDragItem } from "@/react/components/host-drag-preview";
import { HostCardContent, hostCardVariants } from "@/react/components/host-card";
import { HostScrollHint } from "@/react/components/host-scroll-hint";
import { HostSshConfigNotice } from "@/react/components/host-ssh-config-notice";
import { useHostCards } from "@/react/lib/use-host-cards";
import { hostCardSurfaceState, summarizeHostAgents, summarizeHostCards, type HostCardHighlight } from "@/utils/hostCardModel";
import { AgentCheckDialog } from "@/react/components/agent-check-dialog";
import { AgentFleetCheckDialog } from "@/react/components/agent-fleet-check-dialog";
import { openHostSetup } from "@/react/components/host-setup-dialog";
import { openHostRename } from "@/react/components/host-rename-dialog";
import { Button } from "@/react/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/react/components/ui/dialog";
import { FlashNotices } from "@/react/components/page";
import { isPrimaryModifier, shortcutLabel } from "@/react/lib/platform";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { readSettings, updateSettings, useSettings } from "@/react/state/settings";
import { UNGROUPED_ID, useSession } from "@/react/state/session";
import { useRegisterPageRefresh } from "@/react/state/page-refresh";
import { copyText } from "@/utils/clipboard";
import { formatErr } from "@/utils/format";

const PINNED_SECTION = "pinned";
const GROUP_NAME_RE = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;

export type HostHomePageProps = {
  /** 打开新建主机表单；groupId 空字符串表示未分组 / 不预选。 */
  onCreateHost?: (groupId?: string) => void;
  /** 打开新建分组（若未提供则用本页内置对话框）。 */
  onCreateGroup?: () => void;
};

type HostMenuState = {
  host: string;
  hosts: string[];
  x: number;
  y: number;
};

type GroupMenuState = {
  id: string;
  name: string;
  x: number;
  y: number;
};

type BlankMenuState = { x: number; y: number };

type InsertMark = {
  sectionId: string;
  target: string;
  after: boolean;
};

/** 分组拖拽：位移超过该值才算拖动，否则按点击处理 */
const GROUP_DRAG_THRESHOLD = 4;
/** 拖拽（分组 / 主机）贴近主内容区上下边缘多少像素时自动纵向滚动 */
const DRAG_SCROLL_EDGE = 48;
/** 自动纵向滚动每帧像素 */
const DRAG_SCROLL_STEP = 12;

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

function clampMenuPos(x: number, y: number, w: number, h: number) {
  const maxX = window.innerWidth - w - 8;
  const maxY = window.innerHeight - h - 8;
  return {
    x: Math.max(8, Math.min(x, maxX)),
    y: Math.max(8, Math.min(y, maxY)),
  };
}

function MenuItem({
  label,
  onClick,
  danger = false,
  kbd,
}: {
  label: string;
  onClick: () => void;
  danger?: boolean;
  kbd?: string;
}) {
  return (
    <Button variant="menu"
      className={`h-auto justify-start py-2 ${
        danger ? "text-danger" : "text-ink"
      }`}
      onClick={onClick}
    >
      <span>{label}</span>
      {kbd ? <span className="text-xs text-muted">{kbd}</span> : null}
    </Button>
  );
}

function MenuDivider() {
  return <Separator className="my-1" />;
}

export function HostHomePage({ onCreateHost, onCreateGroup }: HostHomePageProps = {}) {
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
  const settings = useSettings();
  const [visibleHosts, setVisibleHosts] = useState<string[]>([]);
  const hostCards = useHostCards(session.hosts.map(host => host.name), visibleHosts);
  const latestAgentVersion = useQuery({
    queryKey: ["agent-latest"], queryFn: () => api.agentLatestVersion(), staleTime: Infinity,
  });
  const latestVersion = latestAgentVersion.data?.trim().replace(/^v/, "");
  const searchRef = useRef<HTMLInputElement>(null);
  const suppressClick = useRef(false);
  const insertMarkRef = useRef<InsertMark | null>(null);
  const dropTargetRef = useRef<string | null>(null);
  const rackRef = useRef<HTMLDivElement>(null);
  const rackColumns = useHostRackColumns(rackRef);
  const scrollRef = useRef<HTMLDivElement>(null);
  const groupInsertRef = useRef<RackDropMark | null>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const previewPointRef = useRef({ x: 0, y: 0 });
  const { startDrag } = usePointerDrag();
  const [dragItem, setDragItem] = useState<HostDragItem | null>(null);

  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState<HostCardHighlight | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [selectionSection, setSelectionSection] = useState<string | null>(null);
  const [preferredGroupId, setPreferredGroupId] = useState<string>("");
  const [insertMark, setInsertMark] = useState<InsertMark | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [draggingGroupId, setDraggingGroupId] = useState<string | null>(null);
  const [groupInsert, setGroupInsert] = useState<RackDropMark | null>(null);

  const [hostMenu, setHostMenu] = useState<HostMenuState | null>(null);
  const [groupMenu, setGroupMenu] = useState<GroupMenuState | null>(null);
  const [blankMenu, setBlankMenu] = useState<BlankMenuState | null>(null);
  const [moveSubOpen, setMoveSubOpen] = useState(false);

  const [deletingHosts, setDeletingHosts] = useState<string[] | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const deletingBusyRef = useRef(false);
  const [groupSettings, setGroupSettings] = useState<{
    id: string;
    name: string;
    boardTitle: string;
  } | null>(null);
  const [rackSettings, setRackSettings] = useState<{ id: string; name: string } | null>(null);
  const [groupSettingsBusy, setGroupSettingsBusy] = useState(false);
  const [deleteGroupConfirm, setDeleteGroupConfirm] = useState<{
    id: string;
    name: string;
    detail: string;
  } | null>(null);
  const [checkHost, setCheckHost] = useState("");
  const [isAgentPickerOpen, setIsAgentPickerOpen] = useState(false);
  const flash = useFlashMessage();
  const { showToast, showError } = flash;

  const keyword = query.trim().toLowerCase();

  const sections = useMemo(() => {
    const pinnedNames = session.pinned;
    const pinnedHosts = pinnedNames
      .map((name) => session.hosts.find((host) => host.name === name))
      .filter((host): host is sshconfig.HostConfig => !!host);
    const groups = [...session.groups].sort((a, b) => a.order - b.order);
    const list: Section[] = [
      { id: PINNED_SECTION, name: "置顶", isPinned: true, hosts: pinnedHosts },
      ...groups.map((group) => ({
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
        if (section.id === UNGROUPED_ID) return dragging;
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
        return section.id === UNGROUPED_ID && dragging;
      });
  }, [keyword, session, dragging]);

  const migrateGroups = useMemo(
    () => [...session.groups].sort((a, b) => a.order - b.order),
    [session.groups],
  );

  const groupRacks = useMemo(
    () => reconcileHostRacks(settings.hostHomeRacks, migrateGroups.map((group) => group.id)),
    [settings.hostHomeRacks, migrateGroups],
  );

  function closeAllMenus() {
    setHostMenu(null);
    setGroupMenu(null);
    setBlankMenu(null);
    setMoveSubOpen(false);
  }

  function requestCreateHost(groupId?: string) {
    closeAllMenus();
    const gid = groupId === undefined ? preferredGroupId : groupId;
    if (onCreateHost) {
      onCreateHost(gid || undefined);
      return;
    }
    showToast("请在 entry 接入 HostCreateForm（见文件顶部 INTEGRATION）");
  }

  function requestCreateGroup() {
    closeAllMenus();
    if (onCreateGroup) {
      onCreateGroup();
      return;
    }
    showToast("请在 App 接入新建分组抽屉（见文件顶部 INTEGRATION）");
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
    if (dragged === target) return;
    if (sectionId === PINNED_SECTION) {
      const names = session.pinned.filter(Boolean);
      if (!names.includes(dragged) || !names.includes(target)) return;
      const next = names.filter((name) => name !== dragged);
      let index = next.indexOf(target);
      if (index < 0) return;
      if (after) index += 1;
      next.splice(index, 0, dragged);
      session.reorderPinned(next);
      return;
    }
    if (sectionId === UNGROUPED_ID) return;
    const group = session.groups.find((item) => item.id === sectionId);
    if (!group) return;
    const names = (group.hosts || []).filter(Boolean);
    if (!names.includes(dragged) || !names.includes(target)) return;
    const next = names.filter((name) => name !== dragged);
    let index = next.indexOf(target);
    if (index < 0) return;
    if (after) index += 1;
    next.splice(index, 0, dragged);
    const same =
      next.length === names.length && next.every((name, i) => name === names[i]);
    if (same) return;
    await api.reorderGroupHosts(sectionId, next);
    await session.refresh();
  }

  async function moveHostToGroup(host: string, groupId: string) {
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
      await api.assignHost(host, target);
      await session.refresh();
      const label = target
        ? session.groups.find((g) => g.id === target)?.name || "分组"
        : "未分组";
      showToast(`已将 ${host} 移至「${label}」`);
    } catch (err) {
      showError(`移动失败: ${formatErr(err)}`);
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

  /**
   * 拖拽贴近主内容区上下边缘时纵向自动滚动（分组拖拽、主机拖拽共用）。
   * getY 返回最新指针纵坐标；真正滚动后调用 onScrolled 重算落点。返回停止函数。
   */
  function startEdgeAutoScroll(getY: () => number, onScrolled: () => void) {
    const scroller = scrollRef.current;
    let frame = 0;
    function tick() {
      if (scroller) {
        const rect = scroller.getBoundingClientRect();
        const y = getY();
        let delta = 0;
        if (y < rect.top + DRAG_SCROLL_EDGE) {
          delta = -DRAG_SCROLL_STEP;
        } else if (y > rect.bottom - DRAG_SCROLL_EDGE) {
          delta = DRAG_SCROLL_STEP;
        }
        if (delta !== 0) {
          const before = scroller.scrollTop;
          scroller.scrollTop += delta;
          if (scroller.scrollTop !== before) onScrolled();
        }
      }
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }

  function onHostPointerDown(
    event: ReactPointerEvent<HTMLDivElement>,
    sectionId: string,
    hostName: string,
  ) {
    if (event.button !== 0) return;
    if (isAdditiveSelect(event) || event.shiftKey) return;
    let lastX = event.clientX;
    let lastY = event.clientY;
    let stopAutoScroll: (() => void) | null = null;

    function updateHostTarget(clientX: number, clientY: number) {
      // 同组排序线
      const sortNode = document
        .elementFromPoint(clientX, clientY)
        ?.closest("[data-host-sort]") as HTMLElement | null;
      if (sortNode) {
        const groupId = sortNode.dataset.hostGroup || "";
        const target = sortNode.dataset.hostSort || "";
        if (groupId && target && groupId === sectionId && target !== hostName) {
          // 未分组不支持组内排序
          if (groupId !== UNGROUPED_ID) {
            const rect = sortNode.getBoundingClientRect();
            const after = clientX > rect.left + rect.width / 2;
            const next = { sectionId: groupId, target, after };
            insertMarkRef.current = next;
            setInsertMark((previous) => previous?.sectionId === next.sectionId && previous.target === next.target && previous.after === next.after ? previous : next);
            dropTargetRef.current = null;
            setDropTargetId(null);
            return;
          }
        }
      }

      insertMarkRef.current = null;
      setInsertMark(null);

      // 跨组 / 置顶投放
      const dropNode = document
        .elementFromPoint(clientX, clientY)
        ?.closest("[data-drop-group]") as HTMLElement | null;
      const dropId = dropNode?.dataset.dropGroup || null;
      if (dropId && dropId !== sectionId) {
        dropTargetRef.current = dropId;
        setDropTargetId(dropId);
        return;
      }
      dropTargetRef.current = null;
      setDropTargetId(null);
    }

    startDrag(event, {
      threshold: 6,
      onStart() {
        closeAllMenus();
        previewPointRef.current = { x: lastX, y: lastY };
        suppressClick.current = true;
        setDragging(true);
        setDragItem({ kind: "host", name: hostName, sectionId });
        stopAutoScroll = startEdgeAutoScroll(() => lastY, () => updateHostTarget(lastX, lastY));
        return () => stopAutoScroll?.();
      },
      onMove(x, y) {
        lastX = x;
        lastY = y;
        previewPointRef.current = { x, y };
        positionHostDragPreview(previewRef.current, previewPointRef.current);
        updateHostTarget(x, y);
      },
      onFinish(cancelled) {
        stopAutoScroll?.();
        const mark = insertMarkRef.current;
        const dropId = dropTargetRef.current;
        insertMarkRef.current = null;
        dropTargetRef.current = null;
        setInsertMark(null);
        setDropTargetId(null);
        setDragging(false);
        setDragItem(null);
        // Release click suppression independently of backend response time.
        setTimeout(() => { suppressClick.current = false; }, 0);
        if (cancelled) return;
        void (async () => {
          try {
            if (mark && mark.sectionId === sectionId) {
              await reorderNear(sectionId, hostName, mark.target, mark.after);
            } else if (dropId === PINNED_SECTION) {
              await pinHostByDrop(hostName);
            } else if (dropId && dropId !== sectionId) {
              await moveHostToGroup(hostName, dropId);
            }
          } catch (err) {
            showError(formatErr(err));
          }
        })();
      },
    });
  }

  function isSortableGroup(section: Section) {
    if (section.id === PINNED_SECTION) return false;
    if (section.id === UNGROUPED_ID) return false;
    return true;
  }

  /** 布局落地：写 UI 偏好，并按「从上到下、从左到右」展开同步分组 order */
  async function persistGroupRows(nextRacks: HostRack[]) {
    updateSettings({ hostHomeRacks: nextRacks });
    const flat = nextRacks.flatMap((rack) => rack.groups);
    const current = migrateGroups.map((group) => group.id);
    const same = flat.length === current.length && flat.every((id, i) => id === current[i]);
    if (same) return;
    // 分组不允许嵌套（groups.MaxDepth=1），全部是顶层，父级传空
    await api.reorderGroups("", flat);
    await session.refresh();
  }

  async function moveGroupTo(dragged: string, mark: RackDropMark) {
    const nextRacks = moveGroupInRacks(groupRacks, dragged, mark, crypto.randomUUID());
    if (JSON.stringify(nextRacks) === JSON.stringify(groupRacks)) return;
    await persistGroupRows(nextRacks);
  }

  function onGroupHeadPointerDown(
    event: ReactPointerEvent<HTMLButtonElement>,
    section: Section,
  ) {
    if (event.button !== 0) return;
    if (!isSortableGroup(section)) return;
    // 筛选时只看到部分分组，禁止排序
    if (keyword) return;
    const rack = rackRef.current;
    if (!rack) return;
    const draggedId = section.id;
    let lastX = event.clientX;
    let lastY = event.clientY;
    let stopAutoScroll: (() => void) | null = null;

    function setMark(next: RackDropMark | null) {
      if (next?.kind === "block" && next.target === draggedId) next = null;
      groupInsertRef.current = next;
      setGroupInsert((previous) => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
    }

    // 落点判定：
    // 1. 指针在「新建一排」落区内或其下方 → 追加新排
    // 2. 固定置顶机柜隐藏时，允许在第一个可见普通机柜前插入新排
    // 3. 否则找指针所在的排：最后一个顶部在指针上方的排（排下方空白到下一排之前都算该排）
    // 4. 指针在该排底部与下一排顶部之间的间隙 → 在两排之间插入新排
    // 5. 否则在该排内：先按块顶部分子行（排内折行），再按 x 与块中线比较求插入点
    // 排号取 data-rack-row（groupRacks 下标）；筛选和隐藏空机柜不会改变身份
    function updateInsert(clientX: number, clientY: number) {
      const bounds = scrollRef.current?.getBoundingClientRect();
      if (!bounds || clientX < bounds.left || clientX > bounds.right || clientY < bounds.top || clientY > bounds.bottom) {
        setMark(null);
        return;
      }
      const rowEls = Array.from(rack!.querySelectorAll<HTMLElement>("[data-rack-row]"));
      const newRowEl = rack!.querySelector<HTMLElement>("[data-rack-new-row]");
      if (newRowEl && clientY >= newRowEl.getBoundingClientRect().top) {
        setMark({ kind: "newRow", beforeRow: groupRacks.length - 1 });
        return;
      }
      if (rowEls.length === 0) {
        setMark(null);
        return;
      }
      if (Number(rowEls[0]!.dataset.rackRow) > 0 && clientY < rowEls[0]!.getBoundingClientRect().top) {
        setMark({ kind: "newRow", beforeRow: Number(rowEls[0]!.dataset.rackRow) });
        return;
      }

      let rowIndex = 0;
      for (let i = 0; i < rowEls.length; i++) {
        if (clientY >= rowEls[i]!.getBoundingClientRect().top) rowIndex = i;
      }
      const rowEl = rowEls[rowIndex]!;
      const rowRect = rowEl.getBoundingClientRect();
      const hasNextRow = rowIndex < rowEls.length - 1;
      if (clientY > rowRect.bottom && hasNextRow) {
        setMark({ kind: "newRow", beforeRow: Number(rowEls[rowIndex + 1]!.dataset.rackRow) });
        return;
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
        setMark({ kind: "rack", rackId: groupRacks[Number(rowEl.dataset.rackRow)]!.id });
        return;
      }
      for (const block of targetLine.blocks) {
        if (clientX < block.rect.left + block.rect.width / 2) {
          setMark({ kind: "block", target: block.el.dataset.groupSortable || "", after: false });
          return;
        }
      }
      const last = targetLine.blocks[targetLine.blocks.length - 1]!;
      setMark({ kind: "block", target: last.el.dataset.groupSortable || "", after: true });
    }

    startDrag(event, {
      threshold: GROUP_DRAG_THRESHOLD,
      onStart() {
        closeAllMenus();
        previewPointRef.current = { x: lastX, y: lastY };
        suppressClick.current = true;
        setDraggingGroupId(draggedId);
        setDragItem({ kind: "group", name: section.name, sectionId: section.id });
        stopAutoScroll = startEdgeAutoScroll(() => lastY, () => updateInsert(lastX, lastY));
        return () => stopAutoScroll?.();
      },
      onMove(x, y) {
        lastX = x;
        lastY = y;
        previewPointRef.current = { x, y };
        positionHostDragPreview(previewRef.current, previewPointRef.current);
        updateInsert(x, y);
      },
      onFinish(cancelled) {
        stopAutoScroll?.();
        const mark = groupInsertRef.current;
        setMark(null);
        setDraggingGroupId(null);
        setDragItem(null);
        setTimeout(() => { suppressClick.current = false; }, 0);
        if (!cancelled && mark) {
          void moveGroupTo(draggedId, mark).catch((err) => showError(`调整分组顺序失败: ${formatErr(err)}`));
        }
      },
    });
  }

  async function confirmDeleteHosts() {
    if (!deletingHosts?.length || deletingBusyRef.current) return;
    deletingBusyRef.current = true;
    setDeletingBusy(true);
    const remaining = [...deletingHosts];
    try {
      while (remaining.length) {
        await api.deleteHost(remaining[0]!);
        remaining.shift();
      }
      setDeletingHosts(null);
      setSelected([]);
      await session.refresh();
      showToast("已删除");
    } catch (err) {
      setDeletingHosts(remaining);
      await session.refresh().catch(() => {});
      showError(`删除失败: ${formatErr(err)}`);
    } finally {
      deletingBusyRef.current = false;
      setDeletingBusy(false);
    }
  }

  async function saveGroupSettings() {
    if (!groupSettings || groupSettingsBusy) return;
    const id = groupSettings.id.trim();
    if (!id || id === UNGROUPED_ID) return;
    const nextName = groupSettings.name.trim();
    if (!nextName) {
      showError("分组名称不能为空");
      return;
    }
    if (!GROUP_NAME_RE.test(nextName)) {
      showError("只允许英文字母、数字和短横线，例如 cdcp-main 或 01-cdcp-main");
      return;
    }
    setGroupSettingsBusy(true);
    try {
      const g = session.groups.find((item) => item.id === id);
      let effectiveID = id;
      if (!g || g.name !== nextName) {
        effectiveID = await api.renameGroup(id, nextName);
      }
      // 改名会换 id：首页排布里同步替换，分组留在原位
      if (effectiveID !== id) {
        const racks = readSettings().hostHomeRacks.map((rack) => ({
          ...rack, groups: rack.groups.map((item) => item === id ? effectiveID : item),
        }));
        updateSettings({ hostHomeRacks: racks });
      }
      const nextBoard = groupSettings.boardTitle.trim();
      const curBoard = (g?.boardTitle || "").trim();
      if (nextBoard !== curBoard) {
        await api.setBoardTitle(effectiveID, nextBoard);
      }
      setGroupSettings(null);
      await session.refresh();
      showToast("已保存");
    } catch (err) {
      showError(`保存失败: ${formatErr(err)}`);
    } finally {
      setGroupSettingsBusy(false);
    }
  }

  async function openDeleteGroup(id: string, name: string) {
    let detail = `确定删除分组「${name}」及其全部子分组？子树内主机将回到未分组，主机本身不会被删除。`;
    try {
      const stats = await api.previewDeleteGroup(id);
      detail = `确定删除分组「${name}」？\n将删除 ${stats.groupCount} 个分组（含自身与子分组），${stats.hostCount} 台主机回到未分组。主机本身不会被删除。`;
    } catch {
      /* 预览失败仍允许确认删除 */
    }
    setDeleteGroupConfirm({ id, name, detail });
  }

  async function confirmDeleteGroup() {
    if (!deleteGroupConfirm) return;
    const { id, name } = deleteGroupConfirm;
    try {
      await api.deleteGroup(id);
      setDeleteGroupConfirm(null);
      await session.refresh();
      showToast(`已删除分组 ${name}`);
    } catch (err) {
      showError(`删除失败: ${formatErr(err)}`);
    }
  }

  // 快捷键：⌘F 筛选
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (hostMenu || groupMenu || blankMenu) {
          closeAllMenus();
          return;
        }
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blankMenu, groupMenu, highlight, hostMenu]);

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

  const rackLayoutKey = JSON.stringify([rackColumns, groupRacks, sections.map((section) => [section.id, section.hosts.map((host) => host.name)])]);
  useHostRackMotion({
    root: rackRef,
    viewport: scrollRef,
    layoutKey: rackLayoutKey,
    isEnabled: !dragItem && !isRefreshing,
    revealKey: JSON.stringify([rackColumns, keyword]),
  });

  useEffect(() => {
    const scroller = scrollRef.current;
    const rack = rackRef.current;
    if (!scroller || !rack) return;
    const shown = new Set<HTMLElement>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) shown.add(entry.target as HTMLElement);
        else shown.delete(entry.target as HTMLElement);
      }
      setVisibleHosts([...new Set([...shown].map((card) => card.dataset.hostSort!))]);
    }, { root: scroller, rootMargin: "200px 0px" });
    rack.querySelectorAll<HTMLElement>("[data-host-sort]").forEach((card) => observer.observe(card));
    return () => observer.disconnect();
  }, [rackLayoutKey]);

  function renderSection(section: Section) {
    const status = summarizeHostCards(section.hosts.map(host => host.name), hostCards.entries, hostCards.now);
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
        className="host-rack-block relative min-w-0 max-w-full rounded-panel transition-[background-color,opacity] duration-(--duration-base) ease-standard data-drag-source:opacity-45 data-[drop-active=true]:bg-accent-soft data-[drop-active=true]:outline-2 data-[drop-active=true]:-outline-offset-2 data-[drop-active=true]:outline-accent motion-reduce:transition-none"
        style={{ gridColumn: `span ${columns}` }}
        data-drag-source={draggingGroupId === section.id || undefined}
        data-drop-group={section.id}
        data-drop-active={isDrop ? "true" : undefined}
        data-group-sortable={sortable ? section.id : undefined}
      >
        {insertSide ? (
          <div className="host-rack-insert absolute top-0 bottom-0 w-[3px] bg-accent [box-shadow:0_0_0_2px_var(--color-accent-soft)] data-[side=before]:left-[calc(var(--gap-card)/-2-1.5px)] data-[side=after]:right-[calc(var(--gap-card)/-2-1.5px)]" data-side={insertSide} />
        ) : null}
        <Button variant="row"
          data-group-head
          className={`h-9 min-w-0 touch-none gap-2 rounded-control px-3 hover:bg-item-hover hover:text-ink ${sortable ? "cursor-grab" : ""}`}
          onPointerDown={(event) => onGroupHeadPointerDown(event, section)}
          onContextMenu={(event) => {
            if (section.isPinned) return;
            event.preventDefault();
            event.stopPropagation();
            closeAllMenus();
            const next = clampMenuPos(event.clientX, event.clientY, 180, 220);
            setGroupMenu({
              id: section.id,
              name: section.name,
              x: next.x,
              y: next.y,
            });
          }}
          onClick={() => {
            if (suppressClick.current) return;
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
          <span className="host-group-count shrink-0 text-xs tabular-nums text-muted">
            {section.hosts.length} 台
          </span>
          {status.attention > 0 ? (
            <span className="host-group-attention ml-auto shrink-0 text-[12px] font-normal text-warn data-[tone=danger]:text-danger" data-tone={status.danger > 0 ? "danger" : undefined}>
              {status.attention} 异常
            </span>
          ) : null}
        </Button>

        <div className="host-card-stack grid gap-(--gap-card)" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {section.hosts.length === 0 && !keyword ? (
            <p className="m-0 flex h-10 items-center px-2 text-muted">
              {dragging ? (isDrop ? "松开鼠标，移入此分组" : "拖拽主机到这里") : "没有主机"}
            </p>
          ) : null}
          {section.hosts.map((host) => {
            const selectedRow = selected.includes(host.name);
            const surface = hostCardSurfaceState(
              hostCards.entries[host.name],
              hostCards.now,
              highlight,
              latestAgentVersion.data,
            );
            const mark =
              insertMark?.sectionId === section.id &&
              insertMark.target === host.name
                ? insertMark.after
                  ? "after"
                  : "before"
                : null;
            return (
              <Card variant="plain"
                key={`${section.id}-${host.name}`}
                data-host-row
                data-drag-source={dragItem?.kind === "host" && dragItem.name === host.name && dragItem.sectionId === section.id || undefined}
                data-host-sort={host.name}
                data-host-group={section.id}
                data-pin-host={section.isPinned ? host.name : undefined}
                data-host-axis="x"
                data-host-tone={surface.tone}
                data-host-dimmed={surface.isDimmed || undefined}
                tabIndex={0}
                role="group"
                aria-label={`${host.name} 主机${selectedRow ? "，已选中" : ""}`}
                className={hostCardVariants({ tone: surface.tone, isSelected: selectedRow, isDimmed: surface.isDimmed })}
                onPointerDown={(event) =>
                  onHostPointerDown(event, section.id, host.name)
                }
                onClick={(event) => {
                  if (suppressClick.current) return;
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
                  const hosts = selected.includes(host.name)
                    ? selected.slice()
                    : [host.name];
                  if (!selected.includes(host.name)) {
                    setSelected([host.name]);
                    setSelectionSection(section.id);
                  }
                  closeAllMenus();
                  const next = clampMenuPos(
                    event.clientX,
                    event.clientY,
                    200,
                    hosts.length > 1 ? 260 : 520,
                  );
                  setHostMenu({
                    host: host.name,
                    hosts,
                    x: next.x,
                    y: next.y,
                  });
                }}
              >
                {mark === "before" ? (
                  <div className="host-rack-host-insert pointer-events-none absolute inset-y-2 left-0 w-0.5 rounded-[1px] bg-accent motion-safe:animate-[motion-fade-in_var(--duration-base)_var(--ease-out)]" data-side="before" />
                ) : null}
                {mark === "after" ? (
                  <div className="host-rack-host-insert pointer-events-none absolute inset-y-2 right-0 w-0.5 rounded-[1px] bg-accent motion-safe:animate-[motion-fade-in_var(--duration-base)_var(--ease-out)]" data-side="after" />
                ) : null}
                <HostCardContent name={host.name} entry={hostCards.entries[host.name]} now={hostCards.now}
                  latestAgentVersion={latestAgentVersion.data}
                  osRelease={session.osRelease[host.name]} onEdit={() => session.setEditingHost(host.name)} />
              </Card>
            );
          })}
        </div>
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
        {showGapLine ? <div className="host-rack-lane-insert absolute left-0 right-0 top-[calc(var(--gap-section)_/_-2_-_1.5px)] h-[3px] bg-accent [box-shadow:0_0_0_2px_var(--color-accent-soft)]" /> : null}
        <Button variant="plain"
          className="group/rack-name flex h-6 w-fit max-w-full items-center gap-2 rounded-control px-1 text-xs text-muted hover:bg-item-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent-focus"
          aria-label={`设置机柜名称：${rackName}`} data-tip="设置机柜名称"
          onClick={() => setRackSettings({ id: row.rack.id, name: row.rack.name })}>
          <span className="truncate">{rackName}</span><Pencil size={12} className="shrink-0 opacity-0 group-hover/rack-name:opacity-100 group-focus-visible/rack-name:opacity-100" />
        </Button>
        <div className="host-rack-lane relative grid items-start gap-(--gap-card) data-[rack-active=true]:rounded-panel data-[rack-active=true]:outline-2 data-[rack-active=true]:outline-offset-2 data-[rack-active=true]:outline-accent" style={{ gridTemplateColumns: `repeat(${rackColumns}, minmax(0, 1fr))` }}
          data-rack-active={groupInsert?.kind === "rack" && groupInsert.rackId === row.rack.id || undefined}>
          {row.sections.map((section) => renderSection(section))}
          {!row.sections.length ? <div className="host-rack-empty flex items-center justify-center w-(--host-rack-column) max-w-full min-h-14 border border-dashed border-line-strong rounded-panel text-muted">拖动分组到此机柜</div> : null}
        </div>
      </section>
    );
  }

  const fleetNames = [...new Set(keyword
    ? sections.filter(section => !section.isPinned).flatMap(section => section.hosts.map(host => host.name))
    : session.hosts.map(host => host.name))];
  const fleetStatus = summarizeHostCards(fleetNames, hostCards.entries, hostCards.now);
  const agentStatus = summarizeHostAgents(fleetNames, hostCards.entries, hostCards.now, latestAgentVersion.data);

  const summaryValues = "host-home-summary-values flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[12px] leading-5 text-muted tabular-nums [&_span]:whitespace-nowrap [&_strong]:text-[14px] [&_strong]:font-semibold [&_span:not([data-tone])_strong]:text-ink";

  function renderHighlightCount(id: HostCardHighlight, label: string, count: number, tone: "warn" | "danger" | "info") {
    const isActive = highlight === id;
    return <Button variant="unstyled" className="host-home-summary-toggle -my-[3px] -mx-1.5 py-[3px] px-1.5 rounded-control whitespace-nowrap cursor-pointer enabled:not-aria-pressed:hover:bg-item-hover aria-pressed:bg-item-selected focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-default data-[tone=empty]:text-muted data-[tone=warn]:text-warn data-[tone=danger]:text-danger data-[tone=info]:text-info"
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

  return (
    <div
      className={`host-home-page [--gap-card:12px] [--gap-section:12px] [--spacing-section:12px] flex h-full min-h-0 flex-col ${dragItem ? "host-home-dragging select-none" : ""}`}
      onContextMenu={(event) => {
        const el = (event.target as HTMLElement).closest(
          "[data-group-head], [data-host-row], .host-home-toolbar, button, input, textarea",
        );
        if (el) return;
        event.preventDefault();
        closeAllMenus();
        const next = clampMenuPos(event.clientX, event.clientY, 220, 100);
        setBlankMenu(next);
      }}
    >
      <div className="content-float relative flex min-w-0 flex-1 flex-col pt-4">
      <FlashNotices flash={flash} />
      <header className="uiux-page-tools drag-region mx-4 mb-3 flex min-h-8 shrink-0 flex-wrap items-center gap-3 border-b border-line pb-3">
        <h1 className="uiux-page-title shrink-0 text-[20px] leading-[1.4] font-semibold">全部主机</h1>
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
        <Button
          variant="secondary"
          aria-label="新建"
          data-tip="新建"
          aria-haspopup="menu"
          aria-expanded={!!blankMenu}
          className="w-8 shrink-0 p-0"
          onClick={(event) => {
            event.stopPropagation();
            const rect = event.currentTarget.getBoundingClientRect();
            closeAllMenus();
            setBlankMenu({ x: Math.max(8, rect.right - 180), y: rect.bottom + 4 });
          }}
        >
          <Plus size={18} aria-hidden="true" />
        </Button>
      </div>
      </header>

      <HostSshConfigNotice onOpen={() => session.setConfigSection("ssh")} />
      <div className="host-home-summary grid grid-cols-3 shrink-0 gap-3 my-0 mx-4" aria-label={keyword ? "匹配主机概况" : "全部主机概况"}>
        <Card variant="plain" className="host-home-summary-group min-w-0 rounded-control bg-raised px-4 py-3" role="group" aria-label="主机数量">
          <span className="host-home-summary-title block mb-1.5 text-muted text-[12px] leading-4.5">{keyword ? "匹配主机" : "主机"}</span>
          <div className={summaryValues}>
            <span><strong>{fleetNames.length}</strong> 台</span>
            {!keyword ? <span><strong>{session.groups.length}</strong> 个分组</span> : null}
          </div>
        </Card>
        <Card variant="plain" className="host-home-summary-group min-w-0 rounded-control bg-raised px-4 py-3" role="group" aria-label="主机状态">
          <span className="host-home-summary-title block mb-1.5 text-muted text-[12px] leading-4.5">主机状态</span>
          <div className={summaryValues}>
            <span className="data-[tone=ok]:text-success-text" data-tone={fleetStatus.normal > 0 ? "ok" : "empty"}>正常 <strong>{fleetStatus.normal}</strong></span>
            {renderHighlightCount("host-attention", "需关注", fleetStatus.attention, fleetStatus.danger > 0 ? "danger" : "warn")}
            {renderHighlightCount("host-unknown", "待确认", fleetStatus.unknown, "info")}
            {fleetStatus.unmonitored > 0 || highlight === "host-unmonitored"
              ? renderHighlightCount("host-unmonitored", "未监控", fleetStatus.unmonitored, "info") : null}
          </div>
        </Card>
        <Card variant="plain" className="host-home-summary-group host-home-summary-agent flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-control bg-raised px-4 py-3 [&>div]:min-w-0" role="group" aria-label="Agent">
          <div>
            <span className="host-home-summary-title host-home-summary-agent-title mb-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[12px] leading-4.5 text-muted">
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
          <Button className="bg-surface" onClick={() => setIsAgentPickerOpen(true)} disabled={fleetNames.length === 0}>检查 Agent</Button>
        </Card>
      </div>

      {/* 内容区左右下 16px 安全边距（顶部由工具行下内边距承担）；分组为机柜式块，按用户自定义的排纵向堆叠（docs/design/specification.md §9）。
          整块禁选：拖动超过阈值前浏览器已开始划选文字，事后再禁选清不掉选区 */}
      <div className="relative flex min-h-0 flex-1">
      <div
        ref={scrollRef}
        className="host-home-scroll focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2 relative flex min-h-0 flex-1 select-none flex-col gap-card overflow-auto px-4 pb-4 pt-3"
        role="region"
        aria-label="主机列表"
        tabIndex={0}
      >
        {keyword && sections.length === 0 ? (
          <p className="m-0 text-sm text-muted">无匹配主机</p>
        ) : null}
        {!keyword && sections.length === 0 ? (
          <p className="m-0 text-sm text-muted">暂无主机</p>
        ) : null}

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

      </div>
      <HostScrollHint viewport={scrollRef} content={rackRef} isDragging={!!dragItem} />
      </div>
      </div>

      {dragItem ? <HostDragPreview item={dragItem} elementRef={previewRef} pointRef={previewPointRef} /> : null}
      <span className="sr-only" role="status" aria-live="polite">{dragItem ? `${dragItem.name}，${dragHint}，按 Escape 取消` : ""}</span>

      {/* 空白 / 新建快捷菜单 */}
      {blankMenu ? (
        <CtxPortal x={blankMenu.x} y={blankMenu.y} onClose={closeAllMenus}>
          <MenuItem
            label="添加主机"
            onClick={() => requestCreateHost()}
          />
          <MenuItem
            label="新建分组"
            onClick={() => requestCreateGroup()}
          />
        </CtxPortal>
      ) : null}

      {/* 分组右键 */}
      {groupMenu ? (
        <CtxPortal x={groupMenu.x} y={groupMenu.y} onClose={closeAllMenus}>
          <MenuItem
            label="打开列表"
            onClick={() => {
              const id = groupMenu.id;
              closeAllMenus();
              session.openGroup(id);
            }}
          />
          {groupMenu.id !== UNGROUPED_ID ? (
            <>
              <MenuItem
                label="浏览器打开看板"
                onClick={() => {
                  const id = groupMenu.id;
                  closeAllMenus();
                  void api.openBoardInBrowser(id).catch((err) => {
                    showError(`打开看板失败: ${formatErr(err)}`);
                  });
                }}
              />
              <MenuItem
                label="复制看板链接"
                onClick={() => {
                  const id = groupMenu.id;
                  closeAllMenus();
                  void api
                    .listBoardURLs(id)
                    .then(async (urls) => {
                      const url = (urls || [])[0];
                      if (!url) throw new Error("无可用内网地址");
                      await copyText(url);
                      showToast("看板链接已复制");
                    })
                    .catch((err) => {
                      showError(`复制失败: ${formatErr(err)}`);
                    });
                }}
              />
            </>
          ) : null}
          {groupMenu.id !== UNGROUPED_ID ? (
            <>
              <MenuDivider />
              <MenuItem
                label="分组设置…"
                onClick={() => {
                  const id = groupMenu.id;
                  const name = groupMenu.name;
                  const g = session.groups.find((item) => item.id === id);
                  closeAllMenus();
                  setGroupSettings({
                    id,
                    name,
                    boardTitle: (g?.boardTitle || "").trim(),
                  });
                }}
              />
            </>
          ) : null}
          <MenuDivider />
          <MenuItem
            label="添加主机"
            onClick={() => {
              const gid = groupMenu.id === UNGROUPED_ID ? "" : groupMenu.id;
              requestCreateHost(gid);
            }}
          />
          {groupMenu.id !== UNGROUPED_ID ? (
            <>
              <MenuDivider />
              <MenuItem
                label="删除分组…"
                danger
                onClick={() => {
                  const { id, name } = groupMenu;
                  closeAllMenus();
                  void openDeleteGroup(id, name);
                }}
              />
            </>
          ) : null}
        </CtxPortal>
      ) : null}

      {/* 主机右键 */}
      {hostMenu ? (
        <CtxPortal
          x={hostMenu.x}
          y={hostMenu.y}
          onClose={closeAllMenus}
          wide
        >
          {hostMenu.hosts.length > 1 ? (
            <div className="px-3 py-1.5 text-xs text-muted">
              已选 {hostMenu.hosts.length} 台
            </div>
          ) : null}
          <MenuItem
            label="打开面板"
            onClick={() => {
              const hosts = hostMenu.hosts.slice();
              closeAllMenus();
              for (const name of hosts) session.openHost(name);
            }}
          />
          {/* 「打开」沿用当前横向标签（docs/design/specification.md §4.6 功能维度全局），文件 / 监控为指定标签的快捷入口 */}
          <MenuItem
            label="打开文件"
            onClick={() => {
              const hosts = hostMenu.hosts.slice();
              closeAllMenus();
              for (const name of hosts) session.openHost(name, "files");
            }}
          />
          <MenuItem
            label="打开监控"
            onClick={() => {
              const hosts = hostMenu.hosts.slice();
              closeAllMenus();
              for (const name of hosts) session.openHost(name, "monitor");
            }}
          />
          <MenuItem
            label="打开终端"
            onClick={() => {
              const hosts = hostMenu.hosts.slice();
              closeAllMenus();
              setSelected([]);
              void api
                .openHostsInTerminal(hosts, settings.terminalOpenMode, settings.terminalApp)
                .catch((err) => showError(`终端打开失败: ${formatErr(err)}`));
            }}
          />
          {hostMenu.hosts.length <= 1 ? (
            <>
              <MenuItem
                label="初始化"
                onClick={() => {
                  const name = hostMenu.host;
                  closeAllMenus();
                  openHostSetup(name);
                }}
              />
              <MenuDivider />
              <MenuItem
                label="重命名"
                onClick={() => {
                  const name = hostMenu.host;
                  closeAllMenus();
                  openHostRename(name);
                }}
              />
              <MenuItem
                label="编辑主机"
                onClick={() => {
                  const name = hostMenu.host;
                  closeAllMenus();
                  session.setEditingHost(name);
                }}
              />
              <MenuItem
                label="复制信息"
                onClick={() => {
                  const name = hostMenu.host;
                  closeAllMenus();
                  void api
                    .formatHostInfo(name)
                    .then((text) => copyText(text))
                    .then(() => showToast("已复制主机信息"))
                    .catch((err) => showError(`复制失败: ${formatErr(err)}`));
                }}
              />
              <MenuItem
                label="更新图标"
                onClick={() => {
                  const name = hostMenu.host;
                  closeAllMenus();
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
                  closeAllMenus();
                  const was = session.pinned.includes(name);
                  session.togglePin(name);
                  showToast(was ? `已取消置顶 ${name}` : `已置顶 ${name}`);
                }}
              />
              <div
                className="relative"
                onMouseEnter={() => setMoveSubOpen(true)}
                onMouseLeave={() => setMoveSubOpen(false)}
              >
                <Button variant="menu"
                  className="h-auto justify-between py-2"
                >
                  <span>迁移分组</span>
                  <span className="text-muted">›</span>
                </Button>
                {moveSubOpen ? (
                  <div className="absolute left-full top-0 z-[62] ml-1 max-h-[280px] min-w-[148px] overflow-y-auto rounded-panel border border-line bg-surface py-1">
                    <Button variant="menu"
                      className={`h-auto py-2 ${
                        session.groupIdOf(hostMenu.host) === ""
                          ? "bg-item-selected font-semibold text-item-selected-text"
                          : "hover:bg-item-hover"
                      }`}
                      onClick={() => {
                        const name = hostMenu.host;
                        closeAllMenus();
                        void moveHostToGroup(name, "");
                      }}
                    >
                      未分组
                    </Button>
                    {migrateGroups.map((g) => (
                      <Button variant="menu"
                        key={g.id}
                        type="button"
                        className={`h-auto py-2 ${
                          session.groupIdOf(hostMenu.host) === g.id
                            ? "bg-item-selected font-semibold text-item-selected-text"
                            : "hover:bg-item-hover"
                        }`}
                        onClick={() => {
                          const name = hostMenu.host;
                          closeAllMenus();
                          void moveHostToGroup(name, g.id);
                        }}
                      >
                        {g.name}
                      </Button>
                    ))}
                    {migrateGroups.length === 0 ? (
                      <div className="px-3 py-2 text-xs text-muted">
                        暂无分组，请先新建
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <MenuDivider />
              <MenuItem
                label="检查 Agent"
                onClick={() => {
                  const name = hostMenu.host;
                  closeAllMenus();
                  setCheckHost(name);
                }}
              />
              <MenuDivider />
              <MenuItem
                label="删除"
                danger
                onClick={() => {
                  const hosts = hostMenu.hosts.slice();
                  closeAllMenus();
                  setDeletingHosts(hosts);
                }}
              />
            </>
          ) : (
            <>
              <MenuDivider />
              <MenuItem
                label="删除"
                danger
                onClick={() => {
                  const hosts = hostMenu.hosts.slice();
                  closeAllMenus();
                  setDeletingHosts(hosts);
                }}
              />
            </>
          )}
        </CtxPortal>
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

      <Dialog
        open={!!deletingHosts}
        onOpenChange={(open) => !open && !deletingBusy && setDeletingHosts(null)}
      >
        <DialogContent>
          <DialogTitle>删除主机</DialogTitle>
          <DialogDescription>
            确定删除 {(deletingHosts || []).join("、")}？本机的 SSH 配置和主机指纹也会一并删除。
          </DialogDescription>
          <DialogFooter>
            <Button disabled={deletingBusy} onClick={() => setDeletingHosts(null)}>取消</Button>
            <Button disabled={deletingBusy} variant="danger" onClick={() => void confirmDeleteHosts()}>
              删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!groupSettings}
        onOpenChange={(open) => !open && setGroupSettings(null)}
      >
        <DialogContent>
          <DialogTitle>分组设置</DialogTitle>
          <Label className="mt-3 block text-sm text-muted">分组名称</Label>
          <Input
            className="mt-1 h-9 w-full rounded-control px-3"
            value={groupSettings?.name || ""}
            onChange={(event) =>
              setGroupSettings((prev) =>
                prev ? { ...prev, name: event.target.value } : prev,
              )
            }
          />
          <Label className="mt-3 block text-sm text-muted">看板标题</Label>
          <Input
            className="mt-1 h-9 w-full rounded-control px-3"
            value={groupSettings?.boardTitle || ""}
            placeholder="看板正中标题，可空"
            onChange={(event) =>
              setGroupSettings((prev) =>
                prev ? { ...prev, boardTitle: event.target.value } : prev,
              )
            }
          />
          <DialogFooter>
            <Button onClick={() => setGroupSettings(null)}>取消</Button>
            <Button
              variant="primary"
              disabled={groupSettingsBusy}
              onClick={() => void saveGroupSettings()}
            >
              {groupSettingsBusy ? "保存中" : "保存"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!deleteGroupConfirm}
        onOpenChange={(open) => !open && setDeleteGroupConfirm(null)}
      >
        <DialogContent>
          <DialogTitle>删除分组</DialogTitle>
          <DialogDescription className="whitespace-pre-wrap">
            {deleteGroupConfirm?.detail || ""}
          </DialogDescription>
          <DialogFooter>
            <Button onClick={() => setDeleteGroupConfirm(null)}>取消</Button>
            <Button variant="danger" onClick={() => void confirmDeleteGroup()}>
              删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isAgentPickerOpen ? <AgentFleetCheckDialog hosts={fleetNames} latestVersion={latestAgentVersion.data || ""}
        onClose={() => setIsAgentPickerOpen(false)} /> : null}
      <AgentCheckDialog host={checkHost} onClose={() => setCheckHost("")} />
    </div>
  );
}

function CtxPortal({
  x,
  y,
  onClose,
  children,
  wide = false,
}: {
  x: number;
  y: number;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const elRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!elRef.current) return;
    const rect = elRef.current.getBoundingClientRect();
    const next = clampMenuPos(x, y, rect.width, rect.height);
    elRef.current.style.left = `${next.x}px`;
    elRef.current.style.top = `${next.y}px`;
  }, [x, y]);

  return (
    <>
      <div
        className="fixed inset-0 z-[60]"
        onMouseDown={onClose}
        onContextMenu={(event) => {
          event.preventDefault();
          onClose();
        }}
      />
      <div
        ref={elRef}
        className={`fixed z-[61] rounded-panel border border-line bg-surface py-1 text-sm text-ink ${
          wide ? "min-w-[200px]" : "min-w-[180px]"
        }`}
        style={{ left: x, top: y }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        {children}
      </div>
    </>
  );
}

