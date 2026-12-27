/** Windows 盘根和 UNC 共享根各保留为一段。POSIX 绝对路径中的反斜杠属于文件名。 */
export function splitStoragePath(path: string): { rootPrefix: string; parts: string[]; sep: "/" | "\\" } {
  if (path.startsWith("/")) return { rootPrefix: "/", parts: path.split("/").filter(Boolean), sep: "/" };
  const prefix = path.match(/^[A-Za-z]:/)?.[0].toUpperCase()
    ?? path.match(/^\\\\[^\\/]+[\\/][^\\/]+/)?.[0].replace(/\//g, "\\");
  if (prefix) {
    const parts = path.slice(prefix.length).split(/[\\/]/).filter(Boolean);
    return { rootPrefix: `${prefix}\\`, parts, sep: "\\" };
  }
  return { rootPrefix: "", parts: path.split(/[\\/]/).filter(Boolean), sep: path.includes("\\") ? "\\" : "/" };
}

/** 路径段的展示名：盘符根保留 `C:\`，其余取最后一段。 */
export function storagePathBaseName(path: string): string {
  if (!path) return "";
  const { rootPrefix, parts } = splitStoragePath(path);
  if (parts.length === 0) return rootPrefix || path;
  return parts[parts.length - 1];
}

export function storagePathCrumbs(path: string) {
  const { rootPrefix, parts, sep } = splitStoragePath(path);
  const segments: { path: string; name: string }[] = [];
  if (rootPrefix && rootPrefix !== "/") segments.push({ path: rootPrefix, name: rootPrefix });
  let prefix = rootPrefix;
  for (const name of parts) {
    const current = prefix + name;
    segments.push({ name, path: current });
    prefix = current + sep;
  }
  return { rootPath: rootPrefix || "/", segments, sep };
}

/**
 * 中间省略路径：优先保留开头盘符/首段与末尾目录。
 * 同时支持 `/` 与 `\`。
 */
export function middleTruncatePath(path: string, maxChars = 42): string {
  if (!path || path.length <= maxChars) return path;
  const { rootPrefix, parts, sep } = splitStoragePath(path);
  if (parts.length === 0) return `${path.slice(0, Math.max(1, maxChars - 1))}…`;

  const ellipsis = "…";
  const join = (head: string[], tail: string[]) => {
    const body = [...head, ...(tail.length ? [ellipsis, ...tail] : head.length < parts.length ? [ellipsis] : [])];
    if (rootPrefix === "/") return `/${body.join("/")}`;
    if (rootPrefix) return rootPrefix + body.join(sep);
    return body.join(sep);
  };

  // 尽量保留首段 + 末段，再往中间加
  let headCount = Math.min(1, parts.length);
  let tailCount = Math.min(1, parts.length - headCount);
  let best = join(parts.slice(0, headCount), parts.slice(parts.length - tailCount));

  const fits = (s: string) => s.length <= maxChars;
  if (!fits(best)) {
    // 极窄：只留末段
    const onlyLast = join([], [parts[parts.length - 1]]);
    if (fits(onlyLast)) return onlyLast;
    const last = parts[parts.length - 1];
    const budget = Math.max(4, maxChars - (rootPrefix === "/" ? 1 : rootPrefix.length) - 1);
    return `${rootPrefix === "/" ? "/" : rootPrefix}${ellipsis}${last.slice(-Math.max(1, budget - 1))}`;
  }

  // 在长度允许时多留几段
  while (headCount + tailCount < parts.length) {
    const tryHead = headCount + 1;
    if (tryHead + tailCount <= parts.length) {
      const candidate = join(parts.slice(0, tryHead), parts.slice(parts.length - tailCount));
      if (!fits(candidate)) break;
      headCount = tryHead;
      best = candidate;
      continue;
    }
    break;
  }
  while (headCount + tailCount < parts.length) {
    const tryTail = tailCount + 1;
    if (headCount + tryTail <= parts.length) {
      const candidate = join(parts.slice(0, headCount), parts.slice(parts.length - tryTail));
      if (!fits(candidate)) break;
      tailCount = tryTail;
      best = candidate;
      continue;
    }
    break;
  }
  return best;
}
