import { z } from "zod";
import { shallow } from "zustand/vanilla/shallow";
import type { groups } from "@/api";

export const groupNameSchema = z.string().trim().min(1, "分组名称不能为空")
  .regex(/^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/, "只允许英文字母、数字和短横线，例如 cdcp-main 或 01-cdcp-main");

// 分组 ID 随名称迁移。核对前后两份列表，不能只凭新名称认领另一个分组。
export function verifyGroupRename(before: groups.Group[], after: groups.Group[], id: string, name: string) {
  const original = before.find(group => group.id === id);
  const current = after.find(group => group.id === id);
  const target = after.find(group => group.id === name);
  const matches = (group?: groups.Group) => original && group && group.parentId === original.parentId
    && group.order === original.order && shallow(group.hosts ?? [], original.hosts ?? []);
  const isTaken = (list: groups.Group[]) => list.some(group =>
    group.id !== id && (group.id === name || group.name === name));
  if (current && current.name === original?.name && matches(current)) {
    return isTaken(after) ? "taken" : "unchanged";
  }
  if ((id === name || !current) && target?.name === name && matches(target) && !isTaken(before)) return "renamed";
  throw new Error("分组信息已变化，请刷新列表后核对");
}
