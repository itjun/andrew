/** B 区始终显示；各模块分别保存拖拽宽度，双击分隔线恢复该模块默认值。 */
import { create } from "zustand";
import { WORKSPACE_DESIGNS, type WorkspaceModule } from "@/react/lib/workspace-design";

const SIDEBAR_WIDTHS_KEY = "1pannel-sidebar-widths";
export const SIDEBAR_WIDTH_MIN = 160;
export const SIDEBAR_WIDTH_MAX = 400;

function clampWidth(value: number) {
  return Math.min(SIDEBAR_WIDTH_MAX, Math.max(SIDEBAR_WIDTH_MIN, Math.round(value)));
}

function loadWidths(): Partial<Record<WorkspaceModule, number>> {
  try {
    const saved = JSON.parse(localStorage.getItem(SIDEBAR_WIDTHS_KEY) || "{}");
    const widths: Partial<Record<WorkspaceModule, number>> = {};
    if (saved && typeof saved === "object") {
      for (const module of Object.keys(WORKSPACE_DESIGNS) as WorkspaceModule[]) {
        if (typeof saved[module] === "number" && Number.isFinite(saved[module])) widths[module] = clampWidth(saved[module]);
      }
    }
    // 旧版只有一个宽度，迁移到主机模块；旧的收起状态不再读取。
    const legacy = localStorage.getItem("1pannel-sidebar-width");
    if (widths.remote === undefined && legacy && Number.isFinite(Number(legacy))) widths.remote = clampWidth(Number(legacy));
    return widths;
  } catch {
    return {};
  }
}

export const useSidebarWidths = create(loadWidths);

export function saveSidebarWidth(module: WorkspaceModule, pixels: number) {
  if (!Number.isFinite(pixels)) return;
  const width = clampWidth(pixels);
  if (useSidebarWidths.getState()[module] === width) return;
  useSidebarWidths.setState({ [module]: width });
  try {
    localStorage.setItem(SIDEBAR_WIDTHS_KEY, JSON.stringify(useSidebarWidths.getState()));
  } catch {
    // 写入失败时，当前窗口仍可记住宽度。
  }
}
