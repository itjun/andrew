import { rowMenu, type MenuPosition } from "@/react/components/ui/action-menu";
import { Sheet, SheetPanel } from "@/react/components/ui/sheet";
import { Input } from "@/react/components/ui/input";
import { Table, TableHeader, TableRow, TableHead, VirtualTableBody, TableCell } from "@/react/components/ui/table";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronLeft, ChevronRight, ExternalLink, RefreshCw, X } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "@/api";
import { JavaList } from "./java-list";
import { useSettings } from "@/react/state/settings";
import { AppLogDialog } from "@/react/components/app-log-dialog";
import { TextCopy } from "@/react/components/text-reader";
import { AppStoreIcon } from "@/react/components/appstore-icon";
import { RadioGroup } from "@/react/components/ui/radio-group";
import { Button, buttonVariants } from "@/react/components/ui/button";
import { Badge } from "@/react/components/ui/badge";
import { Notice, Page } from "@/react/components/page";
import { Dialog, DialogContent, DialogTitle } from "@/react/components/ui/dialog";
import { AppChartsDialog, AppMenu, serviceNameColors } from "@/react/pages/host-apps";
import { MOTION_MS } from "@/react/lib/motion";
import { cardSpring, useReducedMotionPreference } from "@/react/lib/card-motion";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { watchInstancesQuery } from "@/react/lib/host-queries";
import { submitOnce, useIsSubmitting } from "@/react/lib/submit-once";
import { isTimeout } from "@/react/lib/host-connection-error";
import { useHostTarget, useSession } from "@/react/state/session";
import { copyWithFeedback } from "@/react/lib/use-copy-feedback";
import { componentView, filterInstances, instanceKey, instancePath, javaSamples, listenPorts, type ProcessSample, uninstallPrompt, type ComponentView, type Instance } from "@/utils/componentMonitor";
import { formatBytes, formatDurationLong, formatErr } from "@/utils/format";
import { rememberRemoteDirectory } from "@/utils/sftpLocationState";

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
  return <Badge variant={tone} className="shrink-0">{text}</Badge>;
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
    queryKey: ["component-detail", host, session.hostsByName.get(host)?.connectionId, row.pid, row.start],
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
    rememberRemoteDirectory(session.hostsByName.get(host)?.connectionId, directory);
    session.setTool("files");
  }
  return (
    <section className="space-y-2 border-b border-line py-3 last:border-0">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 break-all text-sm font-semibold text-ink">{row.name}</span>
        {row.pid > 0 && <span className="text-xs tabular-nums text-muted">PID {row.pid}</span>}
        <Status text={state} />
      </div>
      {row.pid > 0 && !isInspectable && <Notice tone="warning" text="未能确认进程的启动时间，请刷新后再试。" />}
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

function Applications({
  host,
  connectionId,
  isHostCurrent,
  item,
  history,
  isUnknown,
  action,
  onRunAction,
  onBack,
  onRefresh,
  isRefreshing,
  children,
}: {
  host: string;
  connectionId: string;
  isHostCurrent: () => boolean;
  item: ComponentView;
  history: Map<string, ProcessSample[]>;
  isUnknown: boolean;
  action: string;
  onRunAction: (kind: "website" | "copy") => void;
  onBack: () => void;
  onRefresh: () => Promise<boolean>;
  isRefreshing: boolean;
  children: ReactNode;
}) {
  const flash = useFlashMessage();
  const dockerLock = useRef(false);
  const dockerLocks = [JSON.stringify(["docker-action", host, connectionId])];
  const isDockerBusy = useIsSubmitting(dockerLocks);
  const [filter, setFilter] = useState("");
  const [menu, setMenu] = useState<(MenuPosition & { key: string }) | null>(null);
  const trigger = useRef<HTMLTableRowElement | null>(null);
  const [dialog, setDialog] = useState<{ kind: "process" | "logs" | "charts"; row: Instance } | null>(null);
  const rows = useMemo(() => [...item.groups.values()].flat(), [item.groups]);
  const colors = useMemo(() => serviceNameColors(rows.map((row) => ({ service: row.name }))), [rows]);
  const filtered = useMemo(() => filterInstances(rows, filter), [rows, filter]);
  const target = menu && filtered.find((row) => instanceKey(row) === menu.key);
  const isDocker = item.id === "docker";
  const label = isDocker ? "容器名称" : item.isRuntime ? "应用名称" : "实例名称";
  const metaSummary = [item.version ? shortVersion(item.version) : "", ...item.methods].filter(Boolean).join(" · ");

  const runDockerAction = (containerId: string, dockerAction: "start" | "stop" | "restart") => submitOnce(dockerLock, async () => {
    if (!containerId || !connectionId || !isHostCurrent() || isDockerBusy) return;
    flash.clear();
    try {
      await api.dockerAction(host, dockerAction, containerId, connectionId);
      if (!isHostCurrent()) return;
      flash.showToast(dockerAction === "start" ? "容器已启动" : dockerAction === "stop" ? "容器已停止" : "容器已重启");
    } catch (error) {
      if (!isHostCurrent()) return;
      const message = formatErr(error);
      flash.showError(message);
      if (!isTimeout(message)) return;
    }
    await onRefresh();
  }, dockerLocks);

  function restoreRow(event: Event) {
    const row = trigger.current;
    trigger.current = null;
    if (!row?.isConnected || document.activeElement !== document.body) return;
    event.preventDefault();
    row.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (menu && !target) setMenu(null);
  }, [menu, target]);

  return (
    <Page onRefresh={onRefresh} refreshing={isRefreshing}
      toolbar={
        <>
          <Button variant="ghost" className="gap-1 px-1 text-info" onClick={onBack}>
            <ChevronLeft size={16} />组件
          </Button>
          <div className="flex min-w-0 flex-wrap items-center gap-2 border-l border-line pl-3">
            <AppStoreIcon id={item.id} size={28} />
            <h1 className="shrink-0 text-[18px] leading-[1.4] font-semibold">{item.name}</h1>
            <Status text={item.status} />
            {(metaSummary || item.count) && (
              <span className="text-xs text-muted" title={item.version || undefined}>
                {[item.count, metaSummary].filter(Boolean).join(" · ")}
              </span>
            )}
          </div>
          <div className="ml-auto flex min-w-0 flex-[1_1_280px] flex-wrap items-center justify-end gap-2">
            <Input type="search" aria-label="搜索进程" className="h-8 w-56 min-w-0 rounded-control px-3 text-sm"
              placeholder={isDocker ? "搜索容器名、镜像或端口" : "搜索进程名、PID 或端口"} value={filter} onChange={(e) => setFilter(e.target.value)} />
            {item.website && (
              <Button size="sm" disabled={!!action} onClick={() => onRunAction("website")}>
                官网 <ExternalLink size={12} />
              </Button>
            )}
            {item.isInstalled && (
              <Button size="sm" disabled={!!action} onClick={() => onRunAction("copy")}>
                卸载提示词
              </Button>
            )}
            <Button disabled={isRefreshing} onClick={() => void onRefresh()}>
              <RefreshCw size={14} />{isRefreshing ? "刷新中…" : "刷新"}
            </Button>
          </div>
        </>
      }>
      {children}
      {item.id === "java" ? (
        <JavaList host={host} rows={rows} filter={filter} history={history} isUnknown={isUnknown}
          onMenuTrigger={row => { trigger.current = row; }} onCloseAutoFocus={restoreRow}
          onInspect={(row) => setDialog({ kind: "process", row })} onLogs={(row) => setDialog({ kind: "logs", row })} />
      ) : <>
      <div data-table-viewport="" className="min-h-0 overflow-auto">
        <Table className={isDocker ? "min-w-[1080px] table-fixed tabular-nums" : "min-w-[980px] table-fixed tabular-nums"}>
          <colgroup>
            <col className="w-10" /><col className="w-[22%]" /><col className="w-20" /><col className="w-24" />
            <col className="w-20" /><col className="w-28" /><col className="w-44" /><col /><col className="w-24" />
            {isDocker ? <col className="w-36" /> : null}
          </colgroup>
          <TableHeader className="sticky top-0 z-[1] bg-surface text-xs text-muted">
            <TableRow className="h-table-head border-b border-line">
              {["序", label, "PID", "端口", "CPU", "内存", "启动时间", isDocker ? "镜像" : "路径", "状态", ...(isDocker ? ["操作"] : [])].map((name, i) => (
                <TableHead key={name} className={`px-3 font-semibold ${i >= 2 && i <= 5 || (isDocker && i === 9) ? "text-right" : ""}`}>{name}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <VirtualTableBody rows={filtered} colSpan={isDocker ? 10 : 9} focusableRows="all">
            {(row, i, measure) => {
              const key = instanceKey(row);
              const path = instancePath(row);
              const isRunning = row.status === "running";
              return (
                <TableRow {...measure} key={key} aria-expanded={menu?.key === key}
                  className="h-table-row border-b border-line hover:bg-item-hover aria-expanded:bg-item-selected aria-expanded:hover:bg-item-selected focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                  {...rowMenu((position, element) => {
                    trigger.current = element;
                    setMenu({ key, ...position });
                  }, "context")}>
                  <TableCell className="px-3 text-xs text-muted">{i + 1}</TableCell>
                  <TableCell className="px-3">
                    <div className="flex items-center gap-1.5">
                      <span className="size-2 shrink-0 rounded-full" style={{ background: colors.get(row.name) }} aria-hidden />
                      <span className="truncate font-semibold" data-tip-overflow data-tip={row.name}>{row.name}</span>
                    </div>
                  </TableCell>
                  <TableCell className="px-3 text-right">{row.pid || "—"}</TableCell>
                  <TableCell className="truncate px-3 text-right" data-tip={row.ports?.join(", ")}>{listenPorts(row) || "—"}</TableCell>
                  <TableCell className="px-3 text-right">{row.start ? row.cpu.toFixed(1) + "%" : "—"}</TableCell>
                  <TableCell className="px-3 text-right">{row.start ? formatBytes(row.rss) : "—"}</TableCell>
                  <TableCell className="truncate px-3" data-tip={row.startedAt ? formatDurationLong(row.elapsed) : undefined}>
                    {row.startedAt ? new Date(row.startedAt * 1000).toLocaleString("sv-SE", { hour12: false }) : "—"}
                  </TableCell>
                  <TableCell className="truncate px-3" data-tip-overflow data-tip={path}>{path || "—"}</TableCell>
                  <TableCell className="px-3"><Status text={instanceStatus(row)} /></TableCell>
                  {isDocker ? (
                    <TableCell className="px-3 text-right" onClick={(e) => e.stopPropagation()}>
                      {row.containerId ? (
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {isRunning ? (
                            <>
                              <Button size="sm" disabled={isDockerBusy} onClick={() => void runDockerAction(row.containerId, "restart")}>重启</Button>
                              <Button size="sm" variant="danger" disabled={isDockerBusy} onClick={() => void runDockerAction(row.containerId, "stop")}>停止</Button>
                            </>
                          ) : (
                            <Button size="sm" variant="primary" disabled={isDockerBusy} onClick={() => void runDockerAction(row.containerId, "start")}>启动</Button>
                          )}
                        </div>
                      ) : "—"}
                    </TableCell>
                  ) : null}
                </TableRow>
              );
            }}
          </VirtualTableBody>
        </Table>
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
          <DialogContent onCloseAutoFocus={restoreRow} aria-describedby={undefined} className="w-[min(640px,calc(100vw-32px))]">
            <div className="flex items-center justify-between">
              <DialogTitle>进程信息</DialogTitle>
              <Button variant="ghost" size="sm" aria-label="关闭" onClick={() => setDialog(null)}><X size={16} /></Button>
            </div>
            <InstanceRow host={host} row={dialog.row} onLog={(row) => setDialog({ kind: "logs", row })} />
          </DialogContent>
        </Dialog>
      )}
      {dialog?.kind === "logs" && <AppLogDialog host={host} row={dialog.row} onCloseAutoFocus={restoreRow} onClose={() => setDialog(null)} />}
      {dialog?.kind === "charts" && dialog.row.component !== "java" && dialog.row.watchService && (
        <AppChartsDialog host={host} selectedService={dialog.row.watchService} onCloseAutoFocus={restoreRow}
          isBun={dialog.row.component === "bun" || dialog.row.component === "node"} onClose={() => setDialog(null)} />
      )}
    </Page>
  );
}

export function AppStorePage({ host }: { host: string }) {
  return <HostComponents key={host} host={host} />;
}

function HostComponents({ host }: { host: string }) {
  const flash = useFlashMessage();
  const { connectionId, isCurrent: isHostCurrent } = useHostTarget(host);
  const javaRules = useSettings(state => state.javaSubscriptions.filter(rule => rule.host === host));
  const [category, setCategory] = useState("all");
  const isReducedMotion = useReducedMotionPreference();
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState("");
  const [isOpen, setOpen] = useState(false);
  const [isDetail, setDetail] = useState(false);
  const [showUninstalled, setShowUninstalled] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const scrollTop = useRef(0);
  useLayoutEffect(() => {
    const content = gridRef.current?.parentElement;
    if (!isDetail && content) content.scrollTop = scrollTop.current;
  }, [isDetail]);
  const query = useQuery({
    queryKey: ["appstore", host, connectionId],
    queryFn: () => api.listAppStoreItems(host),
    refetchInterval: 60000,
    retry: false,
  });
  const data = query.data;
  const snapshot = useQuery({
    queryKey: ["component-snapshot", host, connectionId],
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
    ...watchInstancesQuery(host, connectionId),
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
  const isPresentComponent = (item: ComponentView) =>
    item.isInstalled || item.hasActivity || item.groups.size > 0
    || (item.id === "java" && javaRules.length > 0) || item.status === "检测失败";
  const canOpenDetail = (item: ComponentView) => !item.isTool && isPresentComponent(item);
  const activeItems = visible.filter(isPresentComponent);
  const uninstalledItems = visible.filter((item) => !isPresentComponent(item));
  const current = items.find((item) => item.id === selected);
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
        await copyWithFeedback(uninstallPrompt(current, data.os, data.arch), flash, "已复制卸载提示词，可粘贴给 AI", formatErr);
      }
    } catch (error) {
      flash.showError(formatErr(error));
    } finally {
      actionRef.current = false;
      setAction("");
    }
  }

  function handleCardClick(item: ComponentView) {
    setSelected(item.id);
    if (canOpenDetail(item)) {
      scrollTop.current = gridRef.current?.parentElement?.scrollTop ?? 0;
      setOpen(false);
      setDetail(true);
      return;
    }
    setOpen(true);
  }

  const problem = query.error || snapshot.error;
  const warnings = [...(snapshot.data?.warnings ?? [])];
  if ((!isDetail || selected === "go") && snapshot.data?.goError) warnings.push(snapshot.data.goError);
  if (isBunVisible && bunWatch.isError) warnings.push("无法读取 Bun 监视配置，仅显示实际进程");
  if (isDetail && current) {
    return (
      <Applications host={host} connectionId={connectionId} isHostCurrent={isHostCurrent} item={current} history={history}
        isUnknown={!snapshot.data || snapshot.isError || !!snapshot.data.javaError}
        action={action} onRunAction={(kind) => void runAction(kind)}
        onBack={() => setDetail(false)}
        onRefresh={refreshList} isRefreshing={isRefreshing}>
        {problem && <Notice text={formatErr(problem)} />}
        {warnings.length > 0 && <Notice tone="warning" text={warnings.join("。")} />}
      </Applications>
    );
  }
  const renderCard = (item: ComponentView, dimmed = false) => (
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
      className={dimmed ? "min-h-[104px] w-full min-w-0 opacity-75" : "aspect-[3/1] min-h-[124px] w-full min-w-0"}
    >
      <Button variant="row"
        className="h-full gap-4 overflow-hidden bg-raised p-4 transition-colors hover:bg-item-hover aria-pressed:bg-accent-soft"
        aria-pressed={isOpen && selected === item.id}
        onClick={() => handleCardClick(item)}>
        <AppStoreIcon id={item.id} size={dimmed ? 48 : 64} />
        <div className="flex h-full min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-base font-semibold text-ink">{item.name}</span>
            <Status text={item.status} />
          </div>
          <div className="line-clamp-2 min-h-0 flex-1 text-sm leading-[1.35] text-muted">
            {item.count || item.summary}
          </div>
          <div className="flex items-center gap-1.5 overflow-hidden">
            {item.version && <Badge title={item.version} className="bg-surface">{shortVersion(item.version)}</Badge>}
            {item.methods.map((label) => <Badge key={label} variant="info">{label}</Badge>)}
            {!item.methods.length && <Badge className="bg-surface">{item.isInstalled ? "已安装" : item.hasActivity ? "未检测到本机安装" : categoryLabel(categories, item.category)}</Badge>}
            {canOpenDetail(item) ? <ChevronRight size={14} className="ml-auto shrink-0 text-muted" aria-hidden /> : null}
          </div>
        </div>
      </Button>
    </motion.div>
  );
  const isUninstalledExpanded = showUninstalled || !!kw;
  return (
    <Page
      title="组件"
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
          <RadioGroup variant="plain" aria-label="组件分类" value={category} onChange={setCategory}
            className="flex flex-wrap items-center gap-1" itemClassName={buttonVariants()}
            options={[{ value: "all", label: "全部" }, ...categories.map(({ id, label }) => ({ value: id, label }))]} />
          <Input className="h-8 min-w-[160px] flex-1 rounded-control px-3 text-sm"
            placeholder="搜索组件" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
      }
    >
      {problem && <Notice text={formatErr(problem)} />}
      {data && !data.supported && <Notice tone="warning" text={data.unsupported || "当前主机不受支持"} />}
      {warnings.length > 0 && <Notice tone="warning" text={warnings.join("。")} />}
      <div ref={gridRef} className="flex flex-col gap-section">
        {query.isLoading ? (
          <p className="text-sm text-muted">正在检测组件…</p>
        ) : data?.supported && !visible.length ? (
          <p className="text-sm text-muted">暂无匹配组件</p>
        ) : (
          <>
            {activeItems.length > 0 ? (
              <section aria-label="已安装或运行中的组件" className="space-y-2">
                <div className="grid grid-cols-[repeat(auto-fill,minmax(min(360px,100%),1fr))] items-start gap-card">
                  {activeItems.map((item) => renderCard(item))}
                </div>
              </section>
            ) : data?.supported && !kw ? (
              <p className="text-sm text-muted">当前主机未检测到已安装或运行中的组件</p>
            ) : null}
            {uninstalledItems.length > 0 ? (
              <section aria-label="未安装组件" className="space-y-3 bg-raised p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                    <span>未安装组件（{uninstalledItems.length}）</span>
                    {!isUninstalledExpanded ? <span className="text-xs font-normal text-muted">默认收起，点击可查看介绍</span> : null}
                  </div>
                  {!kw ? (
                    <Button size="sm" className="bg-surface hover:bg-item-hover" onClick={() => setShowUninstalled((v) => !v)}>
                      {isUninstalledExpanded ? "收起" : "展开全部"}
                      <ChevronDown size={14} className={isUninstalledExpanded ? "rotate-180 transition-transform" : "transition-transform"} />
                    </Button>
                  ) : null}
                </div>
                {isUninstalledExpanded ? (
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] items-start gap-card">
                    {uninstalledItems.map((item) => renderCard(item, true))}
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {uninstalledItems.map((item) => (
                      <Button key={item.id} size="sm" variant="plain"
                        className="h-7 gap-1.5 rounded-control bg-surface px-2.5 text-xs text-muted hover:bg-item-hover hover:text-ink"
                        onClick={() => handleCardClick(item)}>
                        <AppStoreIcon id={item.id} size={16} />
                        <span>{item.name}</span>
                      </Button>
                    ))}
                  </div>
                )}
              </section>
            ) : null}
          </>
        )}
      </div>
      {current && data && (
        <Sheet open={isOpen} onClose={() => setOpen(false)} label={current.name + " 组件详情"} closeLabel="关闭详情">
          <SheetPanel className="h-full w-1/2 min-w-[360px] max-w-[560px] border-l border-line bg-surface"
            aria-label={current.name + " 组件详情"}>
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
              {warnings.length > 0 && <Notice tone="warning" text={warnings.join("。")} />}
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
          </SheetPanel>
        </Sheet>)}
    </Page>
  );
}
