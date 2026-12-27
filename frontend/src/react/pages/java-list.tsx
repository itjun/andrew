import { useTable, type ExpandedState } from "@tanstack/react-table";
import { expandedTableFeatures } from "@/utils/tableFeatures";
import { useQueryClient } from "@tanstack/react-query";
import { chartEngineQuery } from "@/react/lib/chart-query";
import { MenuItem, rowMenu, type MenuPosition } from "@/react/components/ui/action-menu";
import { Table, TableHeader, TableRow, TableHead, VirtualTableBody, TableCell } from "@/react/components/ui/table";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { RadioGroup } from "@/react/components/ui/radio-group";
import { Button, buttonVariants } from "@/react/components/ui/button";
import { Checkbox } from "@/react/components/ui/checkbox";
import { Badge } from "@/react/components/ui/badge";
import { useSettings } from "@/react/state/settings";
import { filterInstances, instanceKey, instancePath, listenPorts, type Instance, type ProcessSample } from "@/utils/componentMonitor";
import { groupJava, type JavaGroup } from "@/utils/javaMonitor";
import { formatBytes } from "@/utils/format";
import { AppMenu, serviceNameColors } from "./host-apps";
import { JavaSubscription } from "./java-subscription";
import { JavaHistory } from "./java-history";

type Line = { id: string; group: JavaGroup; index: number; child?: Instance; children?: Line[] };
type Props = {
  host: string;
  rows: Instance[];
  history: Map<string, ProcessSample[]>;
  isUnknown: boolean;
  filter: string;
  onInspect: (row: Instance) => void;
  onLogs: (row: Instance) => void;
  onMenuTrigger?: (row: HTMLTableRowElement) => void;
  onCloseAutoFocus?: (event: Event) => void;
};

export function JavaList({ host, rows, history, isUnknown, filter, onInspect, onLogs, onMenuTrigger, onCloseAutoFocus }: Props) {
  const client = useQueryClient();
  const javaSubscriptions = useSettings(state => state.javaSubscriptions);
  const rules = useMemo(() => javaSubscriptions.filter((r) => r.host === host), [host, javaSubscriptions]);
  const groups = useMemo(() => groupJava(rows, rules), [rows, rules]);
  const colors = useMemo(() => serviceNameColors(groups.map((g) => ({ service: g.name }))), [groups]);
  const [scope, setScope] = useState("全部");
  const [expanded, setExpanded] = useState<ExpandedState>({});
  const [menu, setMenu] = useState<MenuPosition & { id: string; row: HTMLTableRowElement }>();
  const [editing, setEditing] = useState<JavaGroup>();
  const [charts, setCharts] = useState<Line>();
  const term = filter.trim().toLowerCase();
  const data = useMemo(() => {
    const lines: Line[] = [];
    for (const group of groups) {
      if (scope === "已订阅" && !group.rule) continue;
      if (scope === "离线" && (isUnknown || group.rows.length)) continue;
      const isMatch = group.name.toLowerCase().includes(term);
      const matches = isMatch ? group.rows : filterInstances(group.rows, term);
      if (!isMatch && !matches.length) continue;
      const index = lines.length + 1;
      const children = group.rows.length > 1
        ? matches.map((child) => ({ id: "child:" + instanceKey(child), group, index, child }))
        : undefined;
      lines.push({ id: group.id, group, index, children });
    }
    return lines;
  }, [scope, term, groups, isUnknown]);
  const table = useTable({
    features: expandedTableFeatures, columns: [], data,
    getRowId: (line) => line.id, getSubRows: (line) => line.children,
    state: { expanded: term ? true : expanded }, onExpandedChange: setExpanded, autoResetExpanded: false,
  });
  const lines = table.getRowModel().rows;
  const target = menu && lines.find((line) => line.id === menu.id)?.original;
  const proc = target && (target.child || (target.group.rows.length === 1 ? target.group.rows[0] : undefined));
  return <>
    <div className="flex items-center gap-2 pb-3">
      <RadioGroup variant="plain" aria-label="Java 应用筛选" className="flex gap-2" value={scope} onChange={setScope}
        options={["全部", "已订阅", "离线"].map(label => ({ value: label, label }))}
        itemClassName={buttonVariants({ size: "sm", className: "aria-checked:bg-item-selected aria-checked:font-semibold aria-checked:text-item-selected-text aria-checked:hover:bg-item-selected" })} />
      <span className="ml-2 text-xs text-muted">{groups.length} 个应用，{rules.length} 个已订阅</span>
    </div>
    <div data-table-viewport="" className="min-h-0 overflow-auto">
      <Table className="min-w-[1020px] table-fixed tabular-nums">
        <colgroup>
          <col className="w-10" /><col className="w-[21%]" /><col className="w-20" /><col className="w-24" />
          <col className="w-20" /><col className="w-24" /><col className="w-44" /><col /><col className="w-24" /><col className="w-16" />
        </colgroup>
        <TableHeader className="sticky top-0 z-[1] bg-surface text-xs text-muted">
          <TableRow className="h-table-head border-b border-line">
            {["序", "应用名称", "PID", "端口", "CPU", "内存", "启动时间", "路径", "状态", "订阅"].map((name, i) =>
              <TableHead key={name} className={`px-3 font-semibold ${i >= 2 && i <= 5 ? "text-right" : i === 9 ? "text-center" : ""}`}>{name}</TableHead>)}
          </TableRow>
        </TableHeader>
        <VirtualTableBody rows={lines} colSpan={10} focusableRows="all">
          {(item, _, measure) => {
            const { group, id, child, index } = item.original;
            const count = group.rows.length;
            const isMulti = item.getCanExpand();
            const isExpanded = item.getIsExpanded();
            const row = child ?? (count === 1 ? group.rows[0] : undefined);
            const items = row ? [row] : group.rows;
            const path = row ? instancePath(row) : "";
            const ports = items.map(listenPorts).filter(Boolean).join(", ");
            const hasMetrics = items.length && items.every((r) => !!r.start);
            const isShort = !child && group.rule && count < group.rule.minimum;
            const state = isUnknown ? "未知" : !count ? "离线" : isShort ? "实例不足" : "运行中";
            return <TableRow {...measure} key={id} aria-expanded={menu?.id === id}
              className="h-table-row border-b border-line hover:bg-item-hover aria-expanded:bg-item-selected focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
              {...rowMenu((position, row) => setMenu({ id, row, ...position }))}>
              <TableCell className="px-3 text-xs text-muted">{child ? "" : index}</TableCell>
              <TableCell className="px-3">
                {child ? <span className="pl-7 text-muted">└ PID {child.pid}</span> :
                  <Button variant="row" aria-expanded={isMulti ? isExpanded : undefined}
                    className="flex w-full items-center gap-1.5 text-left font-semibold hover:text-info"
                    onPointerDown={event => { if (!isMulti && event.button === 0) void client.prefetchQuery(chartEngineQuery); }}
                    onClick={() => isMulti ? item.toggleExpanded() : setCharts({ group, id, index })}>
                    {isMulti && (isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />)}
                    <span className="size-2 shrink-0 rounded-full" style={{ background: colors.get(group.name) }} />
                    <span className="truncate" data-tip={group.name} data-tip-overflow>{group.name}</span>
                    {isMulti && <span className="shrink-0 text-xs font-normal text-muted">{count} 实例</span>}
                  </Button>}
              </TableCell>
              <TableCell className="px-3 text-right">{row?.pid || "—"}</TableCell>
              <TableCell className="truncate px-3 text-right" data-tip-overflow data-tip={ports}>{ports || "—"}</TableCell>
              <TableCell className="px-3 text-right">{hasMetrics ? items.reduce((n, r) => n + r.cpu, 0).toFixed(1) + "%" : "—"}</TableCell>
              <TableCell className="px-3 text-right">{hasMetrics ? formatBytes(items.reduce((n, r) => n + r.rss, 0)) : "—"}</TableCell>
              <TableCell className="truncate px-3">{row?.startedAt ? new Date(row.startedAt * 1000).toLocaleString("sv-SE", { hour12: false }) : "—"}</TableCell>
              <TableCell className="truncate px-3" data-tip-overflow data-tip={path}>{path || "—"}</TableCell>
              <TableCell className="px-3"><Badge variant={state === "运行中" ? "ok" : state === "未知" ? "neutral" : "warn"}>{state}</Badge></TableCell>
              <TableCell className="text-center">{!child && <Checkbox checked={!!group.rule} disabled={!group.key}
                aria-label={"订阅 " + group.name} data-tip={group.key || "缺少稳定的应用标识"}
                onChange={() => setEditing(group)} />}</TableCell>
            </TableRow>;
          }}
        </VirtualTableBody>
      </Table>
      {!lines.length && <p role="status" className="py-8 text-center text-sm text-muted">
        {isUnknown ? "当前无法确认应用状态" : term ? "没有匹配的应用" : scope === "离线" ? "没有离线应用" : scope === "已订阅" ? "暂无订阅" : "未发现运行实例"}
      </p>}
    </div>
    {menu && target && <AppMenu target={menu} name={target.group.name} onClose={() => setMenu(undefined)}
      onOpenProcess={proc ? () => { onMenuTrigger?.(menu.row); onInspect(proc); } : undefined}
      onOpenLogs={proc?.start ? () => { onMenuTrigger?.(menu.row); onLogs(proc); } : undefined}
      onOpen={() => { onMenuTrigger?.(menu.row); setCharts(target); }}
      extra={<MenuItem label="订阅设置" disabled={!target.group.key}
        className="block h-9 border-t border-line disabled:opacity-40"
        onClick={() => { onMenuTrigger?.(menu.row); setMenu(undefined); setEditing(target.group); }} />} />}
    {editing && <JavaSubscription group={editing} host={host} onCloseAutoFocus={onCloseAutoFocus} onClose={() => setEditing(undefined)} />}
    {charts && <JavaHistory group={charts.group} child={charts.child} host={host} history={history}
      onCloseAutoFocus={onCloseAutoFocus} onClose={() => setCharts(undefined)} />}
  </>;
}
