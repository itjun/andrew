import { autoUpdate, flip, offset, shift, useFloating } from "@floating-ui/react-dom";
import { middleTruncatePath } from "@/utils/storagePath";
import { createPortal } from "react-dom";
import { ActionMenu, MenuItem } from "../ui/action-menu";
import { cn } from "@/react/lib/utils";
import { TooltipContent } from "@/react/components/ui/tooltip";
import { Select } from "@/react/components/ui/select";
import { RadioGroup } from "@/react/components/ui/radio-group";
import { Button, buttonVariants } from "@/react/components/ui/button";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  ArrowLeft,
  ArrowDown,
  ArrowUp,
  Check,
  CircleCheck,
  ChartPie,
  ChevronDown,
  ChevronRight,
  Copy,
  File,
  Folder,
  FolderOpen,
  FolderTree,
  HardDrive,
  Info,
  LayoutGrid,
  RefreshCw,
  Shield,
  Square,
  TriangleAlert,
  X,
} from "lucide-react";
import { useCopyFeedback } from "@/react/lib/use-copy-feedback";
import { formatBytesSI as bytes, formatScanCount } from "@/utils/format";
import { useThemeKey } from "@/react/lib/use-theme-mode";
import { isMacPlatform } from "@/react/lib/platform";
import { updateSettings, useSettings } from "@/react/state/settings";
import { Dialog, DialogContent, DialogTitle } from "../ui/dialog";
import { SunburstChart } from "./sunburst-chart";
import { TreemapChart } from "./treemap-chart";
import { percent } from "./chart-motion";
import { decorateTree } from "./sunburst-colors";
import {
  findSunburstNode,
  sunburstCrumbsFromTree,
} from "./sunburst-tree";
import type { SunburstNode } from "./sunburst-types";
import {
  compareTrees,
  largestBranch,
  remoteDiskMotion,
  type DiskSnapshot,
} from "./disk-result";
import "./disk-space.css";

// 表头和目录按钮共用四列。窄窗下同步收紧占比和大小列。
const directoryColumns = "grid w-full grid-cols-[minmax(0,1fr)_59px_82px_13px] items-center gap-1 px-(--pad) text-right @max-[761px]:grid-cols-[minmax(0,1fr)_52px_73px_10px]";
const pathAction = "gap-1.5 text-muted enabled:hover:text-link";
const chartMode = "h-[27px] w-18 gap-1.5 rounded-panel text-muted enabled:hover:text-link aria-checked:bg-surface aria-checked:font-semibold aria-checked:text-link @max-[951px]:w-15 @max-[761px]:w-11 @max-[761px]:[&_svg]:hidden";
const contextAction = "h-auto justify-start gap-1.5 px-2.5 py-[5px] enabled:hover:bg-item-selected";
const diskPopup = "max-w-[270px] rounded-panel border border-line-strong bg-surface text-[12px] leading-[1.7] wrap-anywhere text-ink";

type Volume = { mount: string; total: number; used: number; avail: number };
type Props = {
  roots?: string[] | null;
  volume: Volume;
  host?: string;
  scanID?: string;
  isLegacy?: boolean;
  mounts?: Volume[];
  onMount?: (path: string) => void;
  snapshot?: DiskSnapshot;
  previous?: DiskSnapshot;
  live?: SunburstNode;
  path: string;
  onNavigate: (path: string) => void;
  started?: number;
  isPending?: boolean;
  isStopped?: boolean;
  error?: string;
  warning?: string;
  files?: number;
  scanned?: number;
  issueDetails?: ReactNode;
  facts?: [string, string][];
  onScan?: () => void;
  onStop?: () => void;
  onPrivacy?: () => void;
  accessHint?: string;
  currentPath?: string;
  onReveal?: (path: string, isDir: boolean) => void;
  revealLabel?: string;
  hideVolumeBar?: boolean;
  mountSubtitle?: string;
  headerExtra?: ReactNode;
  barLeft?: ReactNode;
  inlineStatus?: boolean;
};

function time(ms: number) {
  return new Date(ms).toLocaleTimeString("zh-CN", { hour12: false });
}
function delta(n: number) {
  return n === 0 ? "无变化" : (n > 0 ? "增加 " : "减少 ") + bytes(Math.abs(n));
}

function VolumeBar({ p, tree }: { p: Props; tree?: SunburstNode }) {
  const {
    volume: v,
    mounts,
    host,
    onMount,
    onScan,
    onStop,
    started,
    isPending,
    snapshot,
    mountSubtitle,
    headerExtra,
  } = p;
  const isBusy = !!started;
  const ratio = (n: number) =>
    Math.min(100, (n / Math.max(1, v.total)) * 100) + "%";
  const total = tree?.children?.reduce((sum, n) => sum + n.size, 0) || 0;
  const isPillMounts = !!mounts && mounts.length > 1 && mounts.length <= 4;
  const isSelectMounts = !!mounts && mounts.length > 4;
  const driveClass = "no-drag flex min-w-0 shrink-0 items-center gap-2 text-link focus-visible:outline-2 focus-visible:outline-link";
  const drive = (
    <>
      <HardDrive size={18} className="shrink-0" />
      <span className="flex min-w-0 items-baseline gap-2 truncate">
        <strong className="truncate text-[14px] font-semibold text-ink">
          {host
            ? v.mount === "/"
              ? "根目录"
              : v.mount || "暂无分区"
            : "本机磁盘"}
          {isSelectMounts && <ChevronDown className="ml-1 inline" size={14} />}
        </strong>
        {mountSubtitle ? (
          <span className="truncate font-mono text-[12px] text-muted @max-[761px]:hidden">
            {mountSubtitle}
          </span>
        ) : !host && p.roots?.length ? (
          <span className="truncate text-[12px] text-muted @max-[761px]:hidden">
            {p.roots.length} 个扫描目录
          </span>
        ) : null}
      </span>
    </>
  );
  return (
    <header
      className={"flex h-[56px] flex-none items-center gap-4 border-b border-line px-4 @max-[951px]:gap-3 @max-[761px]:gap-2 @max-[761px]:text-[12px] " + (!host ? "disk-space-pathbar drag-region" : "")}
    >
      {isPillMounts ? (
        <div className="no-drag flex shrink-0 items-center gap-1" role="group" aria-label="切换分区">
          {mounts.map((d) => {
            const active = d.mount === v.mount;
            return (
              <Button
                key={d.mount}
                variant="plain"
                size="sm"
                disabled={isBusy}
                aria-pressed={active}
                data-tip={`${d.mount}　${bytes(d.used)} / ${bytes(d.total)}`}
                onClick={() => onMount?.(d.mount)}
                className={cn(
                  "h-8 gap-1.5 rounded-control px-2.5 text-[13px] disabled:opacity-50",
                  active
                    ? "bg-item-selected font-semibold text-info"
                    : "bg-raised text-muted hover:bg-item-hover hover:text-ink",
                )}
              >
                <span className="font-mono">{d.mount}</span>
                <span className="font-mono text-[12px] opacity-80">{percent(d.used, d.total)}</span>
              </Button>
            );
          })}
        </div>
      ) : isSelectMounts ? (
        <Select
          aria-label="挂载点" value={v.mount} disabled={isBusy}
          trigger={<Button variant="unstyled" className={`${driveClass} cursor-pointer text-left disabled:cursor-not-allowed`}>{drive}</Button>}
          onChange={mount => onMount?.(mount)}
          options={mounts.map(d => ({ value: d.mount, label: `${d.mount}　${bytes(d.used)} / ${bytes(d.total)}` }))}
        />
      ) : <div className={driveClass}>{drive}</div>}
      <div className="min-w-[120px] flex-1 text-[12px] whitespace-nowrap text-muted [&_b]:font-mono [&_b]:text-ink">
        <div className="flex items-center gap-1.5">
          <span>已用 <b>{v.total ? bytes(v.used) : "—"}</b></span>
          <span className="@max-[761px]:hidden">/ {v.total ? bytes(v.total) : "—"}</span>
          <em className="ml-0.5 font-mono font-semibold text-link not-italic">{percent(v.used, v.total)}</em>
          <span className="ml-auto">
            可用 <b>{v.total ? bytes(v.avail) : "—"}</b>
          </span>
        </div>
        <div className="mt-1.5 h-[6px] overflow-hidden rounded-tag bg-raised [&_i]:h-full [&_i]:bg-line-strong">
          <div className="flex h-full items-center bg-line-strong" style={{ width: ratio(v.used) }}>
            {tree?.children?.map((n) => (
              <i
                key={n.key}
                data-tip={n.name + " " + bytes(n.size)}
                style={{
                  background: n.color,
                  width: (n.size / Math.max(1, v.used, total)) * 100 + "%",
                }}
              />
            ))}
          </div>
        </div>
      </div>
      <div className="no-drag flex shrink-0 items-center gap-2">
        {headerExtra}
        <Button variant="plain"
          className="ds-scan h-8 gap-1.5 rounded-control bg-primary px-3 text-[13px] font-semibold text-on-accent hover:brightness-[1.09] disabled:opacity-60 @max-[761px]:px-2"
          disabled={isPending || !(isBusy ? onStop : onScan)}
          onClick={isBusy ? onStop : onScan}
        >
          {isBusy ? <Square size={13} /> : <RefreshCw size={14} />}
          {isBusy ? "停止扫描" : snapshot ? "重新扫描" : "开始扫描"}
        </Button>
      </div>
    </header>
  );
}

function InlineScanStatus({ p, onDetails }: { p: Props; onDetails: () => void }) {
  const { snapshot: s, started, warning, error, isStopped, files, scanned, volume } = p;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!started) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [started]);
  if (!started && !s && !error && !warning && !isStopped) return null;
  const elapsed = started ? Math.max(0, now - started) : s?.elapsed;
  const status = error
    ? "扫描异常"
    : started
      ? "扫描中"
      : isStopped
        ? "已停止"
        : warning
          ? "部分结果"
          : "已完成";
  return (
    <div className="flex min-w-0 shrink items-center gap-2 border-l border-line pl-2.5 text-[12px] whitespace-nowrap text-muted @max-[761px]:hidden">
      {started ? (
        <i className="scan-dot size-[6px] shrink-0 rounded-full bg-link" />
      ) : warning || error ? (
        <Info className="shrink-0 text-warn" size={14} />
      ) : null}
      <span role="status">{status}</span>
      {elapsed != null && !isStopped && !error && (
        <span className="font-mono">{(elapsed / 1000).toFixed(1)}s</span>
      )}
      {files != null && !!(s || started) && (
        <span>{formatScanCount(files)} 文件</span>
      )}
      {scanned != null && !!volume.used && !!(s || started) && !hostLabelHidden(volume) && (
        <span className="@max-[1020px]:hidden">覆盖 {percent(Math.min(scanned, volume.used), volume.used)}</span>
      )}
      <Button variant="plain" className="gap-0.5 text-[12px] text-link hover:underline" onClick={onDetails}>
        详情 <ChevronRight size={13} />
      </Button>
    </div>
  );
}

function hostLabelHidden(v: Volume) {
  return !v.used;
}

function ScanStatus({ p, onDetails }: { p: Props; onDetails: () => void }) {
  const {
    snapshot: s,
    previous,
    started,
    warning,
    error,
    isStopped,
    files,
    scanned,
    volume,
  } = p;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!started) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [started]);
  const elapsed = started ? Math.max(0, now - started) : s?.elapsed;
  const status = error
    ? "扫描异常"
    : started
      ? "正在扫描"
      : isStopped
        ? "已停止"
        : warning
          ? "部分结果"
          : s
            ? "已完成"
            : "未扫描";
  return (
    <footer className="flex items-center text-muted border-t border-line h-[37px] gap-[11px] flex-none whitespace-nowrap overflow-auto py-0 px-5.5 text-[12px] @max-[951px]:gap-2 @max-[951px]:px-3">
      {started ? (
        <i className="scan-dot size-[7px] rounded-full bg-link" />
      ) : warning || error ? (
        <Info className="text-warn" size={15} />
      ) : (
        <CircleCheck size={15} />
      )}
      <span role="status">{status}</span>
      {elapsed != null && !isStopped && !error && (
        <span>{(elapsed / 1000).toFixed(1)} 秒</span>
      )}
      {files != null && !!(s || started) && (
        <span>{formatScanCount(files)} 个文件</span>
      )}
      {scanned != null && !!volume.used && !!(s || started) && (
        <span>
          覆盖 {percent(Math.min(scanned, volume.used), volume.used)}
          {!started && scanned < volume.used
            ? "，未覆盖 " + bytes(volume.used - scanned)
            : ""}
        </span>
      )}
      {s &&
        (!started && !isStopped && !error ? (
          previous && (
            <span>较上次{delta(s.tree.size - previous.tree.size)}</span>
          )
        ) : (
          <span>上次结果 {time(s.time)}</span>
        ))}
      {p.isLegacy && <span>更新 Agent 后可实时显示扫描进度</span>}
      <Button variant="plain" className="gap-1.5 text-link" onClick={onDetails}>
        扫描详情 <ChevronRight size={14} />
      </Button>
    </footer>
  );
}

function Details({ p, onClose }: { p: Props; onClose: () => void }) {
  const {
    snapshot: s,
    previous,
    started,
    volume: v,
    warning,
    error,
    facts,
  } = p;
  const changes = useMemo(
    () => (s && previous ? compareTrees(previous.tree, s.tree) : []),
    [s, previous],
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent aria-describedby={undefined}>
        <div className="flex justify-between">
          <DialogTitle>扫描详情</DialogTitle>
          <Button variant="plain" aria-label="关闭" onClick={onClose}>
            <X size={18} />
          </Button>
        </div>
        <dl className="grid grid-cols-[90px_minmax(0,1fr)] gap-3 text-[13px] my-5 mx-0 wrap-anywhere whitespace-pre-line [&_dt]:text-muted">
          <dt>{p.host ? "挂载点" : "扫描位置"}</dt>
          <dd>{p.host ? p.host + "　" + v.mount : "本机"}</dd>
          {started && (
            <>
              <dt>开始时间</dt>
              <dd>{time(started)}</dd>
            </>
          )}
          {!!v.total && (
            <>
              <dt>已用 / 容量</dt>
              <dd>
                {bytes(v.used)} / {bytes(v.total)}
              </dd>
            </>
          )}
          {s && (
            <>
              <dt>
                {started || error || p.isStopped ? "上次结果" : "扫描结果"}
              </dt>
              <dd>
                {new Date(s.time).toLocaleString()}　
                {(s.elapsed / 1000).toFixed(1)} 秒
              </dd>
              <dt>已扫描大小</dt>
              <dd>{bytes(s.tree.size)}</dd>
            </>
          )}
          {facts?.map(([label, value]) => (
            <div key={label} style={{ display: "contents" }}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
          {(error || warning) && (
            <>
              <dt>说明</dt>
              <dd>{error || warning} {p.issueDetails}</dd>
            </>
          )}
        </dl>
        {s && previous && !started && !p.isStopped && !error && (
          <>
            <b>较上次{delta(s.tree.size - previous.tree.size)}</b>
            {changes.map((c) => (
              <div className="flex justify-between gap-2.5 text-[12px] mt-[9px] wrap-anywhere [&_span:last-child]:flex-none" key={c.path}>
                <span data-tip={c.path}>{middleTruncatePath(c.path, 32)}</span>
                <span>
                  {c.label} {c.amount > 0 ? "+" : "−"}
                  {bytes(Math.abs(c.amount))}
                </span>
              </div>
            ))}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function chartNode(target: EventTarget) {
  return target instanceof Element ? target.closest<HTMLElement>("[data-node]") : null;
}

type ChartPointer = { x: number; y: number; follow?: () => void };

// 只有提示跟随指针，图表与目录列表只在命中节点改变时更新。
function DiskTooltip({ pointer, group, isKeyboard, children }: {
  pointer: RefObject<ChartPointer>;
  group?: Element;
  isKeyboard?: boolean;
  children: ReactNode;
}) {
  const reference = useMemo(() => ({
    getBoundingClientRect: () => new DOMRect(pointer.current.x, pointer.current.y),
  }), [pointer]);
  const { refs, floatingStyles, isPositioned, placement, middlewareData, update } = useFloating({
    elements: { reference: isKeyboard && group ? group : reference },
    strategy: "fixed",
    placement: isKeyboard ? "top" : "bottom-start",
    whileElementsMounted: autoUpdate,
    middleware: [offset(isKeyboard ? 8 : { mainAxis: 16, crossAxis: 15 }), flip({ padding: 5, crossAxis: false }), shift({ padding: 5 })],
  });
  useLayoutEffect(() => {
    const cursor = pointer.current;
    let frame = 0;
    cursor.follow = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };
    return () => {
      cancelAnimationFrame(frame);
      cursor.follow = undefined;
    };
  }, [pointer, update]);

  const [label, setLabel] = useState("");
  useLayoutEffect(() => {
    if (!group) return;
    // 扫描中的合并项会原地更新名称和大小。
    const sync = () => setLabel(group.isConnected ? group.getAttribute("aria-label") ?? "" : "");
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(group, { attributes: true, attributeFilter: ["aria-label"] });
    if (group.parentNode) observer.observe(group.parentNode, { childList: true });
    return () => observer.disconnect();
  }, [group]);

  const style = { ...floatingStyles, visibility: isPositioned ? "visible" as const : "hidden" as const };
  if (group) return label ? createPortal(
    <TooltipContent ref={refs.setFloating} style={style} side={placement.startsWith("top") ? "top" : "bottom"}
      arrowLeft={`calc(50% - ${middlewareData.shift?.x ?? 0}px)`}
      className="react-popup z-[1000] max-w-80 whitespace-pre-line break-words rounded-panel">
      {label}
    </TooltipContent>, document.body,
  ) : null;
  return createPortal(
    <div role="tooltip" ref={refs.setFloating}
      className={`${diskPopup} z-35 pointer-events-none px-3 py-[9px]`}
      style={style}>
      {children}
    </div>,
    document.body,
  );
}

export function SunburstView(p: Props) {
  const {
    snapshot,
    live,
    host,
    volume: v,
    started,
    warning,
    error,
    onNavigate,
    path,
  } = p;
  const diskChart = useSettings(state => state.diskChart);
  const themeKey = useThemeKey();
  const isDark = themeKey.startsWith("dark");
  const colorTheme = themeKey.endsWith("malt") ? "malt" : "classic";
  const [isDetails, setDetails] = useState(false);
  const { copy, copied, isFailed } = useCopyFeedback("disk", [host, p.scanID, path]);
  const [group, setGroup] = useState<SunburstNode[]>();
  const [hover, setHover] = useState<{ key: string; isChart: boolean; group?: Element; isKeyboard?: boolean }>();
  const hotKey = hover?.key ?? "";
  const [sort, setSort] = useState({ key: "size", dir: -1 });
  const [menu, setMenu] = useState<{
    node: SunburstNode;
    x: number;
    y: number;
  }>();
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  const canvas = useRef<HTMLDivElement>(null);
  const crumbsRef = useRef<HTMLDivElement>(null);
  const pointer = useRef<ChartPointer>({ x: 0, y: 0 });
  const ranks = useMemo(() => new Map<string, number>(), [v.mount]);
  const source = snapshot?.tree || live;
  const [displayedID, setDisplayedID] = useState(p.scanID);
  const motion = host
    ? remoteDiskMotion(p.scanID, displayedID, !!live, !!(p.isStopped || error))
    : "standard";
  useEffect(() => {
    if (
      p.scanID &&
      p.scanID !== displayedID &&
      source?.children?.some((n) => n.size > 0)
    )
      setDisplayedID(p.scanID);
  }, [p.scanID, displayedID, source]);
  const tree = useMemo(
    () => source && decorateTree(source, isDark, ranks, motion, colorTheme),
    [source, isDark, ranks, motion, colorTheme],
  );
  const label = host ? (v.mount === "/" ? "根目录" : v.mount) : "本机";
  const root = useMemo(() => {
    if (!tree) return;
    const n = findSunburstNode(tree, path) || tree;
    return n === tree
      ? { ...tree, name: label }
      : decorateTree(n, isDark, ranks, "standard", colorTheme);
  }, [tree, path, isDark, ranks, label, colorTheme]);
  const crumbs = useMemo(
    () =>
      tree && root
        ? sunburstCrumbsFromTree(tree, root.path, label)
        : [{ name: label, path: v.mount }],
    [tree, root, label, v.mount],
  );
  const parent = crumbs[crumbs.length - 2];
  const nodes = useMemo(() => {
    const map = new Map<string, { node: SunburstNode; branch: string }>();
    function add(n: SunburstNode, branch: string, depth: number) {
      map.set(n.key!, { node: n, branch });
      if (depth < 4) n.children?.forEach((c) => add(c, branch, depth + 1));
    }
    root?.children?.forEach((c) => add(c, c.key!, 1));
    return map;
  }, [root]);
  const hot = nodes.get(hotKey);
  useLayoutEffect(() => {
    if (!hotKey || !canvas.current) return;
    const el = canvas.current.querySelector(
      '[data-node="' + CSS.escape(hotKey) + '"]',
    );
    el?.classList.add("ds-highlight");
    return () => el?.classList.remove("ds-highlight");
  }, [hotKey, root, diskChart]);

  const largest = useMemo(() => root && largestBranch(root), [root]);
  const isBusy = !!started;
  const isLive = isBusy && !snapshot;
  const rows = useMemo(
    () =>
      [...(root?.children || [])].sort((a, b) =>
        isLive
          ? ranks.get(a.key!)! - ranks.get(b.key!)!
          : sort.dir *
            (sort.key === "name"
              ? a.name.localeCompare(b.name)
              : a.size - b.size),
      ),
    [root, sort, isLive, ranks],
  );
  const isFan = diskChart === "sunburst";
  useLayoutEffect(() => {
    const el = canvas.current!;
    const resize = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setBounds({ width: Math.floor(width), height: Math.floor(height) });
    });
    resize.observe(el);
    return () => resize.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = crumbsRef.current!;
    el.scrollLeft = el.scrollWidth;
    setHover(undefined);
    setMenu(undefined);
  }, [path, diskChart, started]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented) return;
      if (e.key === "Backspace" && e.target instanceof Element &&
          !e.target.closest("input,textarea,[contenteditable=true]") &&
          e.target.closest("[role=combobox],[role=listbox],[role=option],[role=menu]")) {
        e.preventDefault();
        return;
      }
      if (e.key === "Escape") {
        setMenu(undefined);
        return;
      }
      if (
        !parent ||
        isBusy ||
        isDetails ||
        group ||
        menu ||
        e.repeat ||
        (e.target as HTMLElement)?.closest(
          "input,textarea,select,[contenteditable=true],[role=dialog],[role=combobox],[role=listbox],[role=menu]",
        )
      )
        return;
      if (
        e.key === "Backspace" ||
        (e.key === "ArrowUp" && (isMacPlatform() ? e.metaKey : e.altKey))
      ) {
        e.preventDefault();
        onNavigate(parent.path);
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [parent, isBusy, isDetails, onNavigate, group, menu]);
  function drill(n: SunburstNode) {
    if (
      !isBusy &&
      n.path &&
      n.isDir &&
      !n.isAggregate &&
      (n.children?.length || !host)
    )
      onNavigate(n.path);
  }
  function changeSort(key: string) {
    setSort({
      key,
      dir: key === sort.key ? -sort.dir : key === "name" ? 1 : -1,
    });
  }
  const caption = hot?.node || largest;
  const route = useMemo(
    () =>
      root && largest
        ? sunburstCrumbsFromTree(root, largest.path).slice(1)
        : [],
    [root, largest],
  );
  const Chart = isFan ? SunburstChart : TreemapChart;
  const isUpEnabled = parent && !isBusy;
  return (
    <div className={cn(
      "@container flex flex-col min-h-0 min-w-0 flex-1 overflow-hidden bg-surface text-ink text-[13px] tabular-nums",
      "[&_:is(button,select):enabled]:cursor-pointer [&_button]:whitespace-nowrap",
      "[&_button:focus-visible]:-outline-offset-2 [&_button:focus-visible]:outline-link",
      "[&_svg]:flex-none [&_:is(b,strong)]:font-semibold",
    )}>
      {!p.hideVolumeBar ? <VolumeBar p={p} tree={tree} /> : null}
      <div className="grid grid-cols-[minmax(0,1fr)_clamp(300px,30%,360px)] min-h-0 flex-1 @max-[951px]:grid-cols-[minmax(0,1fr)_280px] @max-[761px]:grid-cols-[minmax(0,1fr)_247px]">
        <section className="min-w-0 min-h-0 flex flex-col">
          <div className="ds-bar flex items-center h-11 py-0 px-4 gap-[9px] flex-none @max-[951px]:px-3">
            {p.barLeft}
            {isUpEnabled && (
              <Button variant="plain" className={pathAction}
                aria-label="返回上一级"
                onClick={() => onNavigate(parent.path)}
              >
                <ArrowLeft size={17} />
              </Button>
            )}
            <FolderOpen size={17} className="shrink-0 text-link" />
            <div ref={crumbsRef} className="flex items-center overflow-auto [scrollbar-width:none] gap-1.5">
              {crumbs.map((c, i) => (
                <Button variant="plain" className={`${pathAction} disabled:text-[14px] disabled:font-semibold disabled:text-ink`}
                  key={c.path}
                  disabled={isBusy || i === crumbs.length - 1}
                  data-tip={c.path}
                  onClick={() => onNavigate(c.path)}
                >
                  {i > 0 && <ChevronRight size={14} />}
                  {c.name}
                </Button>
              ))}
            </div>
            {root?.path && (
              <Button variant="plain" className={pathAction} aria-label="复制路径" onClick={() => copy(root.path)}>
                {copied === root.path ? (
                  <Check size={16} />
                ) : (
                  <Copy size={16} />
                )}
              </Button>
            )}
            {p.inlineStatus ? <InlineScanStatus p={p} onDetails={() => setDetails(true)} /> : null}
            <RadioGroup variant="plain" aria-label="图表样式" value={diskChart}
              onChange={diskChart => updateSettings({ diskChart })}
              className="ds-modes ml-auto flex flex-none items-center rounded-control bg-raised p-[3px]"
              itemClassName={buttonVariants({ variant: "plain", className: chartMode })}
              options={[
                { value: "sunburst", label: <><ChartPie size={15} />扇形</> },
                { value: "treemap", label: <><LayoutGrid size={15} />方格</> },
              ]} />
          </div>
          <div
            ref={canvas}
            className="ds-canvas flex-1 min-h-0 relative grid place-items-center my-1 mx-5 isolate overflow-hidden @max-[951px]:mx-2.5 @max-[951px]:my-0"
            data-busy={isBusy}
            onPointerMove={(e) => {
              const target = chartNode(e.target);
              const key = target?.dataset.node;
              if (!target || !key) {
                if (hover) setHover(undefined);
                return;
              }
              pointer.current.x = e.clientX;
              pointer.current.y = e.clientY;
              pointer.current.follow?.();
              if (!hover?.isChart || key !== hotKey || hover.isKeyboard || (hover.group && hover.group !== target)) {
                setHover({ key, isChart: true, group: target.hasAttribute("aria-label") ? target : undefined });
              }
            }}
            onPointerLeave={() => setHover(undefined)}
            onFocus={event => {
              const target = chartNode(event.target);
              if (target?.dataset.node && target.hasAttribute("aria-label") && target.matches(":focus-visible")) {
                setHover({ key: target.dataset.node, isChart: true, group: target, isKeyboard: true });
              }
            }}
            onBlur={() => { if (hover?.isKeyboard) setHover(undefined); }}
            onClick={(e) => {
              const node = nodes.get(chartNode(e.target)?.dataset.node ?? "")?.node;
              if (node) drill(node);
            }}
            onContextMenu={(e) => {
              const node = nodes.get(chartNode(e.target)?.dataset.node ?? "")?.node;
              if (!node?.path) return;
              e.preventDefault();
              setMenu({ node, x: e.clientX, y: e.clientY });
            }}
          >
            {root && rows.length ? (
              <Chart
                key={JSON.stringify([p.scanID, root.path])}
                onGroup={isBusy ? undefined : setGroup}
                {...bounds}
                root={root}
                hot={hot?.node}
                isLive={
                  !parent &&
                  (isLive ||
                    (!!host && motion === "standard") ||
                    (!host && !!snapshot?.time && Date.now() - snapshot.time < 1400))
                }
                onUp={isUpEnabled ? () => onNavigate(parent.path) : undefined}
              />
            ) : (
              <div className="text-muted flex flex-col justify-center items-center gap-[15px]">
                <HardDrive size={45} strokeWidth={1.4} />
                {error
                  ? "无法显示扫描结果"
                  : isBusy
                    ? "正在读取目录…"
                    : p.isPending
                      ? "正在加载…"
                      : p.isStopped
                        ? "扫描已停止"
                        : root
                          ? "目录为空"
                          : p.onScan
                            ? "点击「开始扫描」查看空间分布"
                            : "暂无可扫描的分区"}
              </div>
            )}
          </div>
          <div className="flex items-center text-muted h-[43px] flex-none justify-center gap-[9px] whitespace-nowrap py-0 px-3.5 text-[12px] overflow-hidden @max-[761px]:gap-1 [&>span]:truncate">
            {isFailed ? (
              "复制失败"
            ) : isBusy && !hot ? (
              <>
                <FolderOpen size={15} />
                {snapshot ? "正在重新扫描" : "正在扫描"}
                <span data-tip={p.currentPath}>
                  {middleTruncatePath(p.currentPath || v.mount, 54)}
                </span>
                {p.scanned != null && bytes(p.scanned)}
              </>
            ) : (
              caption && (
                <>
                  <FolderTree size={15} />
                  {!hot && "大目录"}
                  {!hot ? (
                    <div className="flex min-w-0 overflow-hidden">
                      {route.map((c, i) => (
                        <Button variant="link" className="block min-w-0 truncate hover:underline"
                          key={c.path}
                          onClick={() => onNavigate(c.path)}
                          data-tip={c.path}
                        >
                          {(i > 0 || host) && !c.name.startsWith("/")
                            ? "/"
                            : ""}
                          {c.name}
                        </Button>
                      ))}
                    </div>
                  ) : (
                    <Button variant="link" className="block min-w-0 truncate disabled:text-ink"
                      disabled={
                        !caption.path || !caption.children?.length || isBusy
                      }
                      data-tip={caption.path}
                      onClick={() => drill(caption)}
                    >
                      {middleTruncatePath(caption.path || caption.name, 50)}
                    </Button>
                  )}
                  <b className="text-ink">{bytes(caption.size)}</b>占
                  {parent ? "本层" : host ? label : "已扫描"}{" "}
                  {percent(caption.size, root!.size)}
                </>
              )
            )}
          </div>
        </section>
        <aside className="min-w-0 min-h-0 flex flex-col border-l border-line [--pad:14px] @max-[951px]:[--pad:9px]">
          <div className="flex items-center h-12.5 py-0 px-(--pad) gap-[9px] flex-none">
            <strong className="flex-none text-[14px] text-ink">
              {snapshot && (isBusy || error || p.isStopped)
                ? "上次结果"
                : "目录明细"}
            </strong>
            <span className="min-w-0 truncate text-[12px] text-muted">
              {rows.length} 项{" "}
              {parent && tree && root
                ? " / 占" + label + " " + percent(root.size, tree.size)
                : ""}
            </span>
            <b className="ml-auto text-[14px] whitespace-nowrap">{root ? bytes(root.size) : "—"}</b>
          </div>
          <div className={`${directoryColumns} h-[31px] flex-none bg-canvas text-[12px] text-muted`}>
            <Button variant="plain" className="justify-start gap-1.5 hover:text-link" disabled={isLive} onClick={() => changeSort("name")}>
              {isLive ? "发现顺序" : "名称"}
              {!isLive &&
                sort.key === "name" &&
                (sort.dir === 1 ? (
                  <ArrowUp size={13} />
                ) : (
                  <ArrowDown size={13} />
                ))}
            </Button>
            <span>{isLive ? "占已扫描" : "本层占比"}</span>
            <Button variant="plain" className="justify-end gap-1.5 hover:text-link" disabled={isLive} onClick={() => changeSort("size")}>
              大小
              {!isLive &&
                sort.key === "size" &&
                (sort.dir === 1 ? (
                  <ArrowUp size={13} />
                ) : (
                  <ArrowDown size={13} />
                ))}
            </Button>
          </div>
          <div className="ds-list flex-1 overflow-auto min-h-0" key={path} onPointerLeave={() => setHover(undefined)}>
            {isLive && !rows.length && (
              <div className="py-0 px-6 [&>div]:my-7 [&>div]:h-[9px] [&>div]:rounded-control [&>div]:bg-raised" aria-label="等待扫描结果">
                {[68, 47, 77, 55, 38].map((w) => (
                  <div key={w} style={{ width: w + "%" }} />
                ))}
              </div>
            )}
            {rows.map((n) => {
              const isDrillable =
                n.path &&
                n.isDir &&
                !n.isAggregate &&
                (n.children?.length || !host);
              const Icon = n.isDir ? Folder : File;
              return (
                <div
                  key={n.key}
                  className={
                    "ds-row group/dir relative hover:bg-item-selected focus-within:bg-item-selected " + (hot?.branch === n.key ? "ds-hot bg-item-selected" : "")
                  }
                  onPointerEnter={() => setHover({ key: n.key!, isChart: false })}
                  onContextMenu={(e) => {
                    if (!n.path) return;
                    e.preventDefault();
                    setMenu({ node: n, x: e.clientX, y: e.clientY });
                  }}
                >
                  <Button variant="plain"
                    className={`ds-data ${directoryColumns} h-[42px] pb-1.5 @max-[951px]:text-[12px] [&>svg]:text-muted`}
                    disabled={isBusy || !isDrillable}
                    onClick={() => drill(n)}
                    data-tip={n.path || n.name}
                  >
                    <span className="flex min-w-0 items-center gap-2 truncate text-left">
                      <Icon
                        size={16}
                        strokeWidth={1.6}
                        fill={n.color}
                        fillOpacity={0.78}
                        color={n.color}
                      />
                      <span className="min-w-0 truncate">{n.name}</span>
                    </span>
                    <span className="text-[12px] text-muted">{percent(n.size, root!.size)}</span>
                    <b>{bytes(n.size)}</b>
                    {isDrillable && !isBusy ? <ChevronRight size={13} /> : null}
                    <i className="absolute right-[calc(var(--pad)+17px)] bottom-1 left-[calc(var(--pad)+24px)] h-[3px] rounded-[2px] bg-raised">
                      <i className="block h-full rounded-[2px]"
                        style={{
                          width:
                            Math.min(100, (n.size / root!.size) * 100) + "%",
                          background: n.color,
                        }}
                      />
                    </i>
                  </Button>
                  {n.path && (
                    <Button variant="plain"
                      className="size-6.5 absolute right-1.5 top-[5px] bg-item-selected opacity-0 pointer-events-none text-link rounded-control group-hover/dir:pointer-events-auto group-hover/dir:opacity-100 group-focus-within/dir:pointer-events-auto group-focus-within/dir:opacity-100"
                      aria-label={"复制 " + n.path}
                      onClick={() => copy(n.path)}
                    >
                      {copied === n.path ? (
                        <Check size={14} />
                      ) : (
                        <Copy size={14} />
                      )}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
          {(error || warning || p.accessHint) && (
            <div className={cn("m-2.5 flex shrink-0 items-center gap-2 rounded-panel px-2.5 py-[9px] text-xs",
              error || warning ? "bg-warn-soft text-warn" : "bg-raised text-muted")}>
              {error || warning
                ? <TriangleAlert aria-hidden className="shrink-0" size={16} strokeWidth={1.5} />
                : <Shield aria-hidden className="shrink-0" size={16} strokeWidth={1.5} />}
              <span className="min-w-0 truncate" data-tip={error || warning || p.accessHint} data-tip-overflow>
                {error || warning || p.accessHint}
              </span>
              {!error && p.issueDetails}
              {(!p.issueDetails || p.onPrivacy || error) && <Button variant="plain" className="ml-auto shrink-0 gap-1.5 text-link disabled:opacity-50"
                disabled={!!p.onPrivacy && !error && p.isPending}
                onClick={
                  p.onPrivacy && !error ? p.onPrivacy : () => setDetails(true)
                }
              >
                {p.onPrivacy && !error ? "设置权限" : "查看详情"}
              </Button>}
            </div>
          )}
        </aside>
      </div>
      {!p.inlineStatus ? <ScanStatus p={p} onDetails={() => setDetails(true)} /> : null}
      {hover?.isChart && (hot || hover.group) && root && tree && !menu && !group && (
        <DiskTooltip pointer={pointer} group={hover.group} isKeyboard={hover.isKeyboard}>
          {hot && <>
          <b>{middleTruncatePath(hot.node.path || hot.node.name, 40)}</b>
          <br />
          {bytes(hot.node.size)}　占本层 {percent(hot.node.size, root.size)}
          {parent && "　占" + label + " " + percent(hot.node.size, tree.size)}
          </>}
        </DiskTooltip>
      )}
      {menu && (
        <ActionMenu x={menu.x} y={menu.y} className={`${diskPopup} w-[195px] p-[5px]`} onClose={() => setMenu(undefined)}>
          <MenuItem label="复制路径" className={contextAction} onClick={() => copy(menu.node.path)} />
          {!isBusy && p.onReveal && (
            <MenuItem label={p.revealLabel ?? "显示位置"} className={contextAction}
              onClick={() => p.onReveal?.(menu.node.path, !!menu.node.isDir)} />
          )}
        </ActionMenu>
      )}
      {group && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setGroup(undefined);
          }}
        >
          <DialogContent aria-describedby={undefined}>
            <div className="flex justify-between">
              <DialogTitle>其余 {group.length} 项</DialogTitle>
              <Button variant="plain" aria-label="关闭" onClick={() => setGroup(undefined)}>
                <X size={18} />
              </Button>
            </div>
            <div className="mt-4">
              {group.map((n) => (
                <Button variant="row"
                  key={n.key}
                  className="flex w-full justify-between gap-4 py-2 text-sm enabled:hover:text-link"
                  data-tip={n.path}
                  disabled={
                    !n.isDir || !n.path || (!n.children?.length && !!host)
                  }
                  onClick={() => {
                    setGroup(undefined);
                    drill(n);
                  }}
                >
                  <span className="truncate">{n.name}</span>
                  <span className="shrink-0">{bytes(n.size)}</span>
                </Button>
              ))}
            </div>
          </DialogContent>
        </Dialog>
      )}
      {isDetails && <Details p={p} onClose={() => setDetails(false)} />}
    </div>
  );
}
