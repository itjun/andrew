import type { localsys } from "@/api";
import { formatBytes } from "@/utils/format";

/** 容量沿用现有挂载空间统计，不把卷标、文件系统或容量猜成硬件规格。 */
export function formatLocalDiskInfo(disk: localsys.DiskInfo): string {
  return [
    `型号：${disk.model || (disk.modelError ? "读取失败" : "系统未提供")}`,
    `设备：${disk.device || disk.filesystem || "未知"}`,
    `已挂载容量：${formatBytes(disk.total || 0)}`,
    ...(disk.fsType ? [`文件系统：${disk.fsType}`] : []),
  ].join("\n");
}

/** 外置硬盘最多展示数量 */
export const MAX_EXTERNAL_DISKS = 16;

export type DiskSummaryItem = {
  key: string;
  label: string;
  total: number;
  used: number;
  avail: number;
  percent: number;
  scope: "disk" | "mount";
};

export function isExternalMountPath(mount?: string | null): boolean {
  const m = (mount || "").trim();
  if (!m.startsWith("/Volumes/")) return false;
  if (m === "/Volumes/Recovery") return false;
  const name = m.slice("/Volumes/".length);
  return !!name && !name.includes("/");
}

/**
 * Linux 桌面环境自动挂载的外置盘（U 盘 / 移动硬盘）：
 * /media/<用户>/<卷名>（GNOME 新版）或 /run/media/<用户>/<卷名>（KDE / 老版）。
 */
export function isLinuxExternalMountPath(mount?: string | null): boolean {
  const m = (mount || "").trim();
  const prefix = m.startsWith("/run/media/") ? "/run/media/" : m.startsWith("/media/") ? "/media/" : "";
  if (!prefix) return false;
  const rest = m.slice(prefix.length);
  const parts = rest.split("/").filter(Boolean);
  // <用户>/<卷名> 或个别发行版直接 <卷名>
  return parts.length >= 1 && parts.length <= 2 && parts.every((part) => part.length > 0);
}

export function diskMountLabel(d: localsys.DiskInfo): string {
  const m = (d.mount || "").trim();
  if (isExternalMountPath(m)) {
    const name = m.slice("/Volumes/".length);
    return name ? `${name}（外置）` : m;
  }
  if (isLinuxExternalMountPath(m)) {
    const parts = m.split("/").filter(Boolean);
    const name = parts[parts.length - 1];
    return name ? `${name}（外置）` : m;
  }
  return m || d.device || "磁盘";
}

export function diskPhysicalLabel(d: localsys.DiskInfo): string {
  if (d.kind === "disk" && d.external) {
    return `${d.name || d.device || d.filesystem || "外置磁盘"}（外置）`;
  }
  const m = (d.mount || "").trim();
  if (isExternalMountPath(m)) {
    const name = m.slice("/Volumes/".length);
    return name ? `${name}（外置）` : "外置磁盘";
  }
  if (d.kind === "disk" && (d.device || d.filesystem)) {
    return `本机磁盘（${d.device || d.filesystem}）`;
  }
  return diskMountLabel(d);
}

export function diskParentOf(d: localsys.DiskInfo): string {
  const p = (d.parent || "").trim();
  if (p) return p;
  const device = (d.device || d.filesystem || "").trim();
  const bare = device.replace(/^\/dev\//, "");
  const m = /^disk\d+/.exec(bare);
  if (m) return m[0];
  if (isExternalMountPath(d.mount)) return (d.mount || "").trim();
  return device || (d.mount || "").trim() || "unknown";
}

export function diskMountPercent(d: localsys.DiskInfo): number {
  const total = d.total || 0;
  if (total <= 0) return 0;
  return Math.min(100, Math.round(((d.used || 0) / total) * 100));
}

/** 弹出 / 环图：本机 + 外置最多 16 块 */
export function buildDiskSummaryItems(disks: localsys.DiskInfo[]): DiskSummaryItem[] {
  const all = disks || [];
  const physical = all.filter((d) => d.kind === "disk" && (d.total || 0) > 0);
  const list = physical.length
    ? physical
    : all.filter((d) => d.kind !== "disk" && (d.total || 0) > 0);
  const byKey = new Map<string, localsys.DiskInfo>();
  for (const d of list) {
    const key = d.filesystem || d.device || d.mount || "";
    const prev = byKey.get(key);
    if (!prev || (d.total || 0) > (prev.total || 0)) {
      byKey.set(key, d);
    }
  }
  const internal: DiskSummaryItem[] = [];
  const external: DiskSummaryItem[] = [];
  for (const [key, d] of byKey) {
    const total = d.total || 0;
    if (total <= 0) continue;
    const used = d.used || 0;
    const avail = d.avail || d.free || 0;
    const item: DiskSummaryItem = {
      key,
      label: diskPhysicalLabel(d),
      total,
      used,
      avail,
      percent: (used / total) * 100,
      scope: d.kind === "disk" ? "disk" : "mount",
    };
    if (d.external) {
      external.push(item);
    } else {
      internal.push(item);
    }
  }
  internal.sort((a, b) => b.total - a.total);
  external.sort((a, b) => b.total - a.total);
  return [...internal, ...external.slice(0, MAX_EXTERNAL_DISKS)];
}

export function summarizeDiskItems(items: DiskSummaryItem[]) {
  if (!items.length) return null;
  let total = 0;
  let used = 0;
  let avail = 0;
  for (const d of items) {
    total += d.total;
    used += d.used;
    avail += d.avail;
  }
  if (total <= 0) return null;
  return {
    total,
    used,
    avail,
    percent: (used / total) * 100,
    count: items.length,
  };
}
