import { Input } from "@/react/components/ui/input";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/react/components/ui/table";
import { useQuery } from "@tanstack/react-query";
import { LocalAppIcon } from "./app-icon";
import { useMemo, useState } from "react";
import { api } from "@/api";
import { RadioGroup } from "@/react/components/ui/radio-group";
import { SortableHeader, type SortDirection } from "@/react/components/ui/sortable-header";
import { Badge } from "@/react/components/ui/badge";
import { Notice, Page } from "@/react/components/page";
import { TextCopy } from "@/react/components/text-reader";
import type { localsys } from "@/api";
import { formatBytesSI, formatErr } from "@/utils/format";
import { isLinuxPlatform, isMacPlatform, isWindowsPlatform } from "@/react/lib/platform";

type SortKey = "name" | "appSize" | "dataSize";

const NAME_COLLATOR = new Intl.Collator("zh-Hans-CN", { numeric: true, sensitivity: "base" });

const MAC_SOURCE_OPTS = [
  { value: "all", label: "全部" },
  { value: "app", label: "应用程序" },
  { value: "formula", label: "Formula" },
  { value: "cask", label: "Cask" },
] as const;

const WIN_SOURCE_OPTS = [
  { value: "all", label: "全部" },
  { value: "system", label: "系统安装（64 位）" },
  { value: "system32", label: "系统安装（32 位）" },
  { value: "user", label: "当前用户" },
] as const;

/** Linux 来源按包管理器出现顺序展示；列表数据返回什么就展示什么 */
const LINUX_SOURCE_ORDER = ["app", "dpkg", "rpm", "pacman", "flatpak", "snap"] as const;
const LINUX_SOURCE_LABELS: Record<string, string> = {
  app: "桌面应用",
  dpkg: "dpkg",
  rpm: "RPM",
  pacman: "pacman",
  flatpak: "Flatpak",
  snap: "Snap",
};

const SOURCE_OPTS = isWindowsPlatform() ? WIN_SOURCE_OPTS : MAC_SOURCE_OPTS;

/** 来源标签与筛选选项同源派生，避免双份维护 */
const SOURCE_LABELS: Record<string, string> = Object.fromEntries(
  [...MAC_SOURCE_OPTS, ...WIN_SOURCE_OPTS]
    .filter((opt) => opt.value !== "all")
    .map((opt) => [opt.value, opt.label]),
  // Object.fromEntries 的第二参为 mapFn，这里改用合并写法
);
Object.assign(SOURCE_LABELS, LINUX_SOURCE_LABELS);

function sourceLabel(s: string) {
  return SOURCE_LABELS[s] || s || "—";
}

export function LocalPackagesPage() {
  const [keyword, setKeyword] = useState("");
  const [source, setSource] = useState("all");
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");
  const query = useQuery({
    queryKey: ["local-pkgs"],
    queryFn: () => api.localSysPackages(),
  });
  const showSizes = isMacPlatform();
  const sizesQuery = useQuery({
    queryKey: ["local-pkg-sizes"],
    queryFn: () => api.localSysPackageSizes(),
    enabled: showSizes,
    staleTime: 5 * 60_000,
  });
  const sizeByPath = useMemo(
    () => new Map((sizesQuery.data || []).map((item) => [item.path, item])),
    [sizesQuery.data],
  );

  const renderSize = (item: localsys.Package, key: "appSize" | "dataSize") => {
    if (item.source !== "app") return <span className="text-muted">—</span>;
    const size = sizeByPath.get(item.path);
    if (size) return formatBytesSI(size[key]);
    if (sizesQuery.isFetching) return <span className="text-muted">计算中…</span>;
    return <span className="text-muted">—</span>;
  };

  const counts = useMemo(() => {
    const all = query.data || [];
    const out: Record<string, number> = { all: all.length };
    for (const item of all) {
      if (item.source && item.source !== "all") {
        out[item.source] = (out[item.source] || 0) + 1;
      }
    }
    return out;
  }, [query.data]);

  // Linux 来源随包管理器存在性动态出现，其余平台用固定选项
  const sourceOptions = useMemo(() => {
    if (!isLinuxPlatform()) return SOURCE_OPTS;
    const present = LINUX_SOURCE_ORDER.filter((value) => counts[value] > 0);
    if (present.length === 0) return SOURCE_OPTS;
    return [
      { value: "all", label: "全部" },
      ...present.map((value) => ({ value, label: LINUX_SOURCE_LABELS[value] || value })),
    ];
  }, [counts]);

  const rows = useMemo(() => {
    let list = query.data || [];
    if (source !== "all") {
      list = list.filter((item) => item.source === source);
    }
    const kw = keyword.trim().toLowerCase();
    if (kw) {
      list = list.filter(
        (item) =>
          (item.name || "").toLowerCase().includes(kw) ||
          (item.fileName || "").toLowerCase().includes(kw) ||
          (item.path || "").toLowerCase().includes(kw) ||
          (item.version || "").toLowerCase().includes(kw),
      );
    }
    if (!sortKey) return list;
    const mul = sortDirection === "asc" ? 1 : -1;
    if (sortKey === "name") {
      return [...list].sort((a, b) => mul * NAME_COLLATOR.compare(a.name || "", b.name || ""));
    }
    // 无大小（非应用 / 尚未算完）的行始终排在最后
    return [...list].sort((a, b) => {
      const sa = sizeByPath.get(a.path)?.[sortKey];
      const sb = sizeByPath.get(b.path)?.[sortKey];
      if (sa === undefined) return sb === undefined ? 0 : 1;
      if (sb === undefined) return -1;
      return mul * (sa - sb);
    });
  }, [keyword, query.data, source, sortKey, sortDirection, sizeByPath]);

  function changeSort(next: SortKey) {
    if (sortKey === next) {
      setSortDirection((d) => (d === "asc" ? "desc" : "asc"));
      return;
    }
    setSortKey(next);
    setSortDirection(next === "name" ? "asc" : "desc");
  }

  return (
    <Page
      title="软件列表"
      actions={
        <>
          <RadioGroup
            aria-label="来源"
            value={source}
            onChange={setSource}
            options={sourceOptions.map((item) => {
              const count = counts[item.value];
              return {
                value: item.value,
                label: count > 0 ? `${item.label} (${count})` : item.label,
              };
            })}
          />
          <Input
            className="h-7 rounded-control px-3 text-sm text-ink"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="搜索名称 / 路径…"
          />
        </>
      }
      onRefresh={async () => {
        await Promise.all([query.refetch({ throwOnError: true }), ...(showSizes ? [sizesQuery.refetch({ throwOnError: true })] : [])]);
        return true;
      }}
      refreshing={query.isFetching}
    >
      {query.error ? <Notice text={formatErr(query.error)} /> : null}
      {/* 表格直接铺在内容平面上，吸顶表头用 surface 底遮挡滚动内容 */}
      <div className="surface-float min-h-48 flex-1 overflow-auto">
          <Table>
            <TableHeader className="sticky top-0 z-[1]">
              <TableRow className="h-table-head border-b border-line bg-surface text-xs font-semibold text-muted">
                <TableHead className="w-14 px-3 text-center">序</TableHead>
                <SortableHeader
                  label="名称"
                  sortKey="name"
                  activeKey={sortKey}
                  direction={sortDirection}
                  onSort={changeSort}
                  className="px-3"
                />
                <TableHead className="px-3">版本</TableHead>
                {showSizes ? (
                  <>
                    <SortableHeader
                      label="应用大小"
                      sortKey="appSize"
                      activeKey={sortKey}
                      direction={sortDirection}
                      onSort={changeSort}
                      className="px-3"
                      align="right"
                    />
                    <SortableHeader
                      label="数据大小"
                      sortKey="dataSize"
                      activeKey={sortKey}
                      direction={sortDirection}
                      onSort={changeSort}
                      className="px-3"
                      align="right"
                    />
                  </>
                ) : null}
                <TableHead className="px-3">来源</TableHead>
                <TableHead className="px-3">路径</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow className="h-table-row border-b border-line">
                  <TableCell className="px-3 text-muted" colSpan={showSizes ? 7 : 5}>
                    {query.isLoading
                      ? "正在读取已安装软件…"
                      : keyword.trim() || source !== "all"
                        ? "无匹配软件"
                        : "未找到已安装软件"}
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((item, idx) => (
                  <TableRow
                    key={`${item.source}-${item.name}-${item.path}`}
                    className="h-table-row border-b border-line"
                  >
                    <TableCell className="px-3 text-center font-mono text-muted">
                      {idx + 1}
                    </TableCell>
                    <TableCell className="px-3">
                      <div className="flex items-center gap-2">
                        <LocalAppIcon path={item.path} />
                        <span className="truncate">{item.name}</span>
                        {item.fileName && item.fileName !== item.name ? (
                          <span className="shrink-0 text-xs text-muted">{item.fileName}</span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className="px-3 font-mono">{item.version || "—"}</TableCell>
                    {showSizes ? (
                      <>
                        <TableCell className="whitespace-nowrap px-3 text-right font-mono tabular-nums">
                          {renderSize(item, "appSize")}
                        </TableCell>
                        <TableCell className="whitespace-nowrap px-3 text-right font-mono tabular-nums">
                          {renderSize(item, "dataSize")}
                        </TableCell>
                      </>
                    ) : null}
                    <TableCell className="px-3">
                      <Badge>{sourceLabel(item.source)}</Badge>
                    </TableCell>
                    <TableCell className="max-w-[360px] px-3 font-mono text-muted">
                      <div className="flex min-w-0 items-center gap-1">
                        <span className="min-w-0 truncate" data-tip={item.path || ""} data-tip-overflow="">
                          {item.path || "—"}
                        </span>
                        {item.path ? <TextCopy text={item.path} label={`复制路径（${item.name}）`} /> : null}
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
      </div>
    </Page>
  );
}
