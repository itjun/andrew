import { queryOptions, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { create } from "zustand";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { useHostTarget } from "@/react/state/session";
import { formatErr } from "@/utils/format";

// 打开单机菜单时只预取本地组件，选择初始化后才访问主机。
export const hostSetupDialogQuery = queryOptions({
  queryKey: ["host-setup-dialog"],
  queryFn: () => import("./host-setup-dialog"),
  networkMode: "always",
  staleTime: Infinity,
  gcTime: Infinity,
  retry: false,
});

const useTarget = create<string | null>(() => null);

export function openHostSetup(host: string) {
  useTarget.setState(host, true);
}

function closeHostSetup() {
  useTarget.setState(null, true);
}

export function HostSetupDialogHost() {
  const host = useTarget();
  const { connectionId } = useHostTarget(host || "");
  const flash = useFlashMessage();
  const content = useQuery({ ...hostSetupDialogQuery, enabled: !!host && !!connectionId });
  useEffect(() => {
    if (!host || useTarget.getState() !== host) return;
    if (content.isError) flash.showError(formatErr(content.error));
    if (!connectionId || content.isError) closeHostSetup();
  }, [host, connectionId, content.isError, content.error, flash]);
  const HostSetupDialog = content.data?.default;
  if (!host || !connectionId || !HostSetupDialog) return null;
  return <HostSetupDialog key={connectionId} host={host} connectionId={connectionId} onClose={closeHostSetup} />;
}
