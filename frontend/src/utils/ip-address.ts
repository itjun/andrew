/** 去掉括号说明和 CIDR，只保留可复制的地址本身。 */
export function pureIp(raw: string): string {
  if (!raw) return "";
  const noParen = raw.split(/[（(]/, 1)[0].trim();
  return noParen.split("/")[0].trim();
}
