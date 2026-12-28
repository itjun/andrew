import { Command } from "cmdk";
import { useVirtualizer } from "@tanstack/react-virtual";
import { focusableRange, syncActiveOption, VIRTUAL_LIST_THRESHOLD } from "@/react/lib/virtual-range";
import { Button } from "@/react/components/ui/button";
import { Input } from "@/react/components/ui/input";
import { Search, X } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";
import { DistroBadge } from "./distro-badge";
import { cn } from "@/react/lib/utils";
import { detectAppOs } from "@/react/lib/platform";
import { filterHostChoices, hostShortcut, isDialogBusy, stepHostChoice } from "@/react/lib/host-shortcuts";
import { captureHostPreview, type HostPreview } from "@/react/lib/host-preview";
import { HOST_TOOLS, useSession } from "@/react/state/session";

const previewFrame = "relative aspect-[16/10] overflow-hidden rounded-control border border-line bg-surface";

type Picker = { mode: "open" | "switch"; selected: string } | null;

function Preview({ preview }: { preview: HostPreview }) {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const node = frame.current!;
    const observer = new ResizeObserver(() => setWidth(node.clientWidth));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return <div ref={frame} className={previewFrame} aria-hidden="true">
    <iframe className="pointer-events-none absolute top-0 left-0 origin-top-left border-0" title="主机页面缩略图" sandbox="" tabIndex={-1} srcDoc={preview.html}
      style={{ width: preview.width, height: preview.height, transform: `scale(${width / preview.width})` }} />
  </div>;
}

export function HostNavigator({ onReload }: { onReload: () => void }) {
  const session = useSession();
  const [picker, setPicker] = useState<Picker>(null);
  const pickerRef = useRef<Picker>(null);
  const hoveredHost = useRef("");
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const previews = useRef(new Map<string, HostPreview>());
  const { choices, opened } = useMemo(() => {
    const groupByHost = new Map<string, string>();
    for (const group of session.groups) {
      for (const host of group.hosts || []) {
        if (!groupByHost.has(host)) groupByHost.set(host, group.name || group.id);
      }
    }
    const tools = new Map(session.openedHosts.map(host => [host.name, host.tool]));
    const choices = session.orderedHosts.map(({ name }) => ({
      name, group: groupByHost.get(name) || "未分组",
      tool: tools.get(name) ?? "overview" as const, isOpened: tools.has(name),
    }));
    const byName = new Map(choices.map(item => [item.name, item]));
    const opened = session.openedHosts.flatMap(item => byName.get(item.name) ?? []);
    return { choices, opened };
  }, [session.groups, session.orderedHosts, session.openedHosts]);
  const matches = useMemo(() => picker?.mode === "open" ? filterHostChoices(choices, query) : [],
    [choices, query, picker?.mode]);
  const activeIndex = Math.max(0, matches.findIndex(host => host.name === picker?.selected));
  const results = useRef<HTMLDivElement>(null);
  // 按主机总数决定是否虚拟化，避免筛选结果降到阈值时反而挂载整张列表。
  const isVirtual = matches.length > 0 && choices.length > VIRTUAL_LIST_THRESHOLD;
  const virtual = useVirtualizer({
    enabled: isVirtual,
    count: matches.length,
    getScrollElement: () => results.current,
    getItemKey: useCallback((index: number) => matches[index].name, [matches]),
    estimateSize: () => 48,
    overscan: 4,
    initialRect: { width: 0, height: 280 },
    // cmdk 从 DOM 找相邻项，循环选择还需要首尾两项。
    rangeExtractor: range => focusableRange(range, activeIndex, "all"),
  });
  const bindResults = useCallback((menu: HTMLDivElement | null) => {
    results.current = menu;
    syncActiveOption(input.current, menu, activeIndex);
  }, [matches, activeIndex]);
  useLayoutEffect(() => {
    if (isVirtual) virtual.scrollToIndex(activeIndex, { align: "auto" });
  }, [virtual, isVirtual, activeIndex, query]);
  const selected = opened.find((item) => item.name === picker?.selected) || opened[0];
  const current = useRef({ session, opened, onReload });
  current.current = { session, opened, onReload };

  const changePicker = useCallback((next: Picker) => {
    hoveredHost.current = "";
    pickerRef.current = next;
    setPicker(next);
  }, []);
  const close = useCallback(() => changePicker(null), [changePicker]);
  const choose = useCallback((name: string) => {
    close();
    current.current.session.openHost(name);
  }, [close]);
  const savePreview = useCallback(() => {
    const state = current.current.session;
    if (state.workspace !== "remote" || state.settingsOpen || !state.activeHost) return;
    const id = state.hostsByName.get(state.activeHost)?.connectionId;
    const root = document.querySelector<HTMLElement>(".react-root[data-os]");
    if (!id || root?.querySelector<HTMLElement>("[data-host-connection]")?.dataset.hostConnection !== id) return;
    const preview = captureHostPreview(root, state.activeTool);
    if (preview) previews.current.set(id, preview);
  }, []);

  useEffect(() => {
    const ids = new Set(opened.map(host => session.hostsByName.get(host.name)?.connectionId));
    for (const id of previews.current.keys()) if (!ids.has(id)) previews.current.delete(id);
  }, [opened, session.hostsByName]);

  useEffect(() => {
    if (session.workspace !== "remote" || session.settingsOpen || !session.activeHost) return;
    const root = document.querySelector<HTMLElement>(".react-root[data-os]");
    if (!root) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (timer) return;
      timer = setTimeout(() => { timer = undefined; savePreview(); }, 500);
    };
    schedule();
    const observer = new MutationObserver(schedule);
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    return () => { clearTimeout(timer); observer.disconnect(); };
  }, [session.workspace, session.settingsOpen, session.activeHost, session.activeTool, savePreview]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const action = hostShortcut(event, detectAppOs());
      if (action) {
        event.preventDefault();
        event.stopPropagation();
        if (isDialogBusy()) return;
        if (action === "reload") {
          if (!event.repeat) { close(); current.current.onReload(); }
        } else if (action === "open") {
          if (event.repeat) return;
          if (!pickerRef.current) previousFocus.current = document.activeElement as HTMLElement;
          setQuery("");
          changePicker({ mode: "open", selected: current.current.session.activeHost });
          requestAnimationFrame(() => input.current?.focus());
        } else {
          const hosts = current.current.opened;
          if (!hosts.length) return;
          const active = pickerRef.current;
          if (!active) {
            previousFocus.current = document.activeElement as HTMLElement;
            savePreview();
          }
          const from = active?.mode === "switch" ? hoveredHost.current || active.selected : current.current.session.workspace === "remote" && !current.current.session.settingsOpen ? current.current.session.activeHost : "";
          changePicker({ mode: "switch", selected: stepHostChoice(hosts, from, action === "previous" ? -1 : 1) });
        }
        return;
      }
      const active = pickerRef.current;
      if (active?.mode !== "switch" || event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault(); event.stopPropagation(); close();
      } else if (event.key === "Enter") {
        if (event.target instanceof Element && event.target.closest("button")) return;
        event.preventDefault(); event.stopPropagation();
        const targetName = hoveredHost.current || active.selected;
        const target = current.current.opened.find((item) => item.name === targetName) || current.current.opened[0];
        if (target) choose(target.name);
      } else if (["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
        event.preventDefault(); event.stopPropagation();
        const hosts = current.current.opened;
        const columns = list.current ? getComputedStyle(list.current).gridTemplateColumns.split(" ").length : 3;
        let step = event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 1;
        if (event.key === "ArrowUp" || event.key === "ArrowDown") step *= columns;
        const name = event.key === "Home" ? hosts[0]?.name : event.key === "End" ? hosts[hosts.length - 1]?.name : stepHostChoice(hosts, hoveredHost.current || active.selected, step);
        if (name) changePicker({ ...active, selected: name });
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      const active = pickerRef.current;
      if (active?.mode !== "switch" || event.key !== "Control") return;
      event.preventDefault(); event.stopPropagation();
      const name = hoveredHost.current || active.selected;
      if (!isDialogBusy() && current.current.opened.some((host) => host.name === name)) choose(name);
      else close();
    };
    const onVisibility = () => { if (document.hidden) close(); };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", close);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", close);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [changePicker, choose, close, savePreview]);

  return <Dialog open={!!picker} onOpenChange={(isOpen) => { if (!isOpen) close(); }}>
    <DialogContent className={cn("flex flex-col overflow-hidden p-5 text-[14px]", picker?.mode === "switch" ? "w-[min(780px,calc(100vw-32px))]" : "max-h-[min(50vh,calc(100vh-64px))] w-[min(640px,calc(100vw-32px))]")}
      aria-describedby={undefined}
      onOpenAutoFocus={(event) => { event.preventDefault(); if (pickerRef.current?.mode === "open") input.current?.focus(); else list.current?.focus(); }}
      onCloseAutoFocus={(event) => { event.preventDefault(); if (previousFocus.current?.isConnected) previousFocus.current.focus(); }}>
      <div className="mb-5 flex shrink-0 items-center justify-between gap-4">
        <DialogTitle>{picker?.mode === "switch" ? "切换主机" : "打开远程主机"}</DialogTitle>
        <Button variant="icon" aria-label="关闭" onClick={close}><X size={16} /></Button>
      </div>
      {picker?.mode === "open" ? (
        <Command label="搜索主机名称或分组" vimBindings={detectAppOs() !== "mac"} loop shouldFilter={false} className="contents"
          value={matches[activeIndex]?.name ?? ""}
          onValueChange={(name) => setPicker((prev) => prev?.mode === "open" ? { ...prev, selected: name } : prev)}>
          <div className="mb-4 flex shrink-0 items-center gap-2 rounded-control border border-line-strong px-3 focus-within:border-accent">
            <Search size={17} className="shrink-0 text-muted" />
            <Command.Input asChild ref={input} value={query} onValueChange={setQuery}>
              <Input variant="unstyled" placeholder="搜索主机名称或分组"
                onKeyDown={event => {
                  // 文本编辑键只移动光标，避免 cmdk 把目标改成第一台或最后一台主机。
                  if (event.key === "Home" || event.key === "End") event.stopPropagation();
                }}
                className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-placeholder" />
            </Command.Input>
          </div>
          <Command.List ref={bindResults} label="远程主机" className="min-h-0 overflow-y-auto overscroll-contain outline-none">
            <div className="relative" style={isVirtual ? { height: virtual.getTotalSize() } : undefined}>
              {(isVirtual ? virtual.getVirtualItems() : matches.map((_, index) => ({ index, start: 0 }))).map(({ index, start }) => {
                const host = matches[index];
                const tool = HOST_TOOLS.find((item) => item.id === host.tool)?.label;
                return (
                  <Command.Item key={host.name} value={host.name} aria-posinset={index + 1} aria-setsize={matches.length}
                    ref={isVirtual ? virtual.measureElement : undefined} data-index={isVirtual ? index : undefined}
                    style={isVirtual ? { position: "absolute", top: start, width: "100%" } : undefined}
                    aria-label={`${host.name} ${host.group} ${tool}`}
                    onSelect={() => choose(host.name)}
                    className="host-open-row flex min-h-12 cursor-pointer items-center gap-4 rounded-control px-3 py-2 not-first:border-t not-first:border-line max-[641px]:gap-2.5 aria-selected:bg-item-selected aria-selected:text-item-selected-text hover:not-aria-selected:bg-item-hover">
                    <DistroBadge boxSize={22} osRelease={session.osRelease[host.name]} isTooltipEnabled={false} />
                    <span className="min-w-0 flex-[0_1_140px] truncate font-semibold">{host.name}</span>
                    <span className="min-w-0 flex-1 truncate max-[401px]:hidden text-muted">{host.group}</span>
                    <span className="w-12 shrink-0 text-right text-muted">{tool}</span>
                    <span className="w-14 shrink-0 text-right text-xs text-muted">{host.isOpened ? "已打开" : ""}</span>
                  </Command.Item>
                );
              })}
            </div>
            {!matches.length && <div role="status" className="py-10 text-center text-sm text-muted">{session.loading ? "正在加载主机…" : query ? "没有匹配的主机" : "尚未添加远程主机"}</div>}
          </Command.List>
        </Command>
      ) : (
        <HostSwitchGrid list={list} count={opened.length} selected={opened.indexOf(selected)}>
          {(index, optionId, row) => {
            const host = opened[index];
            const isSelected = selected?.name === host.name;
            const tool = HOST_TOOLS.find((item) => item.id === host.tool)?.label;
            const preview = previews.current.get(session.hostsByName.get(host.name)?.connectionId ?? "");
            return <div key={host.name} id={optionId} role="option" aria-label={`${host.name} ${host.group} ${tool}`} aria-selected={isSelected}
              aria-posinset={index + 1} aria-setsize={opened.length} style={row ? { gridRow: row, alignSelf: "start" } : undefined}
              className={cn("min-w-0 cursor-pointer rounded-control border border-line p-2 aria-selected:border-transparent",
                isSelected ? "bg-item-selected text-item-selected-text" : "hover:bg-item-hover")}
              onClick={() => choose(host.name)} onPointerMove={(event) => {
                if (event.movementX || event.movementY) hoveredHost.current = host.name;
              }} onPointerLeave={() => {
                if (hoveredHost.current === host.name) hoveredHost.current = "";
              }}>
              {preview && preview.tool === host.tool ? <Preview preview={preview} /> : <div className={cn(previewFrame, "flex flex-col items-center justify-center gap-2 text-muted")}><DistroBadge boxSize={40} osRelease={session.osRelease[host.name]} isTooltipEnabled={false} /><span className="text-sm">{tool}</span></div>}
              <div className="mt-2 flex min-w-0 items-center justify-between gap-2 px-1"><span className="truncate font-semibold">{host.name}</span><span className="shrink-0 text-xs text-muted">{tool}</span></div>
              <div className="mt-1 truncate px-1 text-xs text-muted">{host.group}</div>
            </div>;
          }}
        </HostSwitchGrid>
      )}
    </DialogContent>
  </Dialog>;
}

// 弹窗打开时才测量卡片。列数由原来的 CSS 断点决定，缩放和系统字号变化时一起重算。
function HostSwitchGrid({ list, count, selected, children }: {
  list: RefObject<HTMLDivElement | null>;
  count: number;
  selected: number;
  children: (index: number, id: string, row?: number) => ReactNode;
}) {
  const id = useId();
  const isVirtual = count > VIRTUAL_LIST_THRESHOLD;
  const [grid, setGrid] = useState({ columns: 1, height: 0, gap: 0 });
  const rows = Math.ceil(count / grid.columns);
  const activeRow = Math.floor(selected / grid.columns);
  const virtual = useVirtualizer({
    enabled: isVirtual, count: rows, overscan: 2,
    getScrollElement: () => list.current,
    estimateSize: () => grid.height || 208,
    initialRect: { width: 0, height: window.innerHeight },
    gap: grid.gap,
    rangeExtractor: range => focusableRange(range, activeRow, "all"),
  });

  useLayoutEffect(() => {
    const node = list.current;
    const first = node?.querySelector<HTMLElement>('[role="option"]');
    if (!isVirtual || !node || !first) return;
    const measure = () => {
      const style = getComputedStyle(node);
      const columns = Number(style.getPropertyValue("--host-columns"));
      const height = parseFloat(getComputedStyle(first).height);
      const gap = parseFloat(style.rowGap);
      if (columns && height) setGrid(prev => prev.columns === columns && prev.height === height && prev.gap === gap
        ? prev : { columns, height, gap });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    observer.observe(first);
    return () => observer.disconnect();
  }, [isVirtual, list, count]);

  useLayoutEffect(() => {
    if (isVirtual) virtual.measure();
  }, [isVirtual, virtual, grid]);
  useLayoutEffect(() => {
    list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [list, selected, grid]);

  const option = (index: number, row?: number) => children(index, `${id}-${index}`, row);
  return (
    <div ref={list} id={id} role="listbox" aria-label="已打开的主机" tabIndex={0}
      aria-activedescendant={selected >= 0 ? `${id}-${selected}` : undefined}
      className="grid min-h-0 grid-cols-[repeat(var(--host-columns),minmax(0,1fr))] gap-3 overflow-y-auto overscroll-contain outline-none [--host-columns:3] max-[641px]:[--host-columns:2] max-[401px]:[--host-columns:1]"
      style={isVirtual && grid.height ? { gridTemplateRows: `repeat(${rows}, ${grid.height}px)` } : undefined}>
      {isVirtual ? virtual.getVirtualItems().flatMap(({ index }) => {
        const start = index * grid.columns;
        return Array.from({ length: Math.min(grid.columns, count - start) }, (_, offset) => option(start + offset, index + 1));
      }) : Array.from({ length: count }, (_, index) => option(index))}
      {!count && <div role="status" className="py-10 text-center text-sm text-muted">尚未打开主机</div>}
    </div>
  );
}
