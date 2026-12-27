import { Events } from "@wailsio/runtime";
import type { RefObject } from "react";
import { api } from "@/api";
import { CONNECTION_CHANGED } from "@/react/lib/host-queries";
import type { FlashMessage } from "@/react/lib/use-flash-message";
import { confirmDialog } from "@/react/components/ui/confirm-dialog";
import { AgentInstallController, type AgentInstallProgress, type AgentUninstallTarget } from "@/utils/agentInstall";

export const agentInstall = new AgentInstallController({
  repair: targets => api.batchRepairAgent(targets),
  uninstall: targets => api.batchUninstallAgent(targets, false),
  onProgress: listener => Events.On("agent-install-progress", (event: { data?: AgentInstallProgress }) => {
    if (event.data) listener(event.data);
  }),
});

let isConfirmingUninstall = false;

/** 弹确认框后再卸载；确认框打开期间重复点击不会再弹。返回是否已开始卸载。 */
export async function confirmAgentUninstall(
  targets: AgentUninstallTarget[], connection: RefObject<AbortSignal | null>, isCurrent: () => boolean, flash: FlashMessage,
) {
  const signal = connection.current;
  const hosts = targets.map(target => target.host);
  if (isConfirmingUninstall || !hosts.length || !signal || signal.aborted || !isCurrent()) return false;
  isConfirmingUninstall = true;
  try {
    const isConfirmed = await confirmDialog({
      theme: "danger",
      title: "卸载 Agent",
      body: `将从 ${hosts.length === 1 ? hosts[0] : `${hosts.length} 台主机`} 卸载 Agent：停掉服务，删掉程序、自启配置和 /var/lib/spanel-agent 下的全部历史数据。\n删掉后找不回来，以后重装从头采集。`,
      confirmText: "卸载",
    }, signal);
    if (signal.aborted && connection.current !== signal) flash.showError(CONNECTION_CHANGED);
    if (!isConfirmed || signal.aborted || !isCurrent() || agentInstall.getSnapshot().phase === "running") return false;
    void agentInstall.run(targets);
    return true;
  } finally {
    isConfirmingUninstall = false;
  }
}
