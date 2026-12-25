import { isLinuxPlatform } from "@/react/lib/platform";
import type { LocalSection } from "@/react/state/session";

/** 本机工作区侧栏 / 顶栏段列表；与页面实现解耦，避免拉进整个 local 页模块。 */
export const LOCAL_SECTIONS: { id: LocalSection; label: string }[] = [
  { id: "overview", label: "系统概览" },
  { id: "monitor", label: "性能监控" },
  { id: "procs", label: "应用进程" },
  { id: "packages", label: "软件列表" },
  // 软件源是 apt（/etc/apt）专属概念，仅 Linux 侧栏显示
  ...(isLinuxPlatform() ? [{ id: "apt" as const, label: "软件源" }] : []),
  { id: "storage", label: "磁盘信息" },
  { id: "sunburst", label: "磁盘空间" },
  { id: "network", label: "网络信息" },
  { id: "nginx", label: "Nginx" },
  { id: "hosts", label: "Hosts" },
  { id: "cron", label: "定时任务" },
  { id: "runLog", label: "运行日志" },
];
