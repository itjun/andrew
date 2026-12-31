import type { HostQueryTarget } from "@/react/lib/host-queries";
import { sortFn_basic, useTable } from "@tanstack/react-table";
import { SimpleRows } from "@/react/components/data-table";
import { sortedTableFeatures } from "@/utils/tableFeatures";
import { Input } from "@/react/components/ui/input";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import { api } from "@/api";
import type { monitor } from "@/api";
import { AptSourcesPage } from "@/react/components/apt-sources-page";
import { TextViewTabs } from "@/react/components/text-reader";
import { Button } from "@/react/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/react/components/ui/dialog";
import { Notice, Page } from "@/react/components/page";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { copyWithFeedback } from "@/react/lib/use-copy-feedback";
import { formatErr } from "@/utils/format";

type AptPackage = monitor.AptPackage;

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

const SOFTWARE_VIEWS = [
  { key: "packages", label: "已装软件包" },
  { key: "apt", label: "软件源" },
] as const;
type SoftwareView = (typeof SOFTWARE_VIEWS)[number]["key"];

export function PackagesPage(target: HostQueryTarget) {
  const [view, setView] = useState<SoftwareView>("packages");
  const switcher = (
    <div className="mr-auto">
      <TextViewTabs label="软件视图" items={SOFTWARE_VIEWS} value={view} onChange={setView} />
    </div>
  );
  if (view === "apt") {
    return <AptSourcesPage target={target} title="软件" toolbar={switcher} />;
  }
  return <HostPackagesPage {...target} toolbar={switcher} />;
}

function HostPackagesPage({ host, connectionId, toolbar }: HostQueryTarget & { toolbar?: ReactNode }) {
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState("");
  const copyFlash = useFlashMessage();

  const [depOpen, setDepOpen] = useState(false);
  const [depPkg, setDepPkg] = useState<AptPackage | null>(null);

  const query = useQuery({
    queryKey: ["pkgs", host, connectionId],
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
    return filtered;
  }, [list, keyword]);

  const table = useTable({
    features: sortedTableFeatures, data: rows, getRowId: (item) => item.name,
    enableMultiSort: false, enableSortingRemoval: false,
    initialState: { sorting: [{ id: "name", desc: false }] },
    columns: [
      { id: "name", accessorFn: (item) => item.name, sortDescFirst: false, sortFn: (a, b) => a.original.name.localeCompare(b.original.name) },
      { id: "depends", accessorFn: (item) => item.depends || 0, sortDescFirst: true, sortFn: sortFn_basic },
    ],
  });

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

  // 旧版本有时只返回依赖数。补查按包名和版本隔离，合入最新列表，保留其他包已补齐的反向索引。
  const dependency = useQuery({
    queryKey: ["package-depends", host, connectionId, depPkg?.name, depPkg?.version],
    enabled: depOpen && !!depPkg && !depPkg.depList?.length && depPkg.depends > 0,
    gcTime: 0, retry: false, refetchOnWindowFocus: false,
    queryFn: async () => {
      const { name, version } = depPkg!;
      const fetched = await api.collectPackageDepends(host, name);
      queryClient.setQueryData<AptPackage[]>(["pkgs", host, connectionId], current => {
        if (!current) return;
        const index = current.findIndex(pkg => pkg.name === name && pkg.version === version);
        if (index < 0 || current[index]!.depList?.length) return;
        const next = current.slice();
        next[index] = { ...current[index]!, depList: fetched, depends: fetched.length };
        return next;
      });
      return fetched;
    },
  });
  const deps = depPkg?.depList?.length ? depPkg.depList : dependency.data ?? [];
  const rdeps = depPkg ? pkgRDeps(depPkg, reverse) : [];

  function openDepDialog(pkg: AptPackage) {
    copyFlash.clear();
    setDepPkg(pkg);
    setDepOpen(true);
  }

  function copyList(items: string[], label: string) {
    if (!items.length) return;
    return copyWithFeedback(items.join("\n"), copyFlash, `已复制${label}`, () => `复制${label}失败`);
  }

  const depCountShown = dependency.data?.length ?? (deps.length || depPkg?.depends || 0);
  const rDepCountShown = rdeps.length || (depPkg ? pkgDependedBy(depPkg, reverse) : 0);

  return (
    <Page
      title="软件"
      toolbar={toolbar}
      actions={
        <>
          <Input
            className="h-8 rounded-control px-3 text-ink"
            value={filter}
            placeholder="搜索包名/版本..."
            onChange={(e) => setFilter(e.target.value)}
          />
          {table.getAllLeafColumns().map((column) => {
            const direction = column.getIsSorted();
            return (
              <Button key={column.id} aria-pressed={!!direction} onClick={column.getToggleSortingHandler()}>
                {column.id === "name" ? "按名" : "按依赖数"}{direction && (direction === "asc" ? " ↑" : " ↓")}
              </Button>
            );
          })}
        </>
      }
      onRefresh={async () => { await query.refetch({ throwOnError: true }); return true; }}
      refreshing={query.isFetching}
    >
      {stats ? (
        <p className="m-0 text-xs text-muted">
          共 {stats.total} 个，平均依赖 {stats.avgDeps}，最多 {stats.maxDeps} 依赖
        </p>
      ) : null}
      {query.error ? <Notice text={formatErr(query.error)} /> : null}
      {list.length ? (
        <SimpleRows indexed headNoWrap
          headers={[
            { key: "name", label: "包名" },
            { key: "ver", label: "版本" },
            { key: "deps", label: "依赖数" },
            { key: "rdeps", label: "被依赖" },
          ]}
          rows={table.getRowModel().rows.map(({ original: item }) => {
            const depN = item.depends ?? item.depList?.length ?? 0;
            const rdepN = pkgDependedBy(item, reverse);
            return {
              id: item.name,
              isFocusable: depN > 0 || rdepN > 0,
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
                    onClick={() => openDepDialog(item)}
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
                    onClick={() => openDepDialog(item)}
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
            版本 {depPkg?.version || "—"}，依赖数 {depCountShown}，被依赖数{" "}
            {rDepCountShown}
          </DialogDescription>
          {dependency.error ? <Notice text={formatErr(dependency.error)} /> : null}
          {dependency.isLoading ? (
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
          {!dependency.isLoading && !dependency.error && !deps.length && !rdeps.length ? (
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
