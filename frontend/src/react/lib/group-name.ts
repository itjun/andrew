import { z } from "zod";

export const groupNameSchema = z.string().trim().min(1, "分组名称不能为空")
  .regex(/^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/, "只允许英文字母、数字和短横线，例如 cdcp-main 或 01-cdcp-main");
