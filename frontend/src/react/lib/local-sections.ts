import type { LocalSection } from "@/react/state/session";

/** 本机工作区侧栏段列表；与远程主机工作台保持统一命名与合并口径。 */
export const LOCAL_SECTIONS: { id: LocalSection; label: string }[] = [
  { id: "overview", label: "概览" },
  { id: "monitor", label: "监控" },
  { id: "procs", label: "应用进程" },
  { id: "storage", label: "磁盘" },
  { id: "network", label: "网络" },
  { id: "nginx", label: "Nginx" },
  { id: "packages", label: "软件" },
  { id: "cron", label: "定时任务" },
  { id: "runLog", label: "运行日志" },
];
