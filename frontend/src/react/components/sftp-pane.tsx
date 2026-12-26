import { ChevronDown, ChevronLeft, ChevronRight, House, Monitor, Search } from "lucide-react";
import { fileTableOptions, fileSorting, kindOf, selectFileRow } from "@/utils/sftpTable";
import { useTable, type SortingState } from "@tanstack/react-table";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { ActionMenu, MenuItem, menuNavigation } from "@/react/components/ui/action-menu";
import { Label } from "@/react/components/ui/label";
import { Input } from "@/react/components/ui/input";
import { tableRowHeight } from "@/react/components/ui/table";
import { Button } from "@/react/components/ui/button";
import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from "react";
import type { monitor } from "@/api";
import { cn } from "@/react/lib/utils";
import { formatBytes } from "@/utils/format";
import { copyWithFeedback } from "@/react/lib/use-copy-feedback";
import { isPreviewableFileName } from "@/utils/textFile";
import { FileTypeIcon } from "@/react/components/file-type-icon";
import { useFlashMessage } from "@/react/lib/use-flash-message";

const DRAG_TYPE = "application/x-1pannel-sftp";

const copyLabels = {
  "copy-name": "文件名称",
  "copy-relative": "相对路径",
  "copy-absolute": "绝对路径",
  "copy-parent": "上级路径",
} as const;
type CopyAction = keyof typeof copyLabels;
type MenuAction = "open" | "send" | "remove" | "refresh" | "hidden" | "all" | "mkdir" | "mkfile" | CopyAction;

type Props = {
  side: "local" | "remote";
  title: string;
  cwd: string;
  rootPath: string;
  homePath: string;
  entries: monitor.FileEntry[];
  loading: boolean;
  error: string;
  canBack: boolean;
  canForward: boolean;
  acceptDrop: boolean;
  locked: boolean;
  isTransferReady: boolean;
  canRemove: boolean;
  canCreate: boolean;
  dropHint: string;
  onNavigate: (path: string) => void;
  onBack: () => void;
  onForward: () => void;
  onRefresh: () => void;
  onSend: (paths: string[]) => void;
  onReceive: (dir: string) => void;
  onDragBegin: (paths: string[]) => void;
  onDragEnd: () => void;
  onRemove?: (items: monitor.FileEntry[]) => void;
  onCreate?: (kind: "dir" | "file") => void;
  onHoverTarget?: (dir: string) => void;
  onOpenFile?: (entry: monitor.FileEntry) => void;
};

export function SftpPane(props: Props) {
  const copyFlash = useFlashMessage();
  const [filter, setFilter] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const anchor = useRef("");
  const [sorting, setSorting] = useState<SortingState>([{ id: "kind", desc: false }]);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [hot, setHot] = useState(false);
  const [hoverDir, setHoverDir] = useState("");
  const [dragging, setDragging] = useState<{ index: number; paths: Set<string> } | null>(null);
  const [ctx, setCtx] = useState<{ x: number; y: number } | null>(null);
  const pathScroll = useRef<HTMLDivElement>(null);
  const rowsEl = useRef<HTMLDivElement>(null);

  const segments = useMemo(() => pathSegments(props.side, props.cwd, props.rootPath), [props.side, props.cwd, props.rootPath]);

  const files = useMemo(() => {
    const keyword = filter.trim().toLowerCase();
    return props.entries.filter((entry) =>
      (showHidden || !entry.name.startsWith(".")) && entry.name.toLowerCase().includes(keyword),
    );
  }, [filter, props.entries, showHidden]);
  const order = useMemo(() => fileSorting(sorting), [sorting]);
  const table = useTable({
    ...fileTableOptions, data: files,
    state: { sorting: order }, onSortingChange: setSorting,
  });
  const { rows: shown, rowsById } = table.getRowModel();
  // 过滤和目录刷新后，表格仍可能持有已经不在当前行模型中的选择。
  const selected = table.getSelectedRowIds().filter(path => rowsById[path]);
  const [rowHeight] = useState(tableRowHeight);
  const virtual = useVirtualizer({
    count: shown.length,
    getScrollElement: () => rowsEl.current,
    estimateSize: () => rowHeight,
    overscan: 6,
    // 原生文件拖拽要让源行留在 DOM 中，才能收到 dragend。
    rangeExtractor: (range) => {
      const indices = defaultRangeExtractor(range);
      if (dragging && dragging.index < range.count && !indices.includes(dragging.index)) indices.push(dragging.index);
      return indices;
    },
  });

  const oneSelected = selected.length === 1 ? rowsById[selected[0]]?.original : undefined;
  const canPreviewFile = !!oneSelected && !oneSelected.isDir && isPreviewableFileName(oneSelected.name);
  const canOpen = !!oneSelected?.isDir || canPreviewFile;

  useEffect(() => {
    table.resetRowSelection();
    anchor.current = "";
    virtual.scrollToOffset(0);
    setFilter("");
    setEditing(false);
    setCtx(null);
    setHot(false);
    updateHover("");
  }, [props.cwd]);

  useEffect(() => {
    const el = pathScroll.current;
    if (!el || editing) return;
    const pinEnd = () => {
      el.scrollLeft = el.scrollWidth;
    };
    pinEnd();
    const observer = new ResizeObserver(pinEnd);
    observer.observe(el);
    return () => observer.disconnect();
  }, [props.cwd, segments, editing]);

  const previousRows = useRef(rowsById);
  useEffect(() => {
    const before = previousRows.current;
    previousRows.current = rowsById;
    const unchanged = (path: string) => rowsById[path] && before[path]?.original.revision === rowsById[path].original.revision;
    if (!unchanged(anchor.current)) anchor.current = "";
    if (table.getSelectedRowIds().some(path => !unchanged(path))) {
      table.setRowSelection(current => Object.fromEntries(Object.entries(current).filter(([path]) => unchanged(path))));
    }
  }, [rowsById, table]);

  function selectedItems() {
    return selected.map(path => rowsById[path]!.original);
  }

  function runMenu(action: MenuAction) {
    if (action in copyLabels) void copySelected(action as CopyAction);
    if (action === "mkdir") props.onCreate?.("dir");
    if (action === "mkfile") props.onCreate?.("file");
    if (action === "open" && oneSelected?.isDir) props.onNavigate(oneSelected.path);
    if (action === "open" && oneSelected && !oneSelected.isDir && isPreviewableFileName(oneSelected.name)) {
      props.onOpenFile?.(oneSelected);
    }
    if (action === "send" && selected.length) props.onSend(selected.slice());
    if (action === "remove") {
      const items = selectedItems();
      if (items.length) props.onRemove?.(items);
    }
    if (action === "refresh") props.onRefresh();
    if (action === "hidden") setShowHidden((value) => !value);
    if (action === "all") {
      table.resetRowSelection();
      table.toggleAllPageRowsSelected(true);
      anchor.current = shown[0]?.id ?? "";
    }
  }

  function copySelected(action: CopyAction) {
    const items = selectedItems();
    if (!items.length) return;
    const values = items.map((entry) => {
      if (action === "copy-name") return entry.name;
      if (action === "copy-absolute") return entry.path;
      const isWindowsPath = props.side === "local" && /^(?:[a-z]:\\|\\\\)/i.test(entry.path);
      const separator = isWindowsPath ? "\\" : "/";
      // 列表只展示当前目录的直接子项，相对路径保留 ./（Windows 为 .\）。
      if (action === "copy-relative") return `.${separator}${entry.name}`;
      const parent = entry.path.slice(0, -entry.name.length);
      if (parent === separator || /^[a-z]:[\\/]$/i.test(parent)) return parent;
      return parent.endsWith(separator) ? parent.slice(0, -1) : parent;
    });
    const text = (action === "copy-parent" ? [...new Set(values)] : values).join("\n");
    return copyWithFeedback(text, copyFlash, `已复制${copyLabels[action]}`);
  }

  function go(path: string) {
    if (!path || path === props.cwd) return;
    props.onNavigate(path);
  }

  function startEdit() {
    if (editing) return;
    setDraft(props.cwd || props.rootPath || "/");
    setEditing(true);
  }

  function commitPath() {
    setEditing(false);
    const next = draft.trim();
    if (!next || next === props.cwd) return;
    props.onNavigate(next);
  }

  function moveSel(delta: number) {
    if (!shown.length) return;
    const current = rowsById[selected[selected.length - 1]]?.getDisplayIndex() ?? -1;
    const index = Math.min(shown.length - 1, Math.max(0, current + delta));
    selectFileRow(shown[index], anchor);
    virtual.scrollToIndex(index, { align: "auto" });
  }

  function onKey(event: KeyboardEvent<HTMLElement>) {
    if (props.locked) return;
    const tag = (event.target as HTMLElement).tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "BUTTON") return;
    if (event.key === "Backspace" || event.key === "Delete") {
      event.preventDefault();
      if (props.canRemove && selected.length) {
        const items = selectedItems();
        if (items.length) props.onRemove?.(items);
      } else if (event.key === "Backspace") {
        props.onBack();
      }
      return;
    }
    if (event.key === "Enter" && oneSelected?.isDir) {
      props.onNavigate(oneSelected.path);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      moveSel(event.key === "ArrowDown" ? 1 : -1);
    }
  }

  function openCtx(event: MouseEvent) {
    setCtx({ x: event.clientX, y: event.clientY });
  }

  function canAccept(event: DragEvent) {
    if (props.locked) return false;
    const types = Array.from(event.dataTransfer?.types || []);
    const ours = types.includes(DRAG_TYPE);
    if (props.acceptDrop && ours && props.isTransferReady) return true;
    if (props.side === "remote" && types.includes("Files") && !ours) return true;
    return false;
  }

  function updateHover(dir: string) {
    setHoverDir(dir);
    props.onHoverTarget?.(dir);
  }

  const hint = hoverDir
    ? `放到「${hoverDir.split("/").filter(Boolean).pop() || hoverDir}」`
    : props.dropHint;

  let emptyText = "这个目录是空的";
  if (filter.trim()) emptyText = "没有匹配的文件";
  else if (!showHidden && props.entries.some((entry) => entry.name.startsWith("."))) {
    emptyText = "隐藏文件已收起，可在「操作」里打开";
  }

  const menu = (
    <MenuActions
      canCreate={props.canCreate}
      canRemove={props.canRemove}
      canOpen={canOpen && !props.locked}
      isLocked={props.locked}
      isTransferReady={props.isTransferReady}
      selectedCount={selected.length}
      shownCount={shown.length}
      showHidden={showHidden}
      onRun={runMenu}
    />
  );

  const actionsButton = useRef<HTMLButtonElement>(null);
  const [isActionsOpen, setActionsOpen] = useState(false);
  // 通栏被主机功能标签占用，标题条（本机 / 主机名、筛选、操作）留在各自栏顶部
  const titleBar = (
    <header className="flex h-10 min-w-0 shrink-0 items-center gap-2 px-3">
      <span className="flex min-w-0 flex-1 items-center gap-2 font-semibold text-ink">
        {props.side === "local" ? <Monitor size={18} strokeWidth={1.6} className="shrink-0 text-ink" aria-hidden /> : null}
        <span className="truncate">{props.title}</span>
      </span>
      <Label className="motion-field flex h-8 w-[132px] items-center gap-1 rounded-control px-2 text-muted">
        <Search size={14} strokeWidth={1.8} className="shrink-0" aria-hidden />
        <Input variant="unstyled"
          value={filter}
          placeholder="筛选"
          className="w-full bg-transparent text-sm text-ink outline-none"
          onChange={(event) => setFilter(event.target.value)}
          onKeyDown={(event) => event.stopPropagation()}
        />
      </Label>
      <Menu.Root open={isActionsOpen} onOpenChange={setActionsOpen} modal={false}>
        <Menu.Trigger asChild>
          <Button ref={actionsButton} variant="plain" className="flex h-8 items-center gap-1 rounded-control px-2 text-sm hover:bg-item-hover">
            操作
            <ChevronDown size={12} aria-hidden />
          </Button>
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content loop align="end" sideOffset={4} collisionPadding={4}
            {...menuNavigation(actionsButton, setActionsOpen)} inert={!isActionsOpen}
            className={cn(menuClass, "react-popup motion-popup z-50 max-h-(--radix-dropdown-menu-content-available-height) outline-none")}
            onKeyDown={(event) => event.stopPropagation()}>
            {menu}
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
    </header>
  );

  return (
    <section className="flex h-full min-h-0 min-w-0 flex-col outline-none" tabIndex={0} onKeyDown={onKey}>
      {titleBar}

      <div className="flex shrink-0 items-center gap-0.5 border-b border-line px-2 pb-2 pt-0.5">
        {[
          { label: "后退", icon: ChevronLeft, disabled: !props.canBack, onClick: props.onBack },
          { label: "前进", icon: ChevronRight, disabled: !props.canForward, onClick: props.onForward },
          { label: "用户根目录", icon: House, disabled: !props.homePath, onClick: () => go(props.homePath) },
        ].map(({ label, icon: Icon, disabled, onClick }) => (
          <Button key={label} variant="icon" aria-label={label} data-tip={label} disabled={disabled}
            className="size-8 text-ink disabled:cursor-default disabled:opacity-30" onClick={onClick}>
            <Icon size={16} strokeWidth={1.8} aria-hidden />
          </Button>
        ))}
        <div
          className={cn(
            "motion-field motion-field-quiet flex min-h-7 min-w-0 flex-1 items-center rounded-control px-1.5",
            editing ? "motion-field-active" : "cursor-text",
          )}
          onClick={editing ? undefined : startEdit}
        >
          {editing ? (
            <Input variant="unstyled"
              aria-label={props.side === "local" ? "本地路径" : "远程路径"}
              autoFocus
              onFocus={event => event.currentTarget.select()}
              value={draft}
              spellCheck={false}
              className="w-full bg-transparent px-0.5 py-1 text-sm outline-none"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.currentTarget.blur();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  setEditing(false);
                }
              }}
              onBlur={commitPath}
            />
          ) : (
            <div ref={pathScroll} className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto overflow-y-hidden">
              <Button variant="plain" className="inline-flex shrink-0 items-center gap-1 rounded-control px-1.5 py-1 text-sm text-ink hover:bg-item-hover hover:text-accent" onClick={(event) => { event.stopPropagation(); go(props.rootPath); }}>
                <FileTypeIcon isDir name={props.rootPath} />
                根目录
              </Button>
              {segments.map((seg, index) => (
                <span key={seg.path} className="flex shrink-0 items-center gap-0.5">
                  <span className="text-muted">›</span>
                  <Button variant="plain"
                    className={cn(
                      "inline-flex max-w-[200px] items-center gap-1 truncate rounded-control px-1.5 py-1 text-sm text-ink hover:bg-item-hover hover:text-accent",
                      index === segments.length - 1 && "font-semibold",
                    )}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (index === segments.length - 1) startEdit();
                      else go(seg.path);
                    }}
                  >
                    <FileTypeIcon isDir name={seg.name} />
                    {seg.name}
                  </Button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col bg-surface">
      {props.error ? <p className="mx-3 mt-1.5 text-xs text-danger">{props.error}</p> : null}

      <div
        className="relative flex min-h-0 flex-1 flex-col"
        {...(props.side === "remote" ? { "data-file-drop-target": "" } : {})}
        onDragEnter={(event) => {
          if (!canAccept(event)) return;
          setHot(true);
        }}
        onDragOver={(event) => {
          if (!canAccept(event)) return;
          event.preventDefault();
          if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
          setHot(true);
          const el = event.target instanceof Element ? event.target : null;
          if (!el?.closest("[data-row]")) updateHover("");
        }}
        onDragLeave={(event) => {
          const rel = event.relatedTarget as Node | null;
          if (rel && event.currentTarget.contains(rel)) return;
          setHot(false);
          updateHover("");
        }}
        onDrop={(event) => {
          if (!canAccept(event)) return;
          event.preventDefault();
          setHot(false);
          const types = Array.from(event.dataTransfer?.types || []);
          const external = types.includes("Files") && !types.includes(DRAG_TYPE);
          updateHover("");
          if (external) return;
          const target = props.cwd;
          if (!target) return;
          props.onReceive(target);
        }}
      >
        {props.loading ? <div className="absolute inset-x-0 top-0 z-[3] h-0.5 animate-pulse bg-accent" /> : null}
        <div className="grid h-table-head shrink-0 grid-cols-[minmax(120px,240px)_minmax(108px,148px)_64px_56px_minmax(0,1fr)] items-center gap-2 border-b border-line px-3 text-xs font-semibold text-muted">
          {table.getAllLeafColumns().map((column) => {
            const label = column.columnDef.header;
            if (typeof label !== "string") return null;
            const direction = column.getIsSorted();
            return (
              <Button key={column.id} variant="unstyled"
                className={cn("truncate text-left text-xs text-muted", column.id === "size" && "text-right")}
                onClick={column.getToggleSortingHandler()}>
                {label}{direction && (direction === "asc" ? " ↑" : " ↓")}
              </Button>
            );
          })}
          <span />
        </div>
        <div
          ref={rowsEl}
          className="relative min-h-0 flex-1 overflow-auto"
          onClick={() => {
            table.resetRowSelection();
            anchor.current = "";
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            openCtx(event);
          }}
        >
          {!props.loading && !props.error && shown.length === 0 ? <p className="px-4 py-7 text-sm text-muted">{emptyText}</p> : null}
          <div aria-hidden style={{ height: virtual.getTotalSize() }} />
          {virtual.getVirtualItems().map(({ index, start }) => {
            const row = shown[index];
            const entry = row.original;
            const isSelected = row.getIsSelected();
            return (
              <div
                key={row.id}
                ref={virtual.measureElement}
                data-index={index}
                style={{ top: start }}
                data-row=""
                data-path={entry.path}
                draggable={!props.locked}
                className={cn(
                  "absolute inset-x-0 grid h-table-row cursor-grab grid-cols-[minmax(120px,240px)_minmax(108px,148px)_64px_56px_minmax(0,1fr)] items-center gap-2 border-b border-line px-3 text-sm",
                  isSelected
                    ? "bg-item-selected font-semibold text-item-selected-text"
                    : "hover:bg-item-hover",
                  hoverDir === entry.path &&
                    !isSelected &&
                    "bg-accent-soft outline-1 -outline-offset-1 outline-accent",
                  dragging?.paths.has(entry.path) && "opacity-45",
                )}
                onClick={(event) => {
                  event.stopPropagation();
                  selectFileRow(row, anchor, event);
                }}
                onDoubleClick={() => {
                  if (props.locked) return;
                  if (entry.isDir) {
                    props.onNavigate(entry.path);
                    return;
                  }
                  if (isPreviewableFileName(entry.name)) {
                    props.onOpenFile?.(entry);
                    return;
                  }
                  selectFileRow(row, anchor);
                }}
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  if (!isSelected) selectFileRow(row, anchor);
                  openCtx(event);
                }}
                onDragStart={(event) => {
                  if (props.locked) {
                    event.preventDefault();
                    return;
                  }
                  const paths = isSelected ? selected : [entry.path];
                  if (!isSelected) selectFileRow(row, anchor);
                  setDragging({ index, paths: new Set(paths) });
                  event.dataTransfer.effectAllowed = "copy";
                  event.dataTransfer.setData(DRAG_TYPE, props.side);
                  event.dataTransfer.setData("text/plain", paths.join("\n"));
                  props.onDragBegin(paths);
                }}
                onDragEnd={() => {
                  setDragging(null);
                  setHot(false);
                  updateHover("");
                  props.onDragEnd();
                }}
                onDragOver={(event) => {
                  if (!canAccept(event)) return;
                  event.preventDefault();
                  event.stopPropagation();
                  setHot(true);
                  if (entry.isDir) updateHover(entry.path);
                  else updateHover("");
                }}
                onDrop={(event) => {
                  if (!canAccept(event)) return;
                  event.preventDefault();
                  event.stopPropagation();
                  setHot(false);
                  const types = Array.from(event.dataTransfer?.types || []);
                  const external = types.includes("Files") && !types.includes(DRAG_TYPE);
                  const target = entry.isDir ? entry.path : props.cwd;
                  updateHover("");
                  if (external || !target) return;
                  props.onReceive(target);
                }}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <FileTypeIcon name={entry.name} isDir={entry.isDir} />
                  <div className="min-w-0">
                    <div className={cn("truncate", entry.name.startsWith(".") && !isSelected && "text-muted")}>{entry.name}</div>
                    {entry.mode ? (
                      <div className="truncate font-mono text-xs leading-none text-muted">{entry.mode}</div>
                    ) : null}
                  </div>
                </div>
                <span className="truncate text-xs text-muted">{entry.modTime || "—"}</span>
                <span className="text-right text-xs tabular-nums text-muted">{entry.isDir ? "—" : formatBytes(entry.size)}</span>
                <span className="truncate text-xs text-muted">{kindOf(entry)}</span>
                <span />
              </div>
            );
          })}
        </div>
        <div className={cn("pointer-events-none absolute inset-2.5 z-[4] grid place-items-center rounded-surface border border-accent bg-accent-soft", hot ? "visible opacity-100" : "invisible opacity-0")}>
          <div className="text-center text-ink">
            <p className="text-base font-semibold">{hint}</p>
          </div>
        </div>
      </div>
      </div>

      {ctx && (
        <ActionMenu x={ctx.x} y={ctx.y} onClose={() => setCtx(null)} label="文件操作" className={menuClass}>
          {menu}
        </ActionMenu>
      )}
    </section>
  );
}

const menuClass = "min-w-[176px] overflow-y-auto rounded-panel border border-line bg-surface p-1 [&_button]:h-auto [&_button]:rounded-control [&_button]:px-2.5 [&_button]:py-1.5 [&_button]:text-sm [&_button:disabled]:opacity-35";

function MenuActions({
  canCreate,
  canRemove,
  canOpen,
  isLocked,
  isTransferReady,
  selectedCount,
  shownCount,
  showHidden,
  onRun,
}: {
  canCreate: boolean;
  canRemove: boolean;
  canOpen: boolean;
  isLocked: boolean;
  isTransferReady: boolean;
  selectedCount: number;
  shownCount: number;
  showHidden: boolean;
  onRun: (action: MenuAction) => void;
}) {
  return (
    <>
      {canCreate ? (
        <>
          <MenuItem label="创建目录" disabled={isLocked} onClick={() => onRun("mkdir")} />
          <MenuItem label="创建文件" disabled={isLocked} onClick={() => onRun("mkfile")} />
          <Menu.Separator className="mx-1.5 my-1 h-px bg-line" />
        </>
      ) : null}
      <MenuItem label="打开" disabled={!canOpen} onClick={() => onRun("open")} />
      <MenuItem label="传到对面" disabled={isLocked || !isTransferReady || !selectedCount} onClick={() => onRun("send")} />
      {canRemove ? <MenuItem label="删除" danger disabled={isLocked || !selectedCount} onClick={() => onRun("remove")} /> : null}
      <Menu.Separator className="mx-1.5 my-1 h-px bg-line" />
      {(Object.keys(copyLabels) as CopyAction[]).map((action) => (
        <MenuItem key={action} label={`复制${copyLabels[action]}`} disabled={!selectedCount} onClick={() => onRun(action)} />
      ))}
      <Menu.Separator className="mx-1.5 my-1 h-px bg-line" />
      <MenuItem label="刷新" onClick={() => onRun("refresh")} />
      <MenuItem label={showHidden ? "不显示隐藏文件" : "显示隐藏文件"} onClick={() => onRun("hidden")} />
      <MenuItem label="全选" disabled={!shownCount} onClick={() => onRun("all")} />
    </>
  );
}

function pathSegments(side: "local" | "remote", cwd: string, rootPath: string) {
  const raw = cwd || rootPath || "/";
  const parts = raw.split("/").filter(Boolean);
  const out: { name: string; path: string }[] = [];
  if (side === "local" && /^[A-Za-z]:/.test(parts[0] || "")) {
    let acc = parts[0] || "";
    out.push({ name: acc, path: `${acc}/` });
    for (let i = 1; i < parts.length; i++) {
      acc += `/${parts[i]}`;
      out.push({ name: parts[i] || "", path: acc });
    }
    return out;
  }
  let acc = "";
  for (const part of parts) {
    acc += `/${part}`;
    out.push({ name: part, path: acc });
  }
  return out;
}
