import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, ExternalLink, RefreshCw, X } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api } from "@/api";
import { JavaList } from "./java-list";
import { useSettings } from "@/react/state/settings";
import { AppLogDialog } from "@/react/components/app-log-dialog";
import { TextCopy } from "@/react/components/text-reader";
import { AppStoreIcon } from "@/react/components/appstore-icon";
import { Button } from "@/react/components/ui/button";
import { Tag } from "@/react/components/ui/tag";
import { FlashNotices, Notice, Page } from "@/react/components/page";
import { Dialog, DialogContent, DialogTitle } from "@/react/components/ui/dialog";
import { AppChartsDialog, AppMenu, serviceNameColors } from "@/react/pages/host-apps";
import { useProgressiveList } from "@/react/lib/use-progressive-list";
import { MOTION_MS, usePresence } from "@/react/lib/motion";
import { REDUCED_MOTION, SMOOTH } from "@/react/lib/smooth";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { useSession } from "@/react/state/session";
import { copyText } from "@/utils/clipboard";
import { componentView, filterInstances, instanceKey, instancePath, javaSamples, listenPorts, type ProcessSample, uninstallPrompt, type ComponentView, type Instance } from "@/utils/componentMonitor";
import { formatBytes, formatDurationLong, formatErr } from "@/utils/format";
import { getSftpLocation, saveSftpLocation } from "@/utils/sftpLocationState";

function categoryLabel(categories: { id: string; label: string }[], id: string) {
  return categories.find((c) => c.id === id)?.label || id;
}

/** 列表卡只展示短版本；完整探测串留在 title / 详情里。 */
function shortVersion(raw: string): string {
  const text = raw.trim();
  if (!text) return "";
  const semver = text.match(/\d+\.\d+(?:\.\d+)?(?:[-+][\w.~]+)?/);
  if (semver) return semver[0];
  if (text.length <= 20) return text;
  return `${text.slice(0, 20)}…`;
}

function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      {children}
    </section>
  );
}

function DetailKV({ rows }: { rows: { label: string; value: ReactNode }[] }) {
  return (
    <div className="grid grid-cols-[5rem_minmax(0,1fr)] gap-x-3 gap-y-2 bg-raised p-3 text-xs">
      {rows.map((row) => (
        <div key={row.label} className="contents">
          <div className="text-muted">{row.label}</div>
          <div className="min-w-0 break-all text-ink">{row.value || "—"}</div>
        </div>
      ))}
    </div>
  );
}

function Status({ text }: { text: string }) {
  const tone = text === "运行中" || text === "已安装" ? "ok"
    : text === "健康异常" || text === "订阅离线" ? "danger"
    : text === "检测失败" || text === "已停止" || text === "部分离线" || text === "实例不足" ? "warn" : "neutral";
  return <Tag tone={tone} className="shrink-0">{text}</Tag>;
}

function copyable(label: string, value?: string) {
  return value ? <span className="select-text">{value} <TextCopy text={value} label={"复制" + label} /></span> : "—";
}

function InstanceRow({ host, row, onLog }: {
  host: string;
  row: Instance;
  onLog: (row: Instance) => void;
}) {
  const session = useSession();
  const isInspectable = row.pid > 0 && !!row.start;
  const detail = useQuery({
    queryKey: ["component-detail", host, row.pid, row.start],
    enabled: isInspectable,
    queryFn: () => api.componentDetail(host, { pid: row.pid, start: row.start }),
    retry: false,
    gcTime: 0,
  });
  const info = detail.data;
  const path = instancePath(row);
  const entryDir = row.entry && path?.startsWith("/") && path !== row.workDir ? path.slice(0, path.lastIndexOf("/")) || "/" : "";
  const directory = entryDir || info?.workDir || row.workDir;
  const state = instanceStatus(row);
  const start = row.startedAt ? new Date(row.startedAt * 1000).toLocaleString("sv-SE", { hour12: false }) : "";
  function openFolder() {
    const prev = getSftpLocation(host);
    if (directory !== prev.remoteCwd) {
      saveSftpLocation(host, {
        remoteCwd: directory,
        remoteBack: prev.remoteCwd ? [...prev.remoteBack, prev.remoteCwd] : prev.remoteBack,
        remoteFwd: [],
      });
    }
    session.setTool("files");
  }
  return (
    <section className="space-y-2 border-b border-line py-3 last:border-0">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 break-all text-sm font-semibold text-ink">{row.name}</span>
        {row.pid > 0 && <span className="text-xs tabular-nums text-muted">PID {row.pid}</span>}
        <Status text={state} />
      </div>
      {row.pid > 0 && !isInspectable && <Notice tone="warn" text="未能确认进程的启动时间，请刷新后再试。" />}
      {(isInspectable || row.entry || row.image || row.launch) && (
        <DetailKV rows={[
          { label: "启动方式", value: row.launch },
          { label: "监听端口", value: row.ports?.join("、") || "未获取" },
          ...(row.image ? [{ label: "镜像", value: row.image }] : []),
          ...(row.entry ? [{ label: "启动入口", value: copyable("启动入口", row.entry) }] : []),
          ...(isInspectable ? [
            { label: "启动时间", value: start },
            { label: "运行时长", value: formatDurationLong(row.elapsed) },
          ] : []),
        ]} />
      )}
      {isInspectable && (
        detail.error ? <Notice text={formatErr(detail.error)} /> : !info ? <p className="text-xs text-muted">正在读取进程详情…</p> :
        <DetailKV rows={[
          { label: "运行用户", value: row.user },
          { label: "启动命令", value: copyable("启动命令", info.command) },
          { label: "工作目录", value: copyable("工作目录", info.workDir) },
          { label: "可执行文件", value: copyable("可执行文件", info.executable) },
          { label: "CPU / 内存", value: row.cpu.toFixed(1) + "% / " + formatBytes(row.rss) },
          { label: "磁盘 IO", value: info.io || "未获取" },
          ...(row.component === "java" ? [{ label: "JVM 堆", value: info.heap || "未显式设置" }] : []),
          { label: "日志来源", value: info.logKind || "未找到独立日志或无权读取" },
          ...(info.source ? [{ label: "日志位置", value: copyable("日志位置", info.source) }] : []),
        ]} />
      )}
      {isInspectable && (
        <div className="flex flex-wrap gap-2">
          {directory.startsWith("/") && !row.containerId && (
            <Button size="sm" onClick={openFolder}>打开目录</Button>
          )}
          <Button size="sm" onClick={() => onLog(row)}>查看日志</Button>
        </div>
      )}
    </section>
  );
}

function instanceStatus(row: Instance) {
  if (row.status === "unhealthy") return "健康异常";
  return row.status === "running" ? "运行中" : "已停止";
}

function componentListTitle(item: ComponentView) {
  if (item.isRuntime) return "应用详情";
  return item.id === "docker" ? "容器列表" : "服务实例";
}

function Applications({ host, item, history, isUnknown, onBack, onRefresh, isRefreshing, children }: {
  host: string;
  item: ComponentView;
  history: Map<string, ProcessSample[]>;
  isUnknown: boolean;
  onBack: () => void;
  onRefresh: () => Promise<boolean>;
  isRefreshing: boolean;
  children: ReactNode;
}) {
  const [filter, setFilter] = useState("");
  const [menu, setMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  const [dialog, setDialog] = useState<{ kind: "process" | "logs" | "charts"; row: Instance } | null>(null);
  const rows = [...item.groups.values()].flat();
  const colors = serviceNameColors(rows.map((row) => ({ service: row.name })));
  const filtered = filterInstances(rows, filter);
  const visible = useProgressiveList(filtered, filter);
  const target = menu && filtered.find((row) => instanceKey(row) === menu.key);
  const isDocker = item.id === "docker";
  const label = isDocker ? "容器名称" : item.isRuntime ? "应用名称" : "实例名称";

  useEffect(() => {
    if (menu && !target) setMenu(null);
  }, [menu, target]);

  return (
    <Page onRefresh={onRefresh} refreshing={isRefreshing}
      toolbar={
        <>
          <Button variant="ghost" className="gap-1 px-1 text-info" onClick={onBack}>
            <ChevronLeft size={16} />组件监测
          </Button>
          <div className="flex min-w-0 flex-wrap items-center gap-2 border-l border-line pl-3">
            <AppStoreIcon id={item.id} size={32} />
            <h1 className="uiux-page-title">{item.name} {componentListTitle(item)}</h1>
            {item.count && <span className="text-sm text-muted">{item.count}</span>}
          </div>
          <div className="ml-auto flex min-w-0 flex-[1_1_280px] items-center justify-end gap-2">
            <input type="search" aria-label="搜索进程" className="motion-field h-8 w-64 min-w-0 rounded-control px-3 text-sm"
              placeholder="搜索进程名、PID 或端口" value={filter} onChange={(e) => setFilter(e.target.value)} />
            <Button disabled={isRefreshing} onClick={() => void onRefresh()}>
              <RefreshCw size={14} />{isRefreshing ? "刷新中…" : "刷新"}
            </Button>
          </div>
        </>
      }>
      {children}
      {item.id === "java" ? (
        <JavaList host={host} rows={rows} filter={filter} history={history} isUnknown={isUnknown}
          onInspect={(row) => setDialog({ kind: "process", row })} onLogs={(row) => setDialog({ kind: "logs", row })} />
      ) : <>
      <div className="min-h-0 overflow-auto">
        <table className="w-full min-w-[980px] table-fixed border-collapse text-left text-sm tabular-nums">
          <colgroup>
            <col className="w-10" /><col className="w-[24%]" /><col className="w-20" /><col className="w-24" />
            <col className="w-20" /><col className="w-28" /><col className="w-48" /><col /><col className="w-24" />
          </colgroup>
          <thead className="sticky top-0 z-[1] bg-surface text-xs text-muted">
            <tr className="h-table-head border-b border-line">
              {["序", label, "PID", "端口", "CPU", "内存", "启动时间", isDocker ? "镜像" : "路径", "状态"].map((name, i) => (
                <th key={name} className={`px-3 font-semibold ${i >= 2 && i <= 5 ? "text-right" : ""}`}>{name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((row, i) => {
              const key = instanceKey(row);
              const path = instancePath(row);
              return (
                <tr key={key} tabIndex={0} aria-haspopup="menu" aria-expanded={menu?.key === key}
                  className="h-table-row border-b border-line hover:bg-item-hover aria-expanded:bg-item-selected aria-expanded:hover:bg-item-selected focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                  onContextMenu={(event) => {
                    event.preventDefault();
                    event.currentTarget.focus({ preventScroll: true });
                    setMenu({ key, x: event.clientX, y: event.clientY });
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
                    event.preventDefault();
                    const rect = event.currentTarget.getBoundingClientRect();
                    setMenu({ key, x: rect.left + 56, y: rect.bottom });
                  }}>
                  <td className="px-3 text-xs text-muted">{i + 1}</td>
                  <td className="px-3">
                    <div className="flex items-center gap-1.5">
                      <span className="size-2 shrink-0 rounded-full" style={{ background: colors.get(row.name) }} aria-hidden />
                      <span className="truncate font-semibold" title={row.name}>{row.name}</span>
                    </div>
                  </td>
                  <td className="px-3 text-right">{row.pid || "—"}</td>
                  <td className="truncate px-3 text-right" title={row.ports?.join(", ")}>{listenPorts(row) || "—"}</td>
                  <td className="px-3 text-right">{row.start ? row.cpu.toFixed(1) + "%" : "—"}</td>
                  <td className="px-3 text-right">{row.start ? formatBytes(row.rss) : "—"}</td>
                  <td className="truncate px-3" title={row.startedAt ? formatDurationLong(row.elapsed) : undefined}>
                    {row.startedAt ? new Date(row.startedAt * 1000).toLocaleString("sv-SE", { hour12: false }) : "—"}
                  </td>
                  <td className="truncate px-3" title={path}>{path || "—"}</td>
                  <td className="px-3"><Status text={instanceStatus(row)} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!filtered.length && <p role="status" className="py-8 text-center text-sm text-muted">
          {item.status.startsWith("检测") ? item.status : filter.trim() ? "没有匹配的进程" : "未发现运行实例"}
        </p>}
      </div>
      {menu && target && (
        <AppMenu target={menu} name={target.name} onClose={() => setMenu(null)}
          onOpenProcess={() => setDialog({ kind: "process", row: target })}
          onOpenLogs={target.start ? () => setDialog({ kind: "logs", row: target }) : undefined}
          onOpen={target.start && target.watchService ? () => setDialog({ kind: "charts", row: target }) : undefined} />
      )}
      </>}
      {dialog?.kind === "process" && (
        <Dialog open onOpenChange={(open) => { if (!open) setDialog(null); }}>
          <DialogContent aria-describedby={undefined} className="w-[min(640px,calc(100vw-32px))]">
            <div className="flex items-center justify-between">
              <DialogTitle>进程信息</DialogTitle>
              <Button variant="ghost" size="sm" aria-label="关闭" onClick={() => setDialog(null)}><X size={16} /></Button>
            </div>
            <InstanceRow host={host} row={dialog.row} onLog={(row) => setDialog({ kind: "logs", row })} />
          </DialogContent>
        </Dialog>
      )}
      {dialog?.kind === "logs" && <AppLogDialog host={host} row={dialog.row} onClose={() => setDialog(null)} />}
      {dialog?.kind === "charts" && dialog.row.component !== "java" && dialog.row.watchService && (
        <AppChartsDialog host={host} selectedService={dialog.row.watchService}
          isBun={dialog.row.component === "bun" || dialog.row.component === "node"} onClose={() => setDialog(null)} />
      )}
    </Page>
  );
}

const reducedMotion = window.matchMedia(REDUCED_MOTION);
const omega = 2 * Math.PI / SMOOTH.cards;
const cardSpring = { type: "spring", mass: 1, stiffness: omega ** 2, damping: 2 * omega } as const;
function subscribeMotionPreference(update: () => void) {
  reducedMotion.addEventListener("change", update);
  return () => reducedMotion.removeEventListener("change", update);
}

export function AppStorePage({ host }: { host: string }) {
  return <HostComponents key={host} host={host} />;
}

function HostComponents({ host }: { host: string }) {
  const flash = useFlashMessage();
  const javaRules = useSettings().javaSubscriptions.filter((r) => r.host === host);
  const [category, setCategory] = useState("all");
  const isReducedMotion = useSyncExternalStore(subscribeMotionPreference, () => reducedMotion.matches);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState("");
  const [isOpen, setOpen] = useState(false);
  const [isDetail, setDetail] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const scrollTop = useRef(0);
  useLayoutEffect(() => {
    const content = gridRef.current?.parentElement;
    if (!isDetail && content) content.scrollTop = scrollTop.current;
  }, [isDetail]);
  const presence = usePresence(isOpen);
  const query = useQuery({
    queryKey: ["appstore", host],
    queryFn: () => api.listAppStoreItems(host),
    refetchInterval: 60000,
    retry: false,
  });
  const data = query.data;
  const snapshot = useQuery({
    queryKey: ["component-snapshot", host],
    queryFn: () => api.componentSnapshot(host),
    enabled: !!data?.supported,
    refetchInterval: 10000,
    retry: false,
  });
  const [history, setHistory] = useState(new Map<string, ProcessSample[]>());
  const { data: sample, dataUpdatedAt } = snapshot;
  useEffect(() => {
    if (sample && !sample.javaError) {
      setHistory((previous) => javaSamples(previous, sample.instances ?? [], dataUpdatedAt));
    }
  }, [sample, dataUpdatedAt]);
  const isBunVisible = isDetail ? selected === "bun" || selected === "node"
    : data?.items?.some((item) => item.id === "bun" || item.id === "node");
  const bunWatch = useQuery({
    queryKey: ["apps", host],
    queryFn: () => api.agentWatchInstances(host),
    enabled: !!data?.supported && !!isBunVisible,
    refetchInterval: 10000,
    retry: false,
  });
  const isRefreshing = query.isFetching || snapshot.isFetching || (!!isBunVisible && bunWatch.isFetching);
  const isBusy = useRef(false);
  async function refreshList() {
    if (isBusy.current || isRefreshing) return false;
    isBusy.current = true;
    try {
      const [catalog, status, bun] = await Promise.all([
        query.refetch({ cancelRefetch: false }),
        data?.supported ? snapshot.refetch({ cancelRefetch: false }) : undefined,
        data?.supported && isBunVisible ? bunWatch.refetch({ cancelRefetch: false }) : undefined,
      ]);
      return !catalog.error && !status?.error && !bun?.error;
    } finally {
      isBusy.current = false;
    }
  }
  const categories = data?.categories ?? [];
  const items = (data?.items ?? []).map((item) => componentView(
    query.isError ? { ...item, installed: "unknown", installedVersion: "", installedMethods: [] } : item,
    snapshot.isError ? undefined : snapshot.data,
    snapshot.isError,
    !isBunVisible || bunWatch.isError || snapshot.isError ? undefined : bunWatch.data,
    javaRules,
  ));
  const kw = filter.trim().toLowerCase();
  const visible = items.filter((item) => (category === "all" || category === item.category)
    && [item.name, item.id, item.summary].some((text) => text.toLowerCase().includes(kw)));
  const current = items.find((item) => item.id === selected);
  useEffect(() => {
    if (!isOpen) return;
    function keydown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [isOpen]);

  const [action, setAction] = useState("");
  const actionRef = useRef(false);
  async function runAction(kind: "website" | "copy") {
    if (actionRef.current || !current || !data) return;
    actionRef.current = true;
    setAction(kind);
    try {
      if (kind === "website" && current.website) {
        await api.openExternalURL(current.website);
      } else if (kind === "copy") {
        await copyText(uninstallPrompt(current, data.os, data.arch));
        flash.showToast("已复制卸载提示词，可粘贴给 AI");
      }
    } catch (error) {
      flash.showError(formatErr(error));
    } finally {
      actionRef.current = false;
      setAction("");
    }
  }

  const problem = query.error || snapshot.error;
  const warnings = [...(snapshot.data?.warnings ?? [])];
  if ((!isDetail || selected === "go") && snapshot.data?.goError) warnings.push(snapshot.data.goError);
  if (isBunVisible && bunWatch.isError) warnings.push("无法读取 Bun 监视配置，仅显示实际进程");
  if (isDetail && current) {
    return (
      <Applications host={host} item={current} history={history} isUnknown={!snapshot.data || snapshot.isError || !!snapshot.data.javaError} onBack={() => setDetail(false)}
        onRefresh={refreshList} isRefreshing={isRefreshing}>
        {problem && <Notice text={formatErr(problem)} />}
        {warnings.length > 0 && <Notice tone="warn" text={warnings.join("。")} />}
      </Applications>
    );
  }
  return (
    <Page
      title="组件监测"
      toolsDivider={false}
      onRefresh={refreshList}
      refreshing={isRefreshing}
      actions={
        <Button variant="secondary" disabled={isRefreshing} onClick={() => void refreshList()}>
          {isRefreshing ? "刷新中…" : "刷新"}
        </Button>
      }
      toolbar={
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {[{ id: "all", label: "全部" }, ...categories].map((c) => (
              <Button key={c.id} variant="secondary" aria-pressed={category === c.id} onClick={() => setCategory(c.id)}>
                {c.label}
              </Button>
            ))}
          </div>
          <input className="motion-field h-8 min-w-[160px] flex-1 rounded-control px-3 text-sm"
            placeholder="搜索组件" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
      }
    >
      <FlashNotices flash={flash} />
      {problem && <Notice text={formatErr(problem)} />}
      {data && !data.supported && <Notice tone="warn" text={data.unsupported || "当前主机不受支持"} />}
      {warnings.length > 0 && <Notice tone="warn" text={warnings.join("。")} />}
      <div ref={gridRef} className="grid grid-cols-[repeat(auto-fill,minmax(min(360px,100%),1fr))] items-start gap-card">
        {visible.map((item) => (
          <motion.div
            key={item.id}
            layout={isReducedMotion ? false : "position"}
            layoutDependency={category}
            initial={isReducedMotion || kw ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={isReducedMotion ? { duration: 0 } : {
              layout: cardSpring,
              y: cardSpring,
              opacity: { duration: MOTION_MS.base / 1000, ease: [0, 0, 0.15, 1] },
            }}
            className="aspect-[3/1] min-h-[124px] w-full min-w-0"
          >
            <button type="button"
              className="flex h-full w-full items-center gap-4 overflow-hidden bg-raised p-4 text-left transition-colors hover:bg-item-hover aria-pressed:bg-accent-soft"
              aria-pressed={isOpen && selected === item.id}
              onClick={() => { setSelected(item.id); setOpen(true); }}>
              <AppStoreIcon id={item.id} size={64} />
              <div className="flex h-full min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-base font-semibold text-ink">{item.name}</span>
                  <Status text={item.status} />
                </div>
                <div className="line-clamp-2 min-h-0 flex-1 text-sm leading-[1.35] text-muted">
                  {item.count || item.summary}
                </div>
                <div className="flex gap-1.5 overflow-hidden">
                  {item.version && <Tag title={item.version} className="bg-surface">{shortVersion(item.version)}</Tag>}
                  {item.methods.map((label) => <Tag key={label} tone="info">{label}</Tag>)}
                  {!item.methods.length && <Tag className="bg-surface">{item.isInstalled ? "已安装" : item.hasActivity ? "未检测到本机安装" : categoryLabel(categories, item.category)}</Tag>}
                </div>
              </div>
            </button>
          </motion.div>
        ))}
        {query.isLoading && <p className="text-sm text-muted">正在检测组件…</p>}
        {data?.supported && !visible.length && <p className="text-sm text-muted">暂无匹配组件</p>}
      </div>
      {presence.mounted && current && data && createPortal(
        <div className="react-popup fixed inset-0 z-40 flex justify-end">
          <button type="button" className="motion-overlay absolute inset-0 bg-scrim"
            data-open={presence.visible} aria-label="关闭详情" onClick={() => setOpen(false)} />
          <aside className="motion-drawer-panel relative z-10 flex h-full w-1/2 min-w-[360px] max-w-[560px] flex-col border-l border-line bg-surface"
            data-open={presence.visible} aria-label={current.name + " 组件详情"}>
            <div className="flex shrink-0 items-center gap-3 px-6 py-4">
              <AppStoreIcon id={current.id} size={48} />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold text-ink">{current.name}</h2>
                  <Status text={current.status} />
                </div>
                <p className="break-all text-xs text-muted">{[current.version, ...current.methods].filter(Boolean).join("　")}</p>
              </div>
              <Button size="sm" variant="ghost" aria-label="关闭" onClick={() => setOpen(false)}><X size={16} /></Button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-section overflow-auto px-6 pb-5">
              {problem && <Notice text={formatErr(problem)} />}
              {warnings.length > 0 && <Notice tone="warn" text={warnings.join("。")} />}
              {!current.isTool && (current.isInstalled || (current.id === "java" && javaRules.length > 0) || current.groups.size > 0 || current.status === "检测失败") && (
                <div className="flex flex-wrap items-center gap-2 border-b border-line pb-4">
                  <span className="text-sm font-semibold">{current.isRuntime ? current.name + " 进程" : componentListTitle(current)}</span>
                  <span className="text-xs text-muted">{current.count || current.status}</span>
                  <Button className="ml-auto" variant="primary" onClick={() => {
                    scrollTop.current = gridRef.current?.parentElement?.scrollTop ?? 0;
                    setOpen(false);
                    setDetail(true);
                  }}>
                    查看{componentListTitle(current)} <ChevronRight size={14} />
                  </Button>
                </div>
              )}
              <DetailSection title="组件介绍">
                <p className="text-sm leading-6 text-muted">{current.description || current.summary}</p>
                <DetailKV rows={[
                  { label: "分类", value: categoryLabel(categories, current.category) },
                  { label: "主机环境", value: data.os + " / " + data.arch },
                  { label: "许可证", value: current.license },
                ]} />
              </DetailSection>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line px-6 py-3">
              {current.website && <Button disabled={!!action} onClick={() => void runAction("website")}>
                打开官网 <ExternalLink size={14} />
              </Button>}
              {current.isInstalled && <Button disabled={!!action} onClick={() => void runAction("copy")}>
                复制 AI 卸载提示词
              </Button>}
            </div>
          </aside>
        </div>, document.body)}
    </Page>
  );
}
