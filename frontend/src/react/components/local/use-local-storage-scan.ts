import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Events } from "@wailsio/runtime";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useStore } from "zustand";
import { api, type localsys } from "@/api";
import { isMacPlatform } from "@/react/lib/platform";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { formatErr } from "@/utils/format";
import { DiskAccessFlow } from "./disk-access-flow";
import type { FdaFollowUpPage } from "./fda-followup";

const statusKey = ["local-storage"];
const mutationKey = ["local-storage-scan"];
type ScanAction = "start" | "granted" | "limited" | "stop";

export function useLocalStorageScan(
  page: FdaFollowUpPage,
  onChange?: (result: localsys.StorageStatus, isStop: boolean) => void,
) {
  const client = useQueryClient();
  const flash = useFlashMessage();
  const trigger = useRef<HTMLElement | null>(null);
  // 两个页面共用一轮本机扫描。快速切页时，新页面也能看到上一个页面尚未完成的操作。
  const isPending = useIsMutating({ mutationKey }) > 0;
  const { mutate } = useMutation({
    mutationKey,
    networkMode: "always",
    retry: false,
    mutationFn: async (action: ScanAction) => {
      await client.cancelQueries({ queryKey: statusKey });
      return action === "stop"
        ? api.localSysStorageScanStop()
        : api.localSysStorageScanStart(action === "limited");
    },
    onSuccess: (result, action) => {
      client.setQueryData(statusKey, result);
      if (action === "granted" && !result.error) {
        // 用户确认到实际扫描之间，系统权限仍可能变化。提示以扫描引擎最终使用的范围为准。
        if (result.limitedScan || !result.fullDiskAccess) {
          flash.showWarn("权限已变化，本次仅扫描可访问目录。");
        } else {
          flash.showToast(result.state === "done" ? "权限已生效，扫描已完成。" : "权限已生效，已开始扫描。");
        }
      }
      onChange?.(result, action === "stop");
    },
    onError: (error) => {
      flash.showError(formatErr(error));
      void client.invalidateQueries({ queryKey: statusKey });
    },
  });

  function execute(action: ScanAction) {
    const status = client.getQueryData<localsys.StorageStatus>(statusKey);
    if (client.isMutating({ mutationKey }) || (action === "stop") !== (status?.state === "running")) return;
    flash.clearError();
    mutate(action);
  }

  const [flow] = useState(() => new DiskAccessFlow(page, {
    access: () => api.localSysStorageAccess(),
    openSettings: () => api.localSysStorageOpenPrivacy(),
    reveal: (path) => api.localSysStorageReveal(path),
    cancelReopen: () => { void Events.Emit("storage-access-cancel"); },
    restart: () => Events.Emit("app-restart"),
    update: (access) => {
      client.setQueryData<localsys.StorageStatus>(statusKey, (old) =>
        old && { ...old, ...access, fullDiskAccessUnknown: access.fullDiskAccessUnknown },
      );
    },
    finish: (intent, scope) => {
      const current = client.getQueryData<localsys.StorageStatus>(statusKey);
      const isStarting = intent === "scan" && current?.state !== "running";
      if (scope === "granted") {
        // WebView 的焦点不一定跟随应用切换。由原生层确认系统设置仍在前台再激活窗口。
        void Events.Emit("storage-access-granted").catch(() => {
          flash.showWarn("权限已生效，请切回 Andrew 查看。");
        });
        if (!isStarting) {
          flash.showToast(current?.limitedScan
            ? "权限已生效。重新扫描后，结果才会包含新开放的目录。"
            : "权限已生效，可以扫描受保护的目录了。");
        }
      }
      if (isStarting) execute(scope === "current" ? "start" : scope);
    },
  }));
  const dialog = useStore(flow.store);
  const statusQuery = useQuery({
    queryKey: statusKey,
    queryFn: () => api.localSysStorageStatus(),
    networkMode: "always",
    enabled: !isPending,
    refetchInterval: (q) => q.state.data?.state === "running" ? (page === "sunburst" ? 500 : 1000) : false,
    refetchOnWindowFocus: !isMacPlatform(),
    retry: 1,
  });
  const status = statusQuery.data;
  const needsAccess = isMacPlatform() && !!status?.fullDiskAccessSupported && !status.fullDiskAccess;
  const accessHint = needsAccess
    ? status.fullDiskAccessUnknown ? "暂时无法确认磁盘权限" : "仅扫描可访问目录"
    : undefined;
  const warning = status?.limitedScan && status.fullDiskAccess
    ? "权限已变化，请重新扫描"
    : status?.deniedDirs
      ? `有 ${status.deniedDirs.toLocaleString()} 个目录无法访问`
      : status?.limitedScan && status.state === "done" ? "本次仅扫描了可访问目录" : undefined;

  // 仅用进入页面后拿到的新状态恢复一次，不能消费上次挂载留下的缓存。
  const isRestored = useRef(false);
  useEffect(() => {
    if (isRestored.current || !statusQuery.isFetchedAfterMount || !statusQuery.isSuccess) return;
    isRestored.current = true;
    if (isMacPlatform()) flow.restore(statusQuery.data);
  }, [flow, statusQuery.isFetchedAfterMount, statusQuery.isSuccess, statusQuery.data]);

  useEffect(() => flow.dispose, [flow]);
  useEffect(() => {
    if (!isMacPlatform()) return;
    const check = () => {
      // 引导外只刷新权限提示。扫描中已有状态轮询，不再重复采集。
      if (flow.store.getState().phase === "closed") {
        const current = client.getQueryData<localsys.StorageStatus>(statusKey);
        if (!current?.fullDiskAccessSupported || current.state === "running") return;
        if (client.isFetching({ queryKey: statusKey }) || client.isMutating({ mutationKey })) return;
      }
      void flow.check("focus");
    };
    const onVisibility = () => { if (!document.hidden) check(); };
    // 从系统设置切回时，WKWebView 可能仍保留网页焦点，只收到原生窗口事件。
    const offWindowFocus = Events.On(Events.Types.Common.WindowFocus, check);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      offWindowFocus();
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [client, flow]);

  useEffect(() => {
    if (dialog.phase !== "waiting" && dialog.phase !== "unchanged") return;
    const timer = window.setInterval(() => void flow.check("timer"), 1500);
    return () => window.clearInterval(timer);
  }, [dialog.phase, flow]);

  function request(intent: "scan" | "settings", event?: MouseEvent<HTMLButtonElement>) {
    if (client.isMutating({ mutationKey }) || flow.store.getState().phase !== "closed") return;
    if (!status || statusQuery.isError) {
      void statusQuery.refetch({ cancelRefetch: false });
      return;
    }
    trigger.current = event?.currentTarget ?? null;
    flash.clear();
    if (isMacPlatform()) flow.request(intent, status);
    else if (intent === "scan") execute("start");
  }

  return {
    statusQuery, isPending, needsAccess, accessHint, warning, flow, dialog, trigger,
    reveal: async (path: string) => {
      try {
        await api.localSysStorageReveal(path);
        flash.clearError();
      } catch (error) {
        flash.showError(formatErr(error));
      }
    },
    start: (event?: MouseEvent<HTMLButtonElement>) => request("scan", event),
    stop: () => execute("stop"),
    manage: (event?: MouseEvent<HTMLButtonElement>) => request("settings", event),
  };
}
