import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Events } from "@wailsio/runtime";
import { ExternalLink, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api } from "@/api";
import type { main } from "@/api";
import { AppStoreIcon } from "@/react/components/appstore-icon";
import { Button } from "@/react/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/react/components/ui/dialog";
import { Tag } from "@/react/components/ui/tag";
import { FlashNotices, Notice, Page } from "@/react/components/page";
import { MOTION_MS, usePresence } from "@/react/lib/motion";
import { cn } from "@/react/lib/utils";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { copyText } from "@/utils/clipboard";
import { formatErr } from "@/utils/format";

type Item = main.AppStoreItemView;
type Method = main.AppStoreMethodView;
type VersionOpt = NonNullable<Method["versions"]>[number];
type Preview = main.AppStorePreview;
type ProgressEvent = {
  host: string;
  itemId?: string;
  method?: string;
  action?: string;
  step: string;
  text?: string;
};

type JobAction = "install" | "uninstall";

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

function installedMethods(item: Item): Method[] {
  return (item.methods ?? []).filter((m) => m.installed === "installed");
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
    <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-2 bg-raised p-3 text-xs">
      {rows.map((row) => (
        <div key={row.label} className="contents">
          <div className="text-muted">{row.label}</div>
          <div className="min-w-0 break-all text-ink">{row.value || "—"}</div>
        </div>
      ))}
    </div>
  );
}

export function AppStorePage({ host }: { host: string }) {
  const queryClient = useQueryClient();
  const flash = useFlashMessage();
  const [category, setCategory] = useState("all");
  const [filter, setFilter] = useState("");
  const [detail, setDetail] = useState<Item | null>(null);
  const [methodID, setMethodID] = useState("");
  const [versionID, setVersionID] = useState("");
  const [jobAction, setJobAction] = useState<JobAction>("install");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [running, setRunning] = useState(false);
  /** 本轮任务是否已结束；结束后不再显示「确认安装/卸载」，避免重复提交 */
  const [jobFinished, setJobFinished] = useState(false);
  const [logLines, setLogLines] = useState<string[]>([]);
  const logRef = useRef<HTMLPreElement>(null);

  const query = useQuery({
    queryKey: ["appstore", host],
    queryFn: () => api.listAppStoreItems(host),
  });

  const data = query.data;
  const items = data?.items ?? [];
  const categories = data?.categories ?? [];

  const visible = useMemo(() => {
    const kw = filter.trim().toLowerCase();
    return items.filter((item) => {
      if (category !== "all" && item.category !== category) return false;
      if (!kw) return true;
      return (
        item.name.toLowerCase().includes(kw) ||
        item.summary.toLowerCase().includes(kw) ||
        item.id.toLowerCase().includes(kw)
      );
    });
  }, [items, category, filter]);

  // 列表刷新后同步右侧详情里的安装态
  useEffect(() => {
    if (!detail) return;
    const fresh = items.find((it) => it.id === detail.id);
    if (fresh) setDetail(fresh);
  }, [items, detail?.id]);

  useEffect(() => {
    const off = Events.On("appstore-install-progress", (event: { data?: ProgressEvent }) => {
      const ev = event.data;
      if (!ev || ev.host !== host) return;
      if (ev.step === "line" || ev.text) {
        setLogLines((prev) => [...prev, ev.text || `[${ev.step}]`]);
      }
      if (ev.step === "done") {
        setRunning(false);
        setJobFinished(true);
        flash.showToast(ev.action === "uninstall" ? "卸载完成" : "安装完成");
        void queryClient.refetchQueries({ queryKey: ["appstore", host] });
      }
      if (ev.step === "error") {
        setRunning(false);
        setJobFinished(false);
        flash.showError(ev.text || "操作失败");
      }
      if (ev.step === "cancel") {
        setRunning(false);
        setJobFinished(false);
        flash.showToast("已取消");
      }
    });
    return () => {
      if (typeof off === "function") off();
    };
  }, [host, flash, queryClient]);

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [logLines]);

  /** 仅卸载时预选已装版本；安装必须用户显式点选，禁止静默落到 default。 */
  function pickInitialVersion(method: Method | null | undefined, forUninstall: boolean): string {
    const versions = method?.versions ?? [];
    if (versions.length === 0) return "";
    if (!forUninstall) return "";
    const installed = versions.find((v) => v.installed === "installed");
    return installed?.id || "";
  }

  function openDetail(item: Item) {
    setDetail(item);
    const installed = installedMethods(item);
    const forUninstall = item.installed === "installed" && installed.length > 0;
    const nextMethod = forUninstall ? installed[0] : item.methods?.[0] || null;
    setMethodID(nextMethod?.id || "");
    setVersionID(pickInitialVersion(nextMethod, forUninstall));
  }

  function closeDetail() {
    if (running) return;
    setDetail(null);
  }

  async function openPreview(action: JobAction, method: Method, selectedVersionID: string) {
    if (!detail) return;
    const versions = method.versions ?? [];
    if (versions.length > 0 && !selectedVersionID) {
      flash.showError(action === "uninstall" ? "请先选择要卸载的版本" : "请先选择要安装的版本");
      return;
    }
    setJobAction(action);
    setMethodID(method.id);
    setVersionID(selectedVersionID);
    setPreview(null);
    setLogLines([]);
    setJobFinished(false);
    setRunning(false);
    setPreviewOpen(true);
    setPreviewLoading(true);
    try {
      const p =
        action === "uninstall"
          ? await api.previewAppStoreUninstall(host, detail.id, method.id, selectedVersionID)
          : await api.previewAppStoreInstall(host, detail.id, method.id, selectedVersionID);
      setPreview(p);
    } catch (err) {
      flash.showError(formatErr(err));
      setPreviewOpen(false);
    } finally {
      setPreviewLoading(false);
    }
  }

  async function confirmJob() {
    if (!detail || !methodID || running || jobFinished) return;
    setRunning(true);
    setJobFinished(false);
    setLogLines((prev) => [...prev, jobAction === "uninstall" ? "开始卸载…" : "开始安装…"]);
    try {
      if (jobAction === "uninstall") {
        await api.startAppStoreUninstall(host, detail.id, methodID, versionID);
      } else {
        await api.startAppStoreInstall(host, detail.id, methodID, versionID);
      }
    } catch (err) {
      setRunning(false);
      flash.showError(formatErr(err));
    }
  }

  async function cancelJob() {
    try {
      await api.cancelAppStoreInstall(host);
    } catch (err) {
      flash.showError(formatErr(err));
    }
  }

  async function copyCommand() {
    if (!preview?.command) return;
    try {
      await copyText(preview.command);
      flash.showToast("已复制命令");
    } catch (err) {
      flash.showError(formatErr(err));
    }
  }

  function closePreviewDialog() {
    if (running) return;
    setPreviewOpen(false);
    setPreview(null);
    setJobFinished(false);
    setLogLines([]);
  }

  async function refreshList() {
    await query.refetch({ throwOnError: true });
  }

  const detailPresence = usePresence(!!detail, MOTION_MS.slow);
  const detailItem = detail
    ? items.find((it) => it.id === detail.id) || detail
    : null;
  const detailMethods = detailItem?.methods ?? [];
  const detailInstalled = detailItem ? installedMethods(detailItem) : [];
  const isInstalled = detailItem?.installed === "installed";
  const methodChoices = isInstalled ? detailInstalled : detailMethods;
  const selectedMethod =
    methodChoices.find((m) => m.id === methodID) || methodChoices[0] || null;
  const versionChoices: VersionOpt[] = selectedMethod?.versions ?? [];
  const selectedVersion = versionChoices.find((v) => v.id === versionID) || null;
  const needsVersion = versionChoices.length > 0;

  return (
    <Page
      title="应用商店"
      toolsDivider={false}
      onRefresh={refreshList}
      refreshing={query.isFetching}
      actions={
        <Button variant="secondary" disabled={query.isFetching} onClick={() => void refreshList()}>
          {query.isFetching ? "刷新中…" : "刷新"}
        </Button>
      }
      toolbar={
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1">
            <Button
              variant="secondary"
              aria-pressed={category === "all"}
              onClick={() => setCategory("all")}
            >
              全部
            </Button>
            {categories.map((c) => (
              <Button
                key={c.id}
                variant="secondary"
                aria-pressed={category === c.id}
                onClick={() => setCategory(c.id)}
              >
                {c.label}
              </Button>
            ))}
          </div>
          <input
            className="motion-field h-8 min-w-[160px] flex-1 rounded-control px-3 text-sm"
            placeholder="搜索组件"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
      }
    >
      <FlashNotices flash={flash} />
      {query.isError ? <Notice tone="error" text={formatErr(query.error)} /> : null}
      {data && !data.supported ? (
        <Notice tone="warn" text={data.unsupported || "当前主机不受支持"} />
      ) : null}

      <div className="grid grid-cols-[repeat(auto-fill,minmax(360px,1fr))] items-start gap-card">
        {visible.map((item) => {
          const currentLabels = (item.installedMethods ?? []).filter(Boolean);
          const selected = detail?.id === item.id;
          const isInstalled = item.installed === "installed";
          return (
            // 比例在外层：避免 button 内容 min-height 撑破 aspect-ratio（对齐 1Panel ≈3:1 横卡）
            <div key={item.id} className="aspect-[3/1] w-full min-w-0">
              <button
                type="button"
                className={cn(
                  "bg-raised flex h-full w-full min-h-0 overflow-hidden p-4 text-left transition-colors",
                  selected ? "bg-accent-soft" : "hover:bg-item-hover",
                )}
                onClick={() => openDetail(item)}
              >
                <div className="flex min-h-0 w-full min-w-0 gap-4">
                  <AppStoreIcon id={item.id} size={64} className="shrink-0 self-center" />
                  <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1 truncate text-base font-semibold text-ink">
                        {item.name}
                      </div>
                      {isInstalled ? (
                        <Tag tone="ok" className="shrink-0">
                          已安装
                        </Tag>
                      ) : (
                        <Tag
                          tone={item.installed === "missing" ? "neutral" : "warn"}
                          className="shrink-0"
                        >
                          {item.installed === "missing" ? "未安装" : "未知"}
                        </Tag>
                      )}
                    </div>
                    <div className="line-clamp-2 min-h-0 flex-1 text-sm leading-[1.35] text-muted">
                      {item.summary}
                    </div>
                    <div className="mt-auto flex flex-wrap gap-1.5">
                      {isInstalled ? (
                        <>
                          {item.installedVersion ? (
                            <Tag
                              tone="neutral"
                              className="max-w-full bg-surface"
                              title={item.installedVersion}
                            >
                              {shortVersion(item.installedVersion)}
                            </Tag>
                          ) : null}
                          {currentLabels.map((label) => (
                            <Tag key={label} tone="info">
                              {label}
                            </Tag>
                          ))}
                        </>
                      ) : (
                        <Tag tone="neutral" className="bg-surface">
                          {categoryLabel(categories, item.category)}
                        </Tag>
                      )}
                    </div>
                  </div>
                </div>
              </button>
            </div>
          );
        })}
        {!query.isLoading && visible.length === 0 ? (
          <div className="col-span-full py-10 text-center text-sm text-muted">暂无匹配组件</div>
        ) : null}
      </div>

      {detailPresence.mounted && detailItem
        ? createPortal(
            <div className="react-popup fixed inset-0 z-40 flex justify-end">
              <button
                type="button"
                className="motion-overlay absolute inset-0 bg-scrim"
                data-open={detailPresence.visible ? "true" : "false"}
                aria-label="关闭详情"
                onClick={closeDetail}
              />
              <aside
                className="motion-drawer-panel relative z-10 flex h-full w-1/2 min-w-[360px] max-w-[560px] flex-col border-l border-line bg-surface"
                data-open={detailPresence.visible ? "true" : "false"}
              >
                <div className="flex h-10 shrink-0 items-center gap-2 px-4">
                  <AppStoreIcon id={detailItem.id} size={20} />
                  <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">
                    {detailItem.name}
                  </h2>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 w-8 px-0"
                    aria-label="关闭"
                    disabled={running}
                    onClick={closeDetail}
                  >
                    <X className="h-4 w-4" strokeWidth={1.5} />
                  </Button>
                </div>

                <div className="flex min-h-0 flex-1 flex-col gap-section overflow-auto px-6 pb-6 pt-2">
                  <div className="flex items-start gap-3">
                    <AppStoreIcon id={detailItem.id} size={48} />
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="text-base font-semibold text-ink">{detailItem.name}</div>
                      <p className="text-xs leading-5 text-muted">{detailItem.summary}</p>
                      <div className="flex flex-wrap items-center gap-2">
                        {isInstalled ? (
                          <>
                            <Tag tone="ok">已安装</Tag>
                            {detailInstalled.map((m) => (
                              <Tag key={m.id} tone="info">
                                {m.label}
                              </Tag>
                            ))}
                          </>
                        ) : (
                          <Tag tone={detailItem.installed === "missing" ? "neutral" : "warn"}>
                            {detailItem.installed === "missing" ? "未安装" : "状态未知"}
                          </Tag>
                        )}
                      </div>
                    </div>
                  </div>

                  <DetailSection title="版本信息">
                    {needsVersion ? (
                      <div className="mb-2 flex flex-wrap gap-2">
                        {versionChoices.map((v) => (
                          <Button
                            key={v.id}
                            size="sm"
                            variant="secondary"
                            className="bg-raised"
                            aria-pressed={selectedVersion?.id === v.id}
                            disabled={!data?.supported || running}
                            onClick={() => setVersionID(v.id)}
                          >
                            {v.label}
                            {v.installed === "installed" ? " · 已装" : v.default ? " · 常用" : ""}
                          </Button>
                        ))}
                      </div>
                    ) : null}
                    <DetailKV
                      rows={[
                        {
                          label: "当前版本",
                          value: isInstalled
                            ? selectedVersion?.version ||
                              selectedMethod?.version ||
                              detailItem.installedVersion ||
                              "已安装（未读到版本号）"
                            : "未安装",
                        },
                        {
                          label: "选择版本",
                          value: needsVersion
                            ? selectedVersion?.label || "请选择版本"
                            : selectedMethod?.targetVersion || "—",
                        },
                        {
                          label: "许可协议",
                          value: detailItem.license || "—",
                        },
                      ]}
                    />
                    {needsVersion && !isInstalled ? (
                      <p className="text-xs text-muted">安装前必须选择大版本，不会默认静默安装某一版。</p>
                    ) : null}
                  </DetailSection>

                  <DetailSection title="安装信息">
                    <DetailKV
                      rows={[
                        {
                          label: "安装方式",
                          value: selectedMethod?.label || "—",
                        },
                        {
                          label: "软件通道",
                          value: selectedMethod?.channel || "—",
                        },
                        {
                          label: "软件包",
                          value: needsVersion
                            ? selectedVersion?.package || "选择版本后显示"
                            : selectedMethod?.packages || "—",
                        },
                        {
                          label: "安装位置",
                          value: needsVersion
                            ? selectedVersion
                              ? (selectedMethod?.installPath || "—").replaceAll(
                                  "{version}",
                                  selectedVersion.id,
                                )
                              : "选择版本后显示"
                            : selectedMethod?.installPath || "—",
                        },
                        {
                          label: "权限要求",
                          value: selectedMethod
                            ? selectedMethod.needsRoot
                              ? "需要 root / sudo"
                              : "当前用户即可"
                            : "—",
                        },
                        {
                          label: "前置依赖",
                          value:
                            selectedMethod?.requires && selectedMethod.requires.length > 0
                              ? selectedMethod.requires.join("、")
                              : "无",
                        },
                        {
                          label: "主机环境",
                          value: `${data?.os || "—"} / ${data?.arch || "—"}`,
                        },
                        {
                          label: "说明",
                          value: selectedMethod?.note || "—",
                        },
                      ]}
                    />
                  </DetailSection>

                  <DetailSection title={isInstalled ? "卸载方式" : "安装方式"}>
                    <div className="flex flex-wrap gap-2">
                      {methodChoices.map((m) => (
                        <Button
                          key={m.id}
                          size="sm"
                          variant="secondary"
                          className="bg-raised"
                          aria-pressed={selectedMethod?.id === m.id}
                          disabled={!data?.supported || running}
                          onClick={() => {
                            setMethodID(m.id);
                            setVersionID(pickInitialVersion(m, isInstalled));
                          }}
                        >
                          {m.label}
                        </Button>
                      ))}
                    </div>
                    {isInstalled && detailInstalled.length > 1 ? (
                      <p className="text-xs text-muted">
                        主机上探测到多种安装方式并存，请选择要卸载的那一种。
                      </p>
                    ) : null}
                  </DetailSection>

                  <DetailSection title="产品介绍">
                    <p className="text-sm leading-6 text-ink">
                      {detailItem.description || detailItem.summary}
                    </p>
                    {(detailItem.features ?? []).length > 0 ? (
                      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-6 text-ink">
                        {(detailItem.features ?? []).map((f) => (
                          <li key={f}>{f}</li>
                        ))}
                      </ul>
                    ) : null}
                    <DetailKV
                      rows={[
                        {
                          label: "分类",
                          value: categoryLabel(categories, detailItem.category),
                        },
                        {
                          label: "官网",
                          value: detailItem.website ? (
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 text-info"
                              onClick={() => {
                                void api.openExternalURL(detailItem.website || "").catch((err) => {
                                  flash.showError(formatErr(err));
                                });
                              }}
                            >
                              打开官网
                              <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                            </button>
                          ) : (
                            "—"
                          ),
                        },
                      ]}
                    />
                  </DetailSection>

                  <div className="mt-auto flex flex-wrap gap-2 pt-2">
                    {isInstalled ? (
                      <Button
                        variant="danger"
                        disabled={
                          !data?.supported ||
                          running ||
                          !selectedMethod ||
                          !selectedMethod.canUninstall ||
                          (needsVersion &&
                            (!selectedVersion || selectedVersion.installed !== "installed"))
                        }
                        title={
                          selectedMethod && !selectedMethod.canUninstall
                            ? "当前方式暂不支持卸载"
                            : needsVersion && !selectedVersion
                              ? "请先选择要卸载的版本"
                              : needsVersion && selectedVersion?.installed !== "installed"
                                ? "该版本未安装"
                                : undefined
                        }
                        onClick={() =>
                          selectedMethod &&
                          void openPreview("uninstall", selectedMethod, selectedVersion?.id || "")
                        }
                      >
                        卸载
                        {selectedMethod ? ` · ${selectedMethod.label}` : ""}
                        {selectedVersion ? ` · ${selectedVersion.label}` : ""}
                      </Button>
                    ) : (
                      <Button
                        variant="primary"
                        disabled={
                          !data?.supported ||
                          running ||
                          !selectedMethod ||
                          (needsVersion && !selectedVersion)
                        }
                        title={needsVersion && !selectedVersion ? "请先选择要安装的版本" : undefined}
                        onClick={() => {
                          if (!selectedMethod) return;
                          if (needsVersion && !selectedVersion) {
                            flash.showError("请先在上方选择要安装的版本");
                            return;
                          }
                          void openPreview("install", selectedMethod, selectedVersion?.id || "");
                        }}
                      >
                        安装
                        {selectedMethod ? ` · ${selectedMethod.label}` : ""}
                        {selectedVersion ? ` · ${selectedVersion.label}` : ""}
                      </Button>
                    )}
                  </div>
                  {needsVersion && !isInstalled && !selectedVersion ? (
                    <p className="text-xs text-danger">请先点选上方版本，再安装。</p>
                  ) : null}
                </div>
              </aside>
            </div>,
            document.body,
          )
        : null}

      <Dialog open={previewOpen} onOpenChange={(open) => !open && closePreviewDialog()}>
        <DialogContent className="flex w-[min(720px,calc(100vw-32px))] max-w-none flex-col">
          <DialogTitle>
            {jobAction === "uninstall" ? "卸载" : "安装"} {detailItem?.name}
            {preview ? ` · ${preview.methodLabel}` : ""}
          </DialogTitle>
          <DialogDescription>
            {previewLoading
              ? "正在生成命令…"
              : preview?.note ||
                (jobAction === "uninstall"
                  ? "确认下方命令后开始卸载。"
                  : "确认下方命令后开始安装，需要 sudo 时可复制到终端执行。")}
          </DialogDescription>
          {preview ? (
            <div className="mt-3 min-h-0">
              <div className="mb-1 text-xs text-muted">将执行的命令</div>
              <pre className="max-h-[min(280px,32vh)] overflow-auto whitespace-pre-wrap break-all rounded-panel bg-raised p-3 font-mono text-xs leading-5 text-ink">
                {preview.command}
              </pre>
            </div>
          ) : null}
          {logLines.length > 0 ? (
            <div className="mt-3 min-h-0 flex-1">
              <div className="mb-1 text-xs text-muted">
                {jobAction === "uninstall" ? "卸载过程" : "安装过程"}
              </div>
              <pre
                ref={logRef}
                className="max-h-[min(360px,42vh)] min-h-40 overflow-auto whitespace-pre-wrap break-all rounded-panel bg-raised p-3 font-mono text-xs leading-5 text-ink"
              >
                {logLines.join("\n")}
              </pre>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="secondary" onClick={() => void copyCommand()} disabled={!preview}>
              复制命令
            </Button>
            {running ? (
              <Button variant="danger" onClick={() => void cancelJob()}>
                取消
              </Button>
            ) : (
              <Button variant={jobFinished ? "primary" : "ghost"} onClick={closePreviewDialog}>
                关闭
              </Button>
            )}
            {!jobFinished ? (
              <Button
                variant={jobAction === "uninstall" ? "danger" : "primary"}
                disabled={!preview || running || previewLoading}
                onClick={() => void confirmJob()}
              >
                {running
                  ? jobAction === "uninstall"
                    ? "卸载中…"
                    : "安装中…"
                  : jobAction === "uninstall"
                    ? "确认卸载"
                    : "确认安装"}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  );
}
