import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Events } from "@wailsio/runtime";
import { useEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import { api, type localsys } from "@/api";
import { isMacPlatform } from "@/react/lib/platform";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { formatErr } from "@/utils/format";
import { DiskAccessFlow } from "./disk-access-flow";
import type { FdaFollowUpPage } from "./fda-followup";

const statusKey = ["local-storage"];
const mutationKey = ["local-storage-scan"];
type ScanAction = "start" | "limited" | "stop";

export function useLocalStorageScan(
  page: FdaFollowUpPage,
  onChange?: (result: localsys.StorageStatus, isStop: boolean) => void,
) {
  const client = useQueryClient();
  const flash = useFlashMessage();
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
    update: (access) => {
      client.setQueryData<localsys.StorageStatus>(statusKey, (old) => old && { ...old, ...access });
    },
    scan: (isLimited) => execute(isLimited ? "limited" : "start"),
    notify: (message) => flash.showToast(message),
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
  const needsAccess = isMacPlatform() && !!status?.fullDiskAccessSupported && status.accessLevel !== "ready";
  const accessHint = needsAccess ? "仅扫描可访问目录" : undefined;
  const warning = status?.limitedScan && status.accessLevel === "ready"
    ? "上次扫描范围有限，可重新扫描"
    : status?.deniedDirs
      ? `有 ${status.deniedDirs.toLocaleString()} 项未能扫描`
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
      void flow.focus();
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

  function request(intent: "scan" | "settings") {
    if (client.isMutating({ mutationKey })) return;
    if (!status || statusQuery.isError) {
      void statusQuery.refetch({ cancelRefetch: false });
      return;
    }
    flash.clear();
    if (isMacPlatform()) void flow.request(intent);
    else if (intent === "scan") execute("start");
  }

  return {
    statusQuery, isPending: isPending || dialog.phase === "checking" || dialog.phase === "returning",
    needsAccess, accessHint, warning, flow, dialog,
    reveal: async (path: string) => {
      try {
        await api.localSysStorageReveal(path);
        flash.clearError();
      } catch (error) {
        flash.showError(formatErr(error));
      }
    },
    start: () => request("scan"),
    stop: () => execute("stop"),
    manage: () => request("settings"),
  };
}
