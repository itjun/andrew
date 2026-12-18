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
      className={"ds-volume " + (!host ? "disk-space-pathbar drag-region" : "")}
    >
      <div className="ds-drive no-drag">
        <HardDrive size={30} />
        <div>
          <strong>
            {host
              ? v.mount === "/"
                ? "根分区　/"
                : v.mount || "暂无分区"
              : "本机"}
            {mounts && mounts.length > 1 && <ChevronDown size={15} />}
          </strong>
          <span>
            {host ||
              (p.roots?.length ? p.roots.length + " 个扫描目录" : "本机磁盘")}
          </span>
        </div>
        {mounts && mounts.length > 1 && (
          <select
            aria-label="挂载点"
            value={v.mount}
            disabled={isBusy}
            onChange={(e) => onMount?.(e.target.value)}
          >
            {mounts.map((d) => (
              <option key={d.mount} value={d.mount}>
                {d.mount}　{bytes(d.used)} / {bytes(d.total)}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="ds-capacity">
        <div>
          已用 <b>{v.total ? bytes(v.used) : "—"}</b>{" "}
          <span>/ {v.total ? bytes(v.total) : "—"}</span>{" "}
          <em>{percent(v.used, v.total)}</em>
          <span>
            可用 <b>{v.total ? bytes(v.avail) : "—"}</b>
          </span>
        </div>
        <div className="ds-meter">
          <div style={{ width: ratio(v.used) }}>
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
      <button
        className="ds-scan no-drag"
        disabled={isPending || !(isBusy ? onStop : onScan)}
        onClick={isBusy ? onStop : onScan}
      >
        {isBusy ? <Square size={14} /> : <RefreshCw size={15} />}
        {isBusy ? "停止扫描" : snapshot ? "重新扫描" : "开始扫描"}
      </button>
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
    <footer className="ds-status">
      {started ? (
        <i className="scan-dot" />
      ) : warning || error ? (
        <Info className="ds-warn" size={15} />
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
      <button onClick={onDetails}>
        扫描详情 <ChevronRight size={14} />
      </button>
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
          <button aria-label="关闭" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <dl className="ds-facts">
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
              <div className="ds-change" key={c.path}>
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
          "input,textarea,select,[contenteditable=true]",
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
    <div className="ds-space">
      <VolumeBar p={p} tree={tree} />
      <div className="ds-body">
        <section className="ds-visual">
          <div className="ds-bar">
            {isUpEnabled && (
              <button
                aria-label="返回上一级"
                onClick={() => onNavigate(parent.path)}
              >
                <ArrowLeft size={17} />
              </button>
            )}
            <FolderOpen size={19} className="text-link" />
            <div ref={crumbsRef} className="ds-crumbs">
              {crumbs.map((c, i) => (
                <button
                  key={c.path}
                  disabled={isBusy || i === crumbs.length - 1}
                  title={c.path}
                  onClick={() => onNavigate(c.path)}
                >
                  {i > 0 && <ChevronRight size={14} />}
                  {c.name}
                </button>
              ))}
            </div>
            {root?.path && (
              <button aria-label="复制路径" onClick={() => copy(root.path)}>
                {copied === root.path ? (
                  <Check size={16} />
                ) : (
                  <Copy size={16} />
                )}
              </button>
            )}
            <div className="ds-modes" role="group" aria-label="图表样式">
              <button
                aria-pressed={isFan}
                onClick={() => updateSettings({ diskChart: "sunburst" })}
              >
                <ChartPie size={15} />
                扇形
              </button>
              <button
                aria-pressed={!isFan}
                onClick={() => updateSettings({ diskChart: "treemap" })}
              >
                <LayoutGrid size={15} />
                方格
              </button>
            </div>
          </div>
          <div
            ref={canvas}
            className="ds-canvas"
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
              <div className="ds-empty">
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
          <div className="ds-caption">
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
                    <div className="ds-route">
                      {route.map((c, i) => (
                        <button
                          key={c.path}
                          onClick={() => onNavigate(c.path)}
                          title={c.path}
                        >
                          {(i > 0 || host) && !c.name.startsWith("/")
                            ? "/"
                            : ""}
                          {c.name}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <button
                      disabled={
                        !caption.path || !caption.children?.length || isBusy
                      }
                      title={caption.path}
                      onClick={() => drill(caption)}
                    >
                      {middleTruncatePath(caption.path || caption.name, 50)}
                    </button>
                  )}
                  <b>{bytes(caption.size)}</b>占
                  {parent ? "本层" : host ? label : "已扫描"}{" "}
                  {percent(caption.size, root!.size)}
                </>
              )
            )}
          </div>
        </section>
        <aside className="ds-side">
          <div className="ds-title">
            <strong>
              {snapshot && (isBusy || error || p.isStopped)
                ? "上次结果"
                : "目录明细"}
            </strong>
            <span>
              {rows.length} 项{" "}
              {parent && tree && root
                ? " / 占" + label + " " + percent(root.size, tree.size)
                : ""}
            </span>
            <b>{root ? bytes(root.size) : "—"}</b>
          </div>
          <div className="ds-columns">
            <button disabled={isLive} onClick={() => changeSort("name")}>
              {isLive ? "发现顺序" : "名称"}
              {!isLive &&
                sort.key === "name" &&
                (sort.dir === 1 ? (
                  <ArrowUp size={13} />
                ) : (
                  <ArrowDown size={13} />
                ))}
            </button>
            <span>{isLive ? "占已扫描" : "本层占比"}</span>
            <button disabled={isLive} onClick={() => changeSort("size")}>
              大小
              {!isLive &&
                sort.key === "size" &&
                (sort.dir === 1 ? (
                  <ArrowUp size={13} />
                ) : (
                  <ArrowDown size={13} />
                ))}
            </button>
          </div>
          <div className="ds-list" key={path} onPointerLeave={() => setHot("")}>
            {isLive && !rows.length && (
              <div className="ds-wait" aria-label="等待扫描结果">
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
                    "ds-row " + (hot?.branch === n.key ? "ds-hot" : "")
                  }
                  onPointerEnter={() => setHot(n.key!)}
                  onContextMenu={(e) => {
                    if (!n.path) return;
                    e.preventDefault();
                    setMenu({ node: n, x: e.clientX, y: e.clientY });
                  }}
                >
                  <button
                    className="ds-data"
                    disabled={isBusy || !isDrillable}
                    onClick={() => drill(n)}
                    title={n.path || n.name}
                  >
                    <span>
                      <Icon
                        size={16}
                        strokeWidth={1.6}
                        fill={n.color}
                        fillOpacity={0.78}
                        color={n.color}
                      />
                      <span>{n.name}</span>
                    </span>
                    <span>{percent(n.size, root!.size)}</span>
                    <b>{bytes(n.size)}</b>
                    {isDrillable && !isBusy ? <ChevronRight size={13} /> : null}
                    <i>
                      <i
                        style={{
                          width:
                            Math.min(100, (n.size / root!.size) * 100) + "%",
                          background: n.color,
                        }}
                      />
                    </i>
                  </button>
                  {n.path && (
                    <button
                      className="ds-copy"
                      aria-label={"复制 " + n.path}
                      onClick={() => copy(n.path)}
                    >
                      {copied === n.path ? (
                        <Check size={14} />
                      ) : (
                        <Copy size={14} />
                      )}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {(error || warning) && (
            <div className="ds-warning">
              <TriangleAlert size={15} />
              <span title={error || warning}>{error || warning}</span>
              <button
                onClick={
                  p.onPrivacy && !error ? p.onPrivacy : () => setDetails(true)
                }
              >
                {p.onPrivacy && !error ? "授权" : "查看详情"}
              </button>
            </div>
          )}
        </aside>
      </div>
      <ScanStatus p={p} onDetails={() => setDetails(true)} />
      <div ref={tip} className="ds-tooltip">
        {hot && root && tree && (
          <div key={hotKey}>
            <b>{middleTruncatePath(hot.node.path || hot.node.name, 40)}</b>
            <br />
            {bytes(hot.node.size)}　占本层 {percent(hot.node.size, root.size)}
            {parent && "　占" + label + " " + percent(hot.node.size, tree.size)}
          </div>
        )}
      </div>
      {menu && (
        <div className="ds-dismiss" onPointerDown={() => setMenu(undefined)}>
          <div
            className="ds-menu"
            role="menu"
            onPointerDown={(e) => e.stopPropagation()}
            style={{
              left: Math.min(menu.x, innerWidth - 203),
              top: Math.min(menu.y, innerHeight - 110),
            }}
          >
            <button
              autoFocus
              role="menuitem"
              onClick={() => copy(menu.node.path)}
            >
              复制路径
            </button>
            {!isBusy && p.onReveal && (
              <button
                role="menuitem"
                onClick={() => {
                  setMenu(undefined);
                  p.onReveal?.(menu.node.path, !!menu.node.isDir);
                }}
              >
                {p.revealLabel}
              </button>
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
              <button aria-label="关闭" onClick={() => setGroup(undefined)}>
                <X size={18} />
              </button>
            </div>
            <div className="mt-4">
              {group.map((n) => (
                <button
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
                </button>
              ))}
            </div>
          </DialogContent>
        </Dialog>
      )}
      {isDetails && <Details p={p} onClose={() => setDetails(false)} />}
    </div>
  );
}
