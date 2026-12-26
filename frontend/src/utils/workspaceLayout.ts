/** 终端分屏布局持久化（兼容旧数据读取；内置终端已移除，不再写入新布局）。 */

export type PaneDir = "row" | "col";

export interface PaneLeaf {
  kind: "leaf";
  id: string;
  host: string;
}

export interface PaneSplit {
  kind: "split";
  id: string;
  dir: PaneDir;
  ratio: number;
  a: PaneNode;
  b: PaneNode;
}

export type PaneNode = PaneLeaf | PaneSplit;

export interface SavedWorkspace {
  id: string;
  title: string;
  titleCustom: boolean;
  host: string;
  tree: PaneNode;
  focusedId: string;
}

export function hostsInTree(node: PaneNode): string[] {
  if (node.kind === "leaf") return [node.host];
  return [...hostsInTree(node.a), ...hostsInTree(node.b)];
}

/** 跨主机终端工作台的默认标签。旧数据里的 Workspace 仍算同一类。 */
export const BENCH_TITLE = "工作台";

export function isDefaultBenchTitle(title: string): boolean {
  const t = (title || "").trim();
  return t === "Workspace" || t === BENCH_TITLE;
}
