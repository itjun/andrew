import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { create } from "zustand";
import { api, type main } from "@/api";
import { confirmDialog } from "@/react/components/ui/confirm-dialog";
import { applicationPreferences } from "@/react/lib/application-data";
import { panelConfigOverviewQuery } from "@/react/lib/panel-config-overview";
import { submitOnce, useIsSubmitting } from "@/react/lib/submit-once";
import type { FlashMessage } from "@/react/lib/use-flash-message";
import { formatErr } from "@/utils/format";

// 恢复成功到原生重启之间，即使离开配置页也不能再操作备份。重启后随进程清除。
const useRestoreStaged = create<boolean>(() => false);
const writeKey = "application-backup-write";

export function useApplicationBackups(isEnabled: boolean, flash: FlashMessage) {
  const client = useQueryClient();
  const backups = useQuery({
    queryKey: ["application-backups"],
    queryFn: () => api.listApplicationBackups(),
    enabled: isEnabled,
    networkMode: "always", retry: false,
  });
  const [preview, setPreview] = useState<main.ApplicationBackup | null>(null);
  const lock = useRef(false);
  const deleteDialogLock = useRef(false);
  const preparingDelete = useRef<string | null>(null);
  useLayoutEffect(() => () => { preparingDelete.current = null; }, [isEnabled]);
  // 写操作在所有页面间互斥。预览只占用当前页面，同一路径的读取由 Query 合并。
  const previewKey = useId();
  const isPending = useIsSubmitting([writeKey, previewKey]);
  const isRestarting = useRestoreStaged();

  function run(action: () => Promise<void>, key = writeKey) {
    return submitOnce(lock, async () => {
      if (useRestoreStaged.getState()) return;
      flash.clear();
      try {
        await action();
      } catch (error) {
        flash.showError(formatErr(error));
      }
    }, [key]);
  }

  const showPreview = (path?: string) => run(async () => {
    const selected = path ?? await api.pickApplicationBackup();
    if (!selected) return;
    setPreview(null);
    // 只保留用户看到的快照，后台刷新不能替换确认时的文件指纹。
    const snapshot = await client.fetchQuery({
      queryKey: ["application-backup-preview", selected],
      queryFn: () => api.previewApplicationBackup(selected),
      gcTime: 0, retry: false, networkMode: "always",
    });
    setPreview(snapshot);
  }, previewKey);

  const backup = run(async () => {
    const result = await api.pickAndBackupApplicationData(applicationPreferences());
    if (!result) return;
    await Promise.all([backups.refetch(), client.invalidateQueries({ queryKey: panelConfigOverviewQuery.queryKey })]);
    flash.showToast(result.missingSSHFiles > 0
      ? `已创建备份并保留本地副本。${result.missingSSHFiles} 个 SSH 引用文件在备份时不存在。`
      : "已创建完整备份，并在本地保留一份副本。");
  });

  const restore = run(async () => {
    if (!preview) return;
    await api.restoreApplicationData(preview.path, preview.fingerprint, applicationPreferences());
    useRestoreStaged.setState(true);
    flash.showToast("当前数据已自动备份，正在重新启动应用以完成恢复…");
  });

  const removeBackup = (item: main.ApplicationBackup) => submitOnce(deleteDialogLock, async () => {
    let fingerprint = preview?.path === item.path ? preview.fingerprint : "";
    if (!fingerprint) {
      preparingDelete.current = item.path;
      await run(async () => {
        fingerprint = await api.applicationBackupFingerprint(item.path);
        if (!fingerprint) throw new Error("无法确认备份文件，请刷新后再试");
      }, previewKey)();
      // 读取过程中切走或退出页面，不在其他页面弹出删除确认。
      if (!fingerprint || preparingDelete.current !== item.path) return;
      preparingDelete.current = null;
    }
    const ok = await confirmDialog({
      title: "删除这份备份？",
      body: `${item.name} 将从本机备份目录删除，删除后不能恢复。`,
      theme: "danger",
      confirmText: "删除",
      cancelText: "取消",
    });
    if (!ok) return;
    const remove = run(async () => {
      try {
        await api.deleteApplicationBackup(item.path, fingerprint);
        if (preview?.path === item.path) setPreview(null);
      } finally {
        await backups.refetch();
      }
      flash.showToast("已删除备份");
    });
    await remove();
  });

  return {
    backups, preview, closePreview: () => setPreview(null), backup, showPreview, restore, removeBackup,
    isBusy: isPending || isRestarting,
  };
}
