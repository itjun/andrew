import { storagePathBaseName, storagePathCrumbs } from "@/utils/storagePath";
import type { SunburstNode } from "./sunburst-types";

type SunburstCrumb = { name: string; path: string };

/** 按 path 在已加载树里找节点（空 path 或与根相同则返回根）。 */
export function findSunburstNode(root: SunburstNode, path: string): SunburstNode | null {
  if (!path || path === root.path) return root;
  const queue = [...(root.children || [])];
  for (let i = 0; i < queue.length; i++) {
    const n = queue[i];
    if (n.path === path) return n;
    if (n.children?.length) queue.push(...n.children);
  }
  return null;
}

/** 从 node 向下已展开的最大层数（无 children 为 0）。 */
export function sunburstChildDepth(node: SunburstNode | null | undefined): number {
  if (!node?.children?.length) return 0;
  let max = 0;
  for (const c of node.children) {
    max = Math.max(max, sunburstChildDepth(c));
  }
  return 1 + max;
}

/** 把 subtree 接到 root 的 path 处；path 空则整体替换。返回新根。 */
export function graftSunburstNode(root: SunburstNode, path: string, subtree: SunburstNode): SunburstNode {
  if (!path || path === root.path) {
    return {
      ...subtree,
      isSubtreeLoaded: true,
      freeBytes: subtree.freeBytes ?? root.freeBytes,
      children: subtree.children ?? root.children,
    };
  }
  const children = root.children;
  if (!children?.length) return root;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    const next = child.path === path ? {
      ...child,
      isSubtreeLoaded: true,
      name: subtree.name || child.name,
      size: subtree.size || child.size,
      isDir: subtree.isDir ?? child.isDir,
      isAggregate: subtree.isAggregate,
      freeBytes: subtree.freeBytes,
      children: subtree.children ?? child.children,
    } : graftSunburstNode(child, path, subtree);
    if (next === child) continue;
    // 路径唯一，命中后只复制从该目录到根的分支。
    const updated = children.slice();
    updated[i] = next;
    return { ...root, children: updated };
  }
  return root;
}

/** 沿树真实父子关系回溯面包屑；找不到时再按路径拆分兜底。 */
export function sunburstCrumbsFromTree(
  root: SunburstNode,
  viewPath: string,
  rootLabel = "本机",
): SunburstCrumb[] {
  const rootPath = root.path || "";
  const out: SunburstCrumb[] = [{ name: rootLabel, path: rootPath }];
  if (!viewPath || viewPath === rootPath) return out;

  const chain: SunburstNode[] = [];
  const walk = (node: SunburstNode, trail: SunburstNode[]): boolean => {
    const next = [...trail, node];
    if (node.path === viewPath) {
      chain.push(...next);
      return true;
    }
    for (const child of node.children || []) {
      if (walk(child, next)) return true;
    }
    return false;
  };

  if (walk(root, [])) {
    return chain.map((n, i) => ({
      name: i === 0 ? rootLabel : n.name || storagePathBaseName(n.path) || n.path,
      path: n.path || "",
    }));
  }

  // 兜底：按 / 与 \ 拆分，能在树里命中的段用真实节点名
  for (const { path, name } of storagePathCrumbs(viewPath).segments) {
    if (path === rootPath || (rootPath !== "/" && path.length < rootPath.length)) continue;
    const n = findSunburstNode(root, path);
    out.push({ name: n?.name || name, path });
  }
  return out;
}
