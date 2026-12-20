import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/react/components/ui/table";
import { Input } from "@/react/components/ui/input";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import { api } from "@/api";
import type { monitor } from "@/api";
import { Button } from "@/react/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/react/components/ui/dialog";
import { FlashNotices, Notice, Page } from "@/react/components/page";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { copyText } from "@/utils/clipboard";
import { formatErr } from "@/utils/format";

type AptPackage = monitor.AptPackage;
type SortKey = "name" | "version" | "depends" | "dependedBy";

function SimpleRows({
  headers,
  rows,
}: {
  headers: { key: string; label: string }[];
  rows: { id: string; cells: ReactNode[] }[];
}) {
  const colCount = headers.length + 1;
  return (
    <div className="surface-float min-h-48 flex-1 overflow-auto">
      <Table>
        <TableHeader className="sticky top-0 z-[1] bg-surface text-xs font-semibold text-muted">
          <TableRow className="h-table-head border-b border-line">
            <TableHead className="w-12 px-2 text-center font-semibold">序</TableHead>
            {headers.map((header) => (
              <TableHead key={header.key} className="whitespace-nowrap px-3 font-semibold">
                {header.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow className="h-table-row">
              <TableCell className="px-3 text-muted" colSpan={colCount}>
                暂无数据
              </TableCell>
            </TableRow>
          ) : (
            rows.map((row, rowIndex) => (
              <TableRow key={row.id} className="h-table-row border-b border-line">
                <TableCell className="px-2 text-center font-mono text-xs tabular-nums text-muted">
                  {rowIndex + 1}
                </TableCell>
                {row.cells.map((cell, index) => (
                  <TableCell key={index} className="max-w-[360px] truncate px-3">
                    {cell}
                  </TableCell>
                ))}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}

function buildReverseIndex(pkgs: AptPackage[]) {
  const counts = new Map<string, number>();
  const lists = new Map<string, string[]>();
  if (!pkgs.length) return { counts, lists };
  const names = new Set(pkgs.map((p) => p.name));
  for (const pkg of pkgs) {
    for (const dep of pkg.depList ?? []) {
      if (!names.has(dep)) continue;
      counts.set(dep, (counts.get(dep) ?? 0) + 1);
      const arr = lists.get(dep) ?? [];
      arr.push(pkg.name);
      lists.set(dep, arr);
    }
  }
  return { counts, lists };
}

function pkgDependedBy(
  pkg: AptPackage,
  reverse: ReturnType<typeof buildReverseIndex>,
): number {
  if (pkg.dependedBy != null && pkg.dependedBy > 0) return pkg.dependedBy;
  const n = reverse.counts.get(pkg.name);
  if (n != null) return n;
  return pkg.dependedBy ?? 0;
}

function pkgRDeps(
  pkg: AptPackage,
  reverse: ReturnType<typeof buildReverseIndex>,
): string[] {
  if (pkg.rDepList?.length) return [...pkg.rDepList];
  return [...(reverse.lists.get(pkg.name) ?? [])];
}

export function PackagesPage({ host }: { host: string }) {
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const copyFlash = useFlashMessage();

  const [depOpen, setDepOpen] = useState(false);
  const [depLoading, setDepLoading] = useState(false);
  const [depError, setDepError] = useState("");
  const [depPkg, setDepPkg] = useState<AptPackage | null>(null);
  const [deps, setDeps] = useState<string[]>([]);
  const [rdeps, setRdeps] = useState<string[]>([]);

  const query = useQuery({
    queryKey: ["pkgs", host],
    queryFn: () => api.collectPackages(host),
  });

  const list = query.data || [];
  const reverse = useMemo(() => buildReverseIndex(list), [list]);

  const keyword = filter.trim().toLowerCase();
  const rows = useMemo(() => {
    let filtered = list;
    if (keyword) {
      filtered = list.filter(
        (p) =>
          p.name.toLowerCase().includes(keyword) ||
          (p.version || "").toLowerCase().includes(keyword),
      );
    }
    const dir = sortDir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (sortKey === "depends") {
        return dir * ((a.depends || 0) - (b.depends || 0));
      }
      if (sortKey === "dependedBy") {
        return dir * (pkgDependedBy(a, reverse) - pkgDependedBy(b, reverse));
      }
      if (sortKey === "version") {
        return dir * (a.version || "").localeCompare(b.version || "");
      }
      return dir * a.name.localeCompare(b.name);
    });
  }, [list, keyword, sortKey, sortDir, reverse]);

  const stats = useMemo(() => {
    if (!list.length) return null;
    let maxDeps = 0;
    let sum = 0;
    for (const p of list) {
      if (p.depends > maxDeps) maxDeps = p.depends;
      sum += p.depends;
    }
    return {
      total: list.length,
      maxDeps,
      avgDeps: Math.round((sum / list.length) * 10) / 10,
    };
  }, [list]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
      return;
    }
    setSortKey(key);
    setSortDir(key === "name" || key === "version" ? "asc" : "desc");
  }

  function cacheDepList(name: string, nextDeps: string[]) {
    if (!list.length || !nextDeps.length) return;
    const idx = list.findIndex((p) => p.name === name);
    if (idx < 0) return;
    const next = [...list];
    next[idx] = { ...next[idx]!, depList: nextDeps, depends: nextDeps.length };
    queryClient.setQueryData(["pkgs", host], next);
  }

  async function openDepDialog(pkg: AptPackage) {
    setDepPkg(pkg);
    setDepError("");
    copyFlash.clear();
    setDeps(pkg.depList?.length ? [...pkg.depList] : []);
    setRdeps(pkgRDeps(pkg, reverse));
    setDepOpen(true);

    const needFetchDeps = !(pkg.depList?.length) && (pkg.depends || 0) > 0;
    if (!needFetchDeps) return;

    setDepLoading(true);
    try {
      const fetched = (await api.collectPackageDepends(host, pkg.name)) || [];
      setDeps(fetched);
      cacheDepList(pkg.name, fetched);
      setRdeps(pkgRDeps({ ...pkg, depList: fetched, depends: fetched.length }, reverse));
    } catch (e) {
      setDepError(formatErr(e));
    } finally {
      setDepLoading(false);
    }
  }

  async function copyList(items: string[], label: string) {
    if (!items.length) return;
    try {
      await copyText(items.join("\n"));
      copyFlash.showToast(`已复制${label}`);
    } catch {
      copyFlash.showError(`复制${label}失败`);
    }
  }

  const depCountShown = deps.length || depPkg?.depends || 0;
  const rDepCountShown = rdeps.length || (depPkg ? pkgDependedBy(depPkg, reverse) : 0);

  return (
    <Page
      title="软件包"
      actions={
        <>
          <Input
            className="h-8 rounded-control px-3 text-ink"
            value={filter}
            placeholder="搜索包名/版本..."
            onChange={(e) => setFilter(e.target.value)}
          />
          <Button
            aria-pressed={sortKey === "name"}
            onClick={() => toggleSort("name")}
          >
            按名{sortKey === "name" ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
          </Button>
          <Button
            aria-pressed={sortKey === "depends"}
            onClick={() => toggleSort("depends")}
          >
            按依赖数{sortKey === "depends" ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
          </Button>
        </>
      }
      onRefresh={async () => { await query.refetch({ throwOnError: true }); return true; }}
      refreshing={query.isFetching}
    >
      {stats ? (
        <p className="m-0 text-xs text-muted">
          共 {stats.total} 个 · 平均依赖 {stats.avgDeps} · 最多 {stats.maxDeps} 依赖
        </p>
      ) : null}
      {query.error ? <Notice text={formatErr(query.error)} /> : null}
      {list.length ? (
        <SimpleRows
          headers={[
            { key: "name", label: "包名" },
            { key: "ver", label: "版本" },
            { key: "deps", label: "依赖数" },
            { key: "rdeps", label: "被依赖" },
          ]}
          rows={rows.map((item) => {
            const depN = item.depends ?? item.depList?.length ?? 0;
            const rdepN = pkgDependedBy(item, reverse);
            return {
              id: item.name,
              cells: [
                item.name,
                <span key="v" className="font-mono text-muted">
                  {item.version || "—"}
                </span>,
                depN > 0 ? (
                  <Button variant="link"
                    key="d"
                    type="button"
                    className="text-accent underline-offset-2 hover:underline"
                    data-tip="查看依赖的包"
                    onClick={() => void openDepDialog(item)}
                  >
                    {depN}
                  </Button>
                ) : (
                  ""
                ),
                rdepN > 0 ? (
                  <Button variant="link"
                    key="r"
                    type="button"
                    className="text-accent underline-offset-2 hover:underline"
                    data-tip="查看被哪些包依赖"
                    onClick={() => void openDepDialog(item)}
                  >
                    {rdepN}
                  </Button>
                ) : (
                  ""
                ),
              ],
            };
          })}
        />
      ) : null}

      <Dialog open={depOpen} onOpenChange={(v) => !v && setDepOpen(false)}>
        <DialogContent className="w-[min(560px,calc(100%-32px))]">
          <DialogTitle>
            {depPkg ? `${depPkg.name} 依赖关系` : "依赖关系"}
          </DialogTitle>
          <DialogDescription>
            版本 {depPkg?.version || "—"} · 依赖数 {depCountShown} · 被依赖数{" "}
            {rDepCountShown}
          </DialogDescription>
          {depError ? <Notice text={depError} /> : null}
          <FlashNotices flash={copyFlash} />
          {depLoading ? (
            <p className="mt-3 text-sm text-muted">加载依赖中…</p>
          ) : (
            <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">这个包装了谁</span>
                  {deps.length ? (
                    <Button
                      size="sm"
                      onClick={() => void copyList(deps, "依赖列表")}
                    >
                      复制
                    </Button>
                  ) : null}
                </div>
                <div className="max-h-56 overflow-auto rounded-control bg-raised p-2 font-mono text-xs">
                  {deps.length
                    ? deps.map((d) => <div key={`d-${d}`}>{d}</div>)
                    : "无"}
                </div>
              </div>
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">谁装了这个包</span>
                  {rdeps.length ? (
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => void copyList(rdeps, "被依赖列表")}
                    >
                      复制
                    </Button>
                  ) : null}
                </div>
                <div className="max-h-56 overflow-auto rounded-control bg-raised p-2 font-mono text-xs">
                  {rdeps.length
                    ? rdeps.map((d) => <div key={`r-${d}`}>{d}</div>)
                    : "无"}
                </div>
              </div>
            </div>
          )}
          {!depLoading && !depError && !deps.length && !rdeps.length ? (
            <p className="mt-2 text-sm text-muted">无直接依赖关系</p>
          ) : null}
          <DialogFooter>
            <Button onClick={() => setDepOpen(false)}>关闭</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  );
}
