import { Input } from "@/react/components/ui/input";
import { Select } from "@/react/components/ui/select";

const counts = [100, 500, 1000, 2000];
const hostOptions = counts.map((value) => ({ value, label: `${value} 行` }));
const appOptions = counts.map((value) => ({ value, label: `最近 ${value} 行` }));

/** 只共用输入和可选行数。应用日志按整条记录筛选，保留多行异常栈。 */
export function LogFilters({ lines, setLines, search, setSearch, isApp = false }: {
  lines: number;
  setLines: (value: number) => void;
  search: string;
  setSearch: (value: string) => void;
  isApp?: boolean;
}) {
  const label = isApp ? "过滤当前日志" : "搜索过滤";
  return <>
    <Select<number> aria-label={isApp ? "日志行数" : "行数"} value={lines} onChange={setLines}
      options={isApp ? appOptions : hostOptions} />
    <Input
      className={isApp
        ? "h-8 min-w-0 flex-1 rounded-control px-3 text-sm text-ink"
        : "h-8 w-50 min-w-0 max-w-full rounded-control px-3 text-ink in-[.file-workspace-page]:w-40"}
      aria-label={label} placeholder={label} value={search}
      onChange={(event) => setSearch(event.target.value)}
    />
  </>;
}
