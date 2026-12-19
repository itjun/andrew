import { Events } from "@wailsio/runtime";
import { useSyncExternalStore } from "react";
import { api } from "@/api";
import { confirmDialog } from "@/react/components/ui/confirm-dialog";
import { AgentInstallController, type AgentInstallProgress, type AgentRepairTarget } from "@/utils/agentInstall";

export const agentInstall = new AgentInstallController({
  install: hosts => api.batchInstallAgent(hosts),
  repair: targets => api.batchRepairAgent(targets),
  uninstall: hosts => api.batchUninstallAgent(hosts, false),
  onProgress: listener => Events.On("agent-install-progress", (event: { data?: AgentInstallProgress }) => {
    if (event.data) listener(event.data);
  }),
});

export function openAgentInstall(hosts: string[]) {
  agentInstall.open(hosts);
}

export function startAgentRepair(targets: AgentRepairTarget[]) {
  void agentInstall.startRepair(targets);
}

let isConfirmingUninstall = false;

/** 弹确认框后再卸载；确认框打开期间重复点击不会再弹。返回是否已开始卸载。 */
export async function confirmAgentUninstall(hosts: string[]) {
  if (isConfirmingUninstall || !hosts.length) return false;
  isConfirmingUninstall = true;
  try {
    const isConfirmed = await confirmDialog({
      theme: "danger",
      title: "卸载 Agent",
      body: `将从 ${hosts.length === 1 ? hosts[0] : `${hosts.length} 台主机`} 卸载 Agent：停掉服务，删掉程序、自启配置和 /var/lib/spanel-agent 下的全部历史数据。\n删掉后找不回来，以后重装从头采集。`,
      confirmText: "卸载",
    });
    if (!isConfirmed) return false;
    void agentInstall.startUninstall(hosts);
    return true;
  } finally {
    isConfirmingUninstall = false;
  }
}

export function useAgentInstall() {
  return useSyncExternalStore(agentInstall.subscribe, agentInstall.getSnapshot);
}
