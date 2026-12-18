import type { SunburstNode } from "./sunburst-types";

export type DiskSnapshot = {
  tree: SunburstNode;
  time: number;
  elapsed: number;
};
export type Change = { path: string; amount: number; label?: string };

// 短扫描和旧版 Agent 可能只返回完整树。仅本轮第一次有树可画时逐层展开。
export function remoteDiskMotion(
  scanID: string | undefined,
  displayedID: string | undefined,
  isStreaming: boolean,
  isRestoring: boolean,
) {
  if (isStreaming) return "stream";
  if (scanID && scanID !== displayedID && !isRestoring) return "standard";
  return "settle";
}

// 只比较两次都展开到的层级，避免把合并项或截断的分支当成已删除文件。
export function compareTrees(before: SunburstNode, after: SunburstNode) {
  const changes: Change[] = [];
  function visit(a: SunburstNode, b: SunburstNode) {
    const oldKids = a.children || [],
      kids = b.children || [];
    const diff = b.size - a.size;
    if (
      !oldKids.length ||
      !kids.length ||
      [...oldKids, ...kids].some((n) => n.isAggregate)
    ) {
      if (diff) changes.push({ path: b.path || b.name, amount: diff });
      return;
    }
    const old = new Map(oldKids.map((n) => [n.path, n]));
    for (const child of kids) {
      const prev = old.get(child.path);
      if (prev) visit(prev, child);
      else
        changes.push({
          path: child.path,
          amount: child.size,
          label: "本次出现",
        });
      old.delete(child.path);
    }
    for (const n of old.values())
      changes.push({ path: n.path, amount: -n.size, label: "本次未见" });
  }
  visit(before, after);
  return changes
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
    .slice(0, 6);
}

export function largestBranch(root: SunburstNode) {
  let node = root;
  for (let depth = 0; depth < 3; depth++) {
    const next: SunburstNode | undefined = node.children
      ?.filter((n) => n.path && n.isDir && !n.isAggregate && n.children?.length)
      .sort((a, b) => b.size - a.size)[0];
    if (!next || next.size < node.size * 0.25) break;
    node = next;
  }
  return node === root ? undefined : node;
}
