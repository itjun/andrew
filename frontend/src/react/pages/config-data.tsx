import { useQuery } from "@tanstack/react-query";
import {
  DatabaseBackup,
  Folder,
  ShieldCheck,
} from "lucide-react";
import { useMemo, useState } from "react";
import { api, type main } from "@/api";
import { CodeSurface } from "@/react/components/code-surface";
import { TextCopy, TextFileList, TextPage, TextReader, TextViewTabs, textReaderStyles } from "@/react/components/text-reader";
import { SshConfigDiff } from "@/react/components/ssh-config-diff";
import { TH_STICKY_LINE } from "@/react/components/data-table";
import { FlashNotices, Notice, Page } from "@/react/components/page";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/react/components/ui/table";
import { confirmDialog } from "@/react/components/ui/confirm-dialog";
import { Button } from "@/react/components/ui/button";
import { Alert } from "@/react/components/ui/alert";
import { Badge } from "@/react/components/ui/badge";
import { applicationPreferences } from "@/react/lib/application-data";
import { panelConfigNeedsAttention, panelConfigOverviewQuery } from "@/react/lib/panel-config-overview";
import { cn } from "@/react/lib/utils";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { useSession } from "@/react/state/session";
import { copyText } from "@/utils/clipboard";
import { formatErr } from "@/utils/format";

function time(value: number) {
  return new Date(value).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function applicationBackupDir(panelPath?: string) {
  if (!panelPath) return "";
  const slash = Math.max(panelPath.lastIndexOf("/"), panelPath.lastIndexOf("\\"));
  if (slash <= 0) return "";
  return panelPath.slice(0, slash) + panelPath[slash] + "application-backups";
}

function fileSize(value: number) {
  if (!value) return "—";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function sourceOS(value: string) {
  const normalized = value.trim().toLowerCase();
  if (normalized === "darwin" || normalized === "macos") return "macOS";
  if (normalized === "win32" || normalized === "windows") return "Windows";
  if (normalized === "linux") return "Linux";
  return value || "未知系统";
}

export function ConfigDataPage() {
  const session = useSession();
  const section = session.configSection;
  const flash = useFlashMessage();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<main.ApplicationBackup | null>(null);
  const [selectedSSH, setSelectedSSH] = useState("");
  const [sshView, setSSHView] = useState<"diff" | "file">("diff");

  const overview = useQuery(panelConfigOverviewQuery);
  const backups = useQuery({
    queryKey: ["application-backups"],
    queryFn: () => api.listApplicationBackups(),
    enabled: section === "backups",
  });
  const restoreError = useQuery({
    queryKey: ["application-restore-error"],
    queryFn: () => api.applicationRestoreError(),
    enabled: section === "backups",
  });
  const files = useQuery({
    queryKey: ["config-files"],
    queryFn: () => api.getPanelConfigTree(),
    enabled: section === "ssh",
  });
  const appConfig = useQuery({
    queryKey: ["config-readonly-state"],
    queryFn: () => api.getEditablePanelState(),
    enabled: section === "json",
  });

  const fileDiffs = overview.data?.diff?.changedFiles || [];
  const sshFiles = useMemo(() => {
    const current = (files.data || []).filter((file) => !file.panelJson);
    // 文件树只包含现存文件；删除项也必须保留，才能查看已丢失的内容。
    const missing = (overview.data?.diff?.changedFiles || [])
      .filter((diff) => !current.some((file) => file.path === diff.path))
      .map((diff) => ({ path: diff.path, content: diff.externalContent || "", absolutePath: "", displayPath: diff.path, size: 0, generated: false }));
    return [...current, ...missing].sort((a, b) => a.path.localeCompare(b.path));
  }, [files.data, overview.data?.diff?.changedFiles]);
  const currentFile = sshFiles.find((file) => file.path === selectedSSH)
    || sshFiles.find((file) => fileDiffs.some((diff) => diff.path === file.path))
    || sshFiles.find((file) => file.absolutePath === overview.data?.sshConfigPath)
    || sshFiles[0];
  const currentDiff = fileDiffs.find((diff) => diff.path === currentFile?.path);
  const jsonText = useMemo(
    () => appConfig.data ? JSON.stringify(appConfig.data, null, 2) : "",
    [appConfig.data],
  );
  const backupDir = applicationBackupDir(overview.data?.panelPath);
  const previewIsLocal = (backups.data || []).some((item) => item.path === preview?.path);
  const activeFetching = section === "backups"
    ? backups.isFetching || restoreError.isFetching
    : section === "json"
      ? appConfig.isFetching
      : files.isFetching;

  async function refresh() {
    const requests: Promise<unknown>[] = [overview.refetch({ throwOnError: true })];
    if (section === "backups") {
      requests.push(backups.refetch({ throwOnError: true }), restoreError.refetch({ throwOnError: true }));
    } else if (section === "json") {
      requests.push(appConfig.refetch({ throwOnError: true }));
    } else {
      requests.push(files.refetch({ throwOnError: true }));
    }
    await Promise.all(requests);
    return true;
  }

  async function resolveSSH(source: "local" | "app") {
    const reviewed = overview.data;
    if (busy || !reviewed?.configHash) return;
    setBusy(true);
    flash.clear();
    try {
      const local = source === "local";
      const label = local ? "采用本机配置" : "按应用记录恢复";
      const removed = local ? reviewed.diff.removedHosts || [] : [];
      const removedFiles = !local ? fileDiffs.filter((file) => file.kind === "added") : [];
      const ok = await confirmDialog({
        title: `${label}？`,
        body: <span className="grid gap-2 break-all">
          <span>{local ? "按本机 SSH 配置更新应用记录。" : "用应用记录恢复或覆盖本机 SSH 文件。"}本次操作会处理当前页面的全部差异，并在写入前备份。</span>
          {fileDiffs.length ? <span>涉及文件：{fileDiffs.map((file) => file.path).join("、")}</span> : null}
          {removed.length ? <span>将从应用移除主机及其应用记录：{removed.join("、")}</span> : null}
          {removedFiles.length ? <span>将从本机删除：{removedFiles.map((file) => file.path).join("、")}</span> : null}
        </span>,
        theme: removed.length || removedFiles.length ? "danger" : "warning",
        confirmText: label,
      });
      if (!ok) return;
      try {
        await api.resolveConfigDrift(reviewed.revision, reviewed.configHash, source);
      } finally {
        await Promise.all([overview.refetch(), files.refetch()]);
      }
      flash.showToast(local ? "已采用本机 SSH 配置" : "已按应用记录恢复 SSH 配置");
    } catch (error) {
      flash.showError(formatErr(error));
    } finally {
      setBusy(false);
    }
  }

  async function backup() {
    setBusy(true);
    flash.clear();
    try {
      const result = await api.pickAndBackupApplicationData(applicationPreferences());
      if (result) {
        await Promise.all([backups.refetch(), overview.refetch()]);
        flash.showToast(result.missingSSHFiles > 0
          ? `已创建备份并保留本地副本。${result.missingSSHFiles} 个 SSH 引用文件在备份时不存在。`
          : "已创建完整备份，并在本地保留一份副本。");
      }
    } catch (error) {
      flash.showError(formatErr(error));
    } finally {
      setBusy(false);
    }
  }

  async function showPreview(path: string) {
    setBusy(true);
    flash.clear();
    try {
      setPreview(await api.previewApplicationBackup(path));
    } catch (error) {
      flash.showError(formatErr(error));
    } finally {
      setBusy(false);
    }
  }

  async function chooseRestore() {
    setBusy(true);
    flash.clear();
    try {
      const path = await api.pickApplicationBackup();
      if (path) setPreview(await api.previewApplicationBackup(path));
    } catch (error) {
      flash.showError(formatErr(error));
    } finally {
      setBusy(false);
    }
  }

  async function restore() {
    if (!preview) return;
    setBusy(true);
    flash.clear();
    try {
      await api.restoreApplicationData(
        preview.path,
        preview.fingerprint,
        applicationPreferences(),
      );
      flash.showToast("当前数据已自动备份，正在重新启动应用以完成恢复…");
    } catch (error) {
      flash.showError(formatErr(error));
      setBusy(false);
    }
  }

  async function removeBackup(item: main.ApplicationBackup) {
    const ok = await confirmDialog({
      title: "删除这份备份？",
      body: `${item.name} 将从本机备份目录删除，删除后不能恢复。`,
      theme: "danger",
      confirmText: "删除",
      cancelText: "取消",
    });
    if (!ok) return;
    setBusy(true);
    flash.clear();
    try {
      await api.deleteApplicationBackup(item.path);
      if (preview?.path === item.path) setPreview(null);
      await backups.refetch();
      flash.showToast("已删除备份");
    } catch (error) {
      flash.showError(formatErr(error));
    } finally {
      setBusy(false);
    }
  }

  async function openBackupDir() {
    flash.clear();
    try {
      await api.openApplicationBackupDirectory();
    } catch (error) {
      flash.showError(formatErr(error));
    }
  }

  async function copy(value: string, message: string) {
    if (!value) return;
    try {
      await copyText(value);
      flash.showToast(message);
    } catch (error) {
      flash.showError(formatErr(error));
    }
  }

  function restorePreview(item: main.ApplicationBackup) {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-5 bg-accent-tint px-5 py-4 @max-[761px]/config-data:grid-cols-1 @max-[761px]/config-data:items-start @max-[521px]/config-data:p-3.5" aria-label="恢复预览">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold">恢复预览</h3>
            <Badge variant="warn">将覆盖当前数据</Badge>
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-ink [&_strong]:font-semibold">
            <span><strong>{item.hosts}</strong> 台主机</span>
            <span><strong>{item.groups}</strong> 个分组</span>
            <span><strong>{item.dataFiles + item.sshFiles}</strong> 个数据文件</span>
            <span>{fileSize(item.size)}</span>
            <span>{sourceOS(item.sourceOS)}</span>
          </div>
          {item.missingSSHFiles > 0 ? (
            <Notice tone="warning" text={`备份时缺失 ${item.missingSSHFiles} 个 SSH 引用文件，恢复后如需使用，请补齐文件。`} />
          ) : null}
          <p className="mt-2 text-xs leading-5 text-muted">恢复前会自动保存当前数据，完成后应用重新启动。备份包含密码和密钥，请确认来源可信。</p>
        </div>
        <div className="flex flex-wrap justify-end gap-2 @max-[761px]/config-data:justify-start">
          <Button disabled={busy} onClick={() => setPreview(null)}>取消</Button>
          <Button variant="primary" disabled={busy} onClick={() => void restore()}>
            {busy ? "恢复中" : "确认恢复"}
          </Button>
        </div>
      </div>
    );
  }

  if (section === "json" || section === "ssh") {
    const isJson = section === "json";
    const needsAttention = panelConfigNeedsAttention(overview.data);
    const canUseLocal = overview.data?.canUseLocal;
    const conflicts = overview.data?.diff?.conflicts || [];
    const lastError = overview.data?.lastError;
    const sshWarning = fileDiffs.length ? `${fileDiffs.length} 个文件有差异。${currentDiff?.kind === "removed" && canUseLocal
      ? "采用本机配置会以当前本机文件为准，按应用记录恢复会补齐缺失配置。"
      : "选择文件查看变化，再决定采用哪一边。"}`
      : conflicts.length ? "本机 SSH 配置需要处理。展开下方详情查看原因。"
      : "应用数据已变更，本机 SSH 配置尚未同步。";
    return (
      <TextPage title={isJson ? "应用 JSON" : "SSH 配置"} onRefresh={refresh}
        isRefreshing={busy || overview.isFetching || activeFetching}>
        <FlashNotices flash={flash} />
        {overview.error ? <Notice text={isJson ? formatErr(overview.error)
          : `无法读取 SSH 配置。请检查错误中提到的本机路径和文件权限，修正后刷新。${formatErr(overview.error)}`} /> : null}
        {isJson ? <>
          <p className={textReaderStyles.note}>密码已隐藏。</p>
          <TextReader path={overview.data?.panelPath} text={jsonText} isLoading={appConfig.isPending}
            isRefreshing={appConfig.isFetching}
            error={appConfig.error ? `读取失败：${formatErr(appConfig.error)}` : undefined}
            footer={<><span>{overview.data?.hostCount ?? "—"} 台主机</span><span>{overview.data?.groupCount ?? "—"} 个分组</span></>}>
            <CodeSurface value={jsonText} language="json" readOnly />
          </TextReader>
        </> : <>
          {!overview.error && needsAttention ? <Notice tone="warning"
            text={canUseLocal ? sshWarning : `${sshWarning} 也可以修正本机文件后刷新。`}
            actions={<>
              {canUseLocal ? <Button size="sm" disabled={busy} onClick={() => void resolveSSH("local")}>采用本机配置</Button> : null}
              {(fileDiffs.length || overview.data?.configStale) ?
                <Button size="sm" disabled={busy} onClick={() => void resolveSSH("app")}>按应用记录恢复</Button> : null}
            </>} /> : null}
          {conflicts.length || lastError ? <details className="max-h-40 shrink-0 overflow-auto text-[13px] text-warn" open={!canUseLocal || undefined}>
            <summary className="cursor-pointer">{conflicts.length ? `${conflicts.length} 项需要检查` : "上次同步失败的原因"}</summary>
            <ul className="my-2 pl-6 text-ink">
              {conflicts.map((conflict) => <li key={conflict.id}>{conflict.summary}</li>)}
              {lastError ? <li>{lastError}</li> : null}
            </ul>
          </details> : null}
          <div className={textReaderStyles.layout}>
            <TextFileList location={overview.data?.sshConfigPath} path={currentFile?.path || ""}
              onSelect={(path) => { setSelectedSSH(path); setSSHView("diff"); }} isLoading={files.isPending}
              files={sshFiles.map((file) => {
                const diff = fileDiffs.find((item) => item.path === file.path);
                return { path: file.path, name: file.path, diffKind: diff?.kind,
                  detail: diff ? (diff.kind === "added" ? "本机新增" : diff.kind === "removed" ? "本机缺失" : "有差异") : file.generated ? "生成" : "本机" };
              })} />
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              {currentDiff ? <div className="flex shrink-0 py-0.5">
                <TextViewTabs label="SSH 配置视图" value={sshView} onChange={setSSHView}
                  items={[{ key: "diff", label: "差异" }, { key: "file", label: "本机文件" }]} />
              </div> : null}
              {currentDiff && sshView === "diff" ? <section className={textReaderStyles.reader} aria-label="配置对比">
                <div className={textReaderStyles.location}>
                  <span className="truncate font-mono" title={currentFile?.absolutePath || currentDiff.path}>{currentDiff.path}</span>
                  <TextCopy text={currentFile?.absolutePath || currentDiff.path} label="复制路径" />
                </div>
                {files.error ? <p className={textReaderStyles.error} role="alert">读取失败：{formatErr(files.error)}</p> : null}
                <SshConfigDiff before={currentDiff.panelContent || ""} after={currentDiff.externalContent || ""} />
              </section> : <TextReader path={currentFile?.absolutePath || currentFile?.displayPath} text={currentFile?.content || ""}
              isLoading={files.isPending} isRefreshing={files.isFetching} size={currentFile?.size}
              error={files.error ? `读取失败：${formatErr(files.error)}` : undefined}
              emptyText={currentDiff?.kind === "removed" ? "本机 SSH 配置未包含此文件，可切换到差异查看应用记录。" : currentFile ? "暂无内容" : "暂无 SSH 配置文件"}>
              <CodeSurface value={currentFile?.content || ""} language="ssh" readOnly />
              </TextReader>}
            </div>
          </div>
        </>}
      </TextPage>
    );
  }

  return (
    <Page
      title="配置"
      heading={false}
      flush
      onRefresh={refresh}
      refreshing={busy || overview.isFetching || activeFetching}
    >
      <FlashNotices flash={flash} />

      {section === "backups" ? (
        <div className="@container/config-data min-h-full w-full min-w-0 p-6 text-sm">
          <header className="config-data-header flex shrink-0 items-start justify-between gap-6 border-b border-line pb-4 @max-[761px]/config-data:flex-col @max-[761px]/config-data:gap-3">
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold @max-[521px]/config-data:text-xl">备份与恢复</h1>
              <p className="mt-1.5 max-w-[720px] text-muted">保存主机、分组、应用设置、通知历史和可用的 SSH 凭据，可跨设备恢复。</p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2 @max-[521px]/config-data:w-full @max-[521px]/config-data:*:flex-1">
              <Button variant="primary" disabled={busy} onClick={() => void backup()}>
                备份应用数据
              </Button>
              <Button disabled={busy} onClick={() => void chooseRestore()}>
                从文件恢复
              </Button>
            </div>
          </header>

          <Alert role="note" className="config-data-safety mt-4 gap-3 rounded-control bg-accent-tint py-3 leading-5 text-accent">
            <ShieldCheck className="mt-0.5 shrink-0" size={20} strokeWidth={1.5} aria-hidden />
            <div className="flex min-w-0 flex-col gap-0.5">
              <strong className="font-semibold text-ink">恢复前会自动备份当前数据</strong>
              <span className="text-muted">恢复完成后应用会重新启动，避免旧进程覆盖已恢复的文件。</span>
            </div>
          </Alert>

          {restoreError.data ? <Notice text={restoreError.data} /> : null}

          {preview && !previewIsLocal ? (
            <section className="mt-4 border-y border-line" aria-label="外部备份">
              <div className="flex items-start justify-between gap-4 border-b border-line p-4">
                <div>
                  <h2 className="text-base font-semibold">已选择外部备份</h2>
                  <p className="mt-1 min-w-0 font-mono text-xs leading-5 wrap-anywhere text-muted" title={preview.path}>{preview.path}</p>
                </div>
                <Badge variant="info">{time(preview.createdAt)}</Badge>
              </div>
              {restorePreview(preview)}
            </section>
          ) : null}

          <section className="mt-6" aria-labelledby="application-backups-title">
            <div className="flex items-start justify-between gap-4 pb-3">
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-semibold" id="application-backups-title">本地备份</h2>
                <p className="mt-1 text-muted">下列文件是本机保留的副本，可直接预览并恢复。点击「备份应用数据」时，还会另存一份到你选择的位置。</p>
                {backupDir ? (
                  <div className="mt-2 flex min-w-0 items-center gap-2">
                    <Folder className="shrink-0 text-muted" size={15} strokeWidth={1.5} aria-hidden />
                    <span className="shrink-0 text-xs leading-5 text-muted">存储位置</span>
                    <span className="min-w-0 truncate font-mono text-xs leading-5 text-ink select-text" title={backupDir}>{backupDir}</span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="config-data-backup-location-action shrink-0 text-accent"
                      onClick={() => void openBackupDir()}
                    >
                      打开
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="config-data-backup-location-action shrink-0 text-accent"
                      onClick={() => void copy(backupDir, "已复制备份目录")}
                    >
                      复制
                    </Button>
                  </div>
                ) : null}
              </div>
              <Badge variant="neutral">{backups.data?.length || 0} 份</Badge>
            </div>

            {backups.error ? <Notice text={formatErr(backups.error)} /> : null}
            <div className="mt-2 min-w-0 overflow-x-auto">
              <Table className="min-w-[720px] table-fixed">
                <TableHeader className="sticky top-0 z-20 bg-surface text-xs font-semibold text-muted">
                  <TableRow className="h-table-head">
                    <TableHead className={cn("relative w-1/5 px-3 text-left font-semibold whitespace-nowrap", TH_STICKY_LINE)}>备份时间</TableHead>
                    {["主机", "分组", "数据文件", "大小", "来源"].map((label) => (
                      <TableHead key={label} className={cn("relative w-[12.8%] px-3 text-center font-semibold whitespace-nowrap", TH_STICKY_LINE)}>{label}</TableHead>
                    ))}
                    <TableHead className={cn("relative w-[16%] px-3 text-right font-semibold whitespace-nowrap", TH_STICKY_LINE)}>操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {backups.isPending ? (
                    <TableRow className="h-table-row border-b border-line">
                      <TableCell className="px-3 text-muted" colSpan={7} role="status">正在读取备份…</TableCell>
                    </TableRow>
                  ) : null}
                  {!backups.isPending && !backups.error && !backups.data?.length ? (
                    <TableRow className="border-b border-line">
                      <TableCell colSpan={7} className="h-auto p-0">
                        <div className="flex min-h-44 flex-col items-center justify-center gap-1.5 p-6 text-center text-muted">
                          <DatabaseBackup className="mb-1 text-muted" size={24} strokeWidth={1.5} aria-hidden />
                          <strong className="font-semibold text-ink">暂无应用数据备份</strong>
                          <span>点击上方「备份应用数据」创建第一份完整备份。</span>
                        </div>
                      </TableCell>
                    </TableRow>
                  ) : null}
                  {(backups.data || []).map((item) => {
                    const expanded = preview?.path === item.path;
                    return (
                      <TableRow
                        key={item.path}
                        className={cn(
                          "h-table-row border-b border-line hover:bg-item-hover",
                          expanded && "bg-item-selected hover:bg-item-selected",
                        )}
                      >
                        <TableCell className="px-3 tabular-nums text-ink" title={item.path}>{time(item.createdAt)}</TableCell>
                        <TableCell className="px-3 text-center tabular-nums">{item.hosts}</TableCell>
                        <TableCell className="px-3 text-center tabular-nums">{item.groups}</TableCell>
                        <TableCell className="px-3 text-center tabular-nums">{item.dataFiles + item.sshFiles}</TableCell>
                        <TableCell className="px-3 text-center tabular-nums">{fileSize(item.size)}</TableCell>
                        <TableCell className="px-3 text-center">{sourceOS(item.sourceOS)}</TableCell>
                        <TableCell className="px-3 text-right">
                          <div className="inline-flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="config-data-backup-action text-accent focus-visible:-outline-offset-2 focus-visible:outline-accent-focus disabled:cursor-default"
                              disabled={busy}
                              onClick={() => expanded ? setPreview(null) : void showPreview(item.path)}
                            >
                              {expanded ? "收起" : "恢复"}
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-danger focus-visible:-outline-offset-2 focus-visible:outline-accent-focus disabled:cursor-default"
                              disabled={busy}
                              onClick={() => void removeBackup(item)}
                            >
                              删除
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            {preview && previewIsLocal ? restorePreview(preview) : null}
          </section>
        </div>
      ) : null}

    </Page>
  );
}
