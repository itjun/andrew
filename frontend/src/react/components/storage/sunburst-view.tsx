import { cn } from "@/react/lib/utils";
import { NativeSelect, NativeSelectOption } from "@/react/components/ui/native-select";
import { Button } from "@/react/components/ui/button";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
import { copyText } from "@/utils/clipboard";
import { formatBytesSI as bytes } from "@/utils/format";
import { useThemeKey } from "@/react/lib/use-theme-mode";
import { isMacPlatform } from "@/react/lib/platform";
import { updateSettings, useSettings } from "@/react/state/settings";
import { Dialog, DialogContent, DialogTitle } from "../ui/dialog";
import { SunburstChart } from "./sunburst-chart";
import { TreemapChart } from "./treemap-chart";
import { percent } from "./chart-motion";
import { formatScanCount } from "./scan-pill";
import { decorateTree } from "./sunburst-colors";
import {
  findSunburstNode,
  sunburstCrumbsFromTree,
  middleTruncatePath,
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
const chartMode = "h-[27px] w-18 gap-1.5 rounded-panel text-muted enabled:hover:text-link aria-pressed:bg-surface aria-pressed:font-semibold aria-pressed:text-link @max-[951px]:w-15 @max-[761px]:w-11 @max-[761px]:[&_svg]:hidden";
const contextAction = "h-auto justify-start gap-1.5 px-2.5 py-[5px] enabled:hover:bg-item-selected";
const diskPopup = "max-w-[270px] rounded-[8px] border border-line-strong bg-surface text-[12px] leading-[1.7] wrap-anywhere text-ink";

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
  facts?: [string, string][];
  onScan?: () => void;
  onStop?: () => void;
  onPrivacy?: () => void;
  accessHint?: string;
  currentPath?: string;
  onReveal?: (path: string, isDir: boolean) => void;
  revealLabel?: string;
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
  } = p;
  const isBusy = !!started;
  const ratio = (n: number) =>
    Math.min(100, (n / Math.max(1, v.total)) * 100) + "%";
  const total = tree?.children?.reduce((sum, n) => sum + n.size, 0) || 0;
  return (
    <header
      className={"ds-volume flex h-[74px] flex-none items-center gap-[3cqw] border-b border-line px-6 @max-[951px]:gap-4 @max-[951px]:px-3.5 @max-[761px]:gap-[9px] @max-[761px]:text-[12px] " + (!host ? "disk-space-pathbar drag-region" : "")}
    >
      <div className="ds-drive no-drag relative flex w-[15cqw] min-w-[134px] items-center gap-[13px] text-link focus-within:outline-2 focus-within:outline-link @max-[761px]:min-w-[105px] @max-[761px]:gap-1.5">
        <HardDrive size={30} />
        <div className="min-w-0 truncate">
          <strong className="block min-w-0 truncate text-[16px] text-ink @max-[761px]:text-[14px]">
            {host
              ? v.mount === "/"
                ? "根分区　/"
                : v.mount || "暂无分区"
              : "本机"}
            {mounts && mounts.length > 1 && <ChevronDown className="ml-[5px] inline" size={15} />}
          </strong>
          <span className="text-[12px] text-muted">
            {host ||
              (p.roots?.length ? p.roots.length + " 个扫描目录" : "本机磁盘")}
          </span>
        </div>
        {mounts && mounts.length > 1 && (
          <NativeSelect className="absolute inset-0 w-full opacity-0"
            aria-label="挂载点"
            value={v.mount}
            disabled={isBusy}
            onChange={(e) => onMount?.(e.target.value)}
          >
            {mounts.map((d) => (
              <NativeSelectOption key={d.mount} value={d.mount}>
                {d.mount}　{bytes(d.used)} / {bytes(d.total)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}
      </div>
      <div className="ds-capacity flex-1 text-muted whitespace-nowrap [&_b]:text-ink">
        <div className="flex items-center gap-[7px] @max-[951px]:gap-1">
          已用 <b>{v.total ? bytes(v.used) : "—"}</b>{" "}
          <span className="@max-[761px]:hidden">/ {v.total ? bytes(v.total) : "—"}</span>{" "}
          <em className="ml-[5px] font-medium text-link not-italic">{percent(v.used, v.total)}</em>
          <span className="ml-auto">
            可用 <b>{v.total ? bytes(v.avail) : "—"}</b>
          </span>
        </div>
        <div className="ds-meter h-[9px] mt-2.5 bg-raised rounded-[8px] overflow-hidden [&_i]:h-full [&_i]:bg-line-strong">
          <div className="flex h-full items-center bg-line-strong" style={{ width: ratio(v.used) }}>
            {tree?.children?.map((n) => (
              <i
                key={n.key}
                title={n.name + " " + bytes(n.size)}
                style={{
                  background: n.color,
                  width: (n.size / Math.max(1, v.used, total)) * 100 + "%",
                }}
              />
            ))}
          </div>
        </div>
      </div>
      <Button variant="plain"
        className="ds-scan no-drag h-[34px] gap-1.5 rounded-[7px] bg-primary px-[15px] font-semibold text-on-accent hover:brightness-[1.09] disabled:opacity-60 @max-[761px]:px-2"
        disabled={isPending || !(isBusy ? onStop : onScan)}
        onClick={isBusy ? onStop : onScan}
      >
        {isBusy ? <Square size={14} /> : <RefreshCw size={15} />}
        {isBusy ? "停止扫描" : snapshot ? "重新扫描" : "开始扫描"}
      </Button>
    </header>
  );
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
    <footer className="ds-status flex items-center text-muted border-t border-line h-[37px] gap-[11px] flex-none whitespace-nowrap overflow-auto py-0 px-5.5 text-[12px] @max-[951px]:gap-2 @max-[951px]:px-3">
      {started ? (
        <i className="scan-dot size-[7px] rounded-full bg-link" />
      ) : warning || error ? (
        <Info className="ds-warn text-warn" size={15} />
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
        <dl className="ds-facts grid grid-cols-[90px_minmax(0,1fr)] gap-3 text-[13px] my-5 mx-0 wrap-anywhere whitespace-pre-line [&_dt]:text-muted">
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
              <dd>{error || warning}</dd>
            </>
          )}
        </dl>
        {s && previous && !started && !p.isStopped && !error && (
          <>
            <b>较上次{delta(s.tree.size - previous.tree.size)}</b>
            {changes.map((c) => (
              <div className="ds-change flex justify-between gap-2.5 text-[12px] mt-[9px] wrap-anywhere [&_span:last-child]:flex-none" key={c.path}>
                <span title={c.path}>{middleTruncatePath(c.path, 32)}</span>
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
  const { diskChart } = useSettings();
  const themeKey = useThemeKey();
  const isDark = themeKey.startsWith("dark");
  const colorTheme = themeKey.endsWith("malt") ? "malt" : "classic";
  const [isDetails, setDetails] = useState(false);
  const [copied, setCopied] = useState("");
  const [group, setGroup] = useState<SunburstNode[]>();
  const [hotKey, setHot] = useState("");
  const [sort, setSort] = useState({ key: "size", dir: -1 });
  const [menu, setMenu] = useState<{
    node: SunburstNode;
    x: number;
    y: number;
  }>();
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  const canvas = useRef<HTMLDivElement>(null);
  const crumbsRef = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const timer = useRef<number>(0);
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
    return () => {
      resize.disconnect();
      clearTimeout(timer.current);
    };
  }, []);
  useLayoutEffect(() => {
    const el = crumbsRef.current!;
    el.scrollLeft = el.scrollWidth;
    setHot("");
    setMenu(undefined);
  }, [path, diskChart, started]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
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
          "input,textarea,select,[contenteditable=true],[role=dialog]",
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
  async function copy(value: string) {
    setMenu(undefined);
    try {
      await copyText(value);
      setCopied(value);
    } catch {
      setCopied("复制失败");
    }
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(""), 1400);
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
      "ds-space @container flex flex-col min-h-0 min-w-0 flex-1 overflow-hidden bg-surface text-ink text-[13px] tabular-nums",
      "[&_:is(button,select):enabled]:cursor-pointer [&_button]:whitespace-nowrap",
      "[&_button:focus-visible]:-outline-offset-2 [&_button:focus-visible]:outline-link",
      "[&_svg]:flex-none [&_:is(b,strong)]:font-semibold",
    )}>
      <VolumeBar p={p} tree={tree} />
      <div className="ds-body grid grid-cols-[minmax(0,1fr)_clamp(300px,30%,360px)] min-h-0 flex-1 @max-[951px]:grid-cols-[minmax(0,1fr)_280px] @max-[761px]:grid-cols-[minmax(0,1fr)_247px]">
        <section className="ds-visual min-w-0 min-h-0 flex flex-col">
          <div className="ds-bar flex items-center h-12.5 py-0 px-5.5 gap-[9px] flex-none @max-[951px]:px-3">
            {isUpEnabled && (
              <Button variant="plain" className={pathAction}
                aria-label="返回上一级"
                onClick={() => onNavigate(parent.path)}
              >
                <ArrowLeft size={17} />
              </Button>
            )}
            <FolderOpen size={19} className="text-link" />
            <div ref={crumbsRef} className="ds-crumbs flex items-center overflow-auto [scrollbar-width:none] gap-1.5">
              {crumbs.map((c, i) => (
                <Button variant="plain" className={`${pathAction} disabled:text-[14px] disabled:font-semibold disabled:text-ink`}
                  key={c.path}
                  disabled={isBusy || i === crumbs.length - 1}
                  title={c.path}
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
            <div className="ds-modes flex items-center ml-auto bg-raised rounded-[8px] flex-none p-[3px]" role="group" aria-label="图表样式">
              <Button variant="plain" className={chartMode}
                aria-pressed={isFan}
                onClick={() => updateSettings({ diskChart: "sunburst" })}
              >
                <ChartPie size={15} />
                扇形
              </Button>
              <Button variant="plain" className={chartMode}
                aria-pressed={!isFan}
                onClick={() => updateSettings({ diskChart: "treemap" })}
              >
                <LayoutGrid size={15} />
                方格
              </Button>
            </div>
          </div>
          <div
            ref={canvas}
            className="ds-canvas flex-1 min-h-0 relative grid place-items-center my-1 mx-5 isolate overflow-hidden @max-[951px]:mx-2.5 @max-[951px]:my-0"
            data-busy={isBusy}
            onPointerMove={(e) => {
              const key =
                (e.target as Element).closest<HTMLElement>("[data-node]")
                  ?.dataset.node || "";
              setHot(key);
              if (tip.current) {
                tip.current.style.left =
                  Math.max(5, Math.min(innerWidth - 282, e.clientX + 15)) +
                  "px";
                tip.current.style.top =
                  (e.clientY + 108 > innerHeight
                    ? e.clientY - 104
                    : e.clientY + 16) + "px";
              }
            }}
            onPointerLeave={() => setHot("")}
            onClick={(e) => {
              const key = (e.target as Element).closest<HTMLElement>(
                "[data-node]",
              )?.dataset.node;
              const n = key && nodes.get(key)?.node;
              if (n) drill(n);
            }}
            onContextMenu={(e) => {
              if (!hot?.node.path) return;
              e.preventDefault();
              setMenu({ node: hot.node, x: e.clientX, y: e.clientY });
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
              <div className="ds-empty text-muted flex flex-col justify-center items-center gap-[15px]">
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
          <div className="ds-caption flex items-center text-muted h-[43px] flex-none justify-center gap-[9px] whitespace-nowrap py-0 px-3.5 text-[12px] overflow-hidden @max-[761px]:gap-1 [&>span]:truncate">
            {copied === "复制失败" ? (
              "复制失败"
            ) : isBusy && !hot ? (
              <>
                <FolderOpen size={15} />
                {snapshot ? "正在重新扫描" : "正在扫描"}
                <span title={p.currentPath}>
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
                    <div className="ds-route flex min-w-0 overflow-hidden">
                      {route.map((c, i) => (
                        <Button variant="link" className="block min-w-0 truncate hover:underline"
                          key={c.path}
                          onClick={() => onNavigate(c.path)}
                          title={c.path}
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
                      title={caption.path}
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
        <aside className="ds-side min-w-0 min-h-0 flex flex-col border-l border-line [--pad:14px] @max-[951px]:[--pad:9px]">
          <div className="ds-title flex items-center h-12.5 py-0 px-(--pad) gap-[9px] flex-none">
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
          <div className={`ds-columns ${directoryColumns} h-[31px] flex-none bg-canvas text-[12px] text-muted`}>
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
          <div className="ds-list flex-1 overflow-auto min-h-0" key={path} onPointerLeave={() => setHot("")}>
            {isLive && !rows.length && (
              <div className="ds-wait py-0 px-6 [&>div]:my-7 [&>div]:h-[9px] [&>div]:rounded-control [&>div]:bg-raised" aria-label="等待扫描结果">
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
                  onPointerEnter={() => setHot(n.key!)}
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
                    title={n.path || n.name}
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
                      className="ds-copy size-6.5 absolute right-1.5 top-[5px] bg-item-selected opacity-0 pointer-events-none text-link rounded-control group-hover/dir:pointer-events-auto group-hover/dir:opacity-100 group-focus-within/dir:pointer-events-auto group-focus-within/dir:opacity-100"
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
            <div className={cn("ds-warning m-2.5 flex shrink-0 items-center gap-2 rounded-panel px-2.5 py-[9px] text-xs",
              error || warning ? "bg-warn-soft text-warn" : "bg-raised text-muted")}>
              {error || warning
                ? <TriangleAlert aria-hidden className="shrink-0" size={16} strokeWidth={1.5} />
                : <Shield aria-hidden className="shrink-0" size={16} strokeWidth={1.5} />}
              <span className="min-w-0 truncate" data-tip={error || warning || p.accessHint} data-tip-overflow>
                {error || warning || p.accessHint}
              </span>
              <Button variant="plain" className="ml-auto shrink-0 gap-1.5 text-link disabled:opacity-50"
                disabled={!!p.onPrivacy && !error && p.isPending}
                onClick={
                  p.onPrivacy && !error ? p.onPrivacy : () => setDetails(true)
                }
              >
                {p.onPrivacy && !error ? "设置权限" : "查看详情"}
              </Button>
            </div>
          )}
        </aside>
      </div>
      <ScanStatus p={p} onDetails={() => setDetails(true)} />
      <div ref={tip} className="ds-tooltip fixed z-35 pointer-events-none hidden">
        {hot && root && tree && (
          <div key={hotKey} className={`${diskPopup} px-3 py-[9px]`}>
            <b>{middleTruncatePath(hot.node.path || hot.node.name, 40)}</b>
            <br />
            {bytes(hot.node.size)}　占本层 {percent(hot.node.size, root.size)}
            {parent && "　占" + label + " " + percent(hot.node.size, tree.size)}
          </div>
        )}
      </div>
      {menu && (
        <div className="ds-dismiss fixed z-35 inset-0" onPointerDown={() => setMenu(undefined)}>
          <div
            className={`ds-menu ${diskPopup} fixed z-35 w-[195px] p-[5px]`}
            role="menu"
            onPointerDown={(e) => e.stopPropagation()}
            style={{
              left: Math.min(menu.x, innerWidth - 203),
              top: Math.min(menu.y, innerHeight - 110),
            }}
          >
            <Button variant="menu" className={contextAction}
              autoFocus
              role="menuitem"
              onClick={() => copy(menu.node.path)}
            >
              复制路径
            </Button>
            {!isBusy && p.onReveal && (
              <Button variant="menu" className={contextAction}
                role="menuitem"
                onClick={() => {
                  setMenu(undefined);
                  p.onReveal?.(menu.node.path, !!menu.node.isDir);
                }}
              >
                {p.revealLabel}
              </Button>
            )}
          </div>
        </div>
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
                  title={n.path}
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
