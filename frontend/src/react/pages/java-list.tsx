import { MenuItem } from "@/react/components/ui/action-menu";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/react/components/ui/table";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import { Button } from "@/react/components/ui/button";
import { Checkbox } from "@/react/components/ui/checkbox";
import { Badge } from "@/react/components/ui/badge";
import { useSettings } from "@/react/state/settings";
import { useProgressiveList } from "@/react/lib/use-progressive-list";
import { filterInstances, instanceKey, instancePath, listenPorts, type Instance, type ProcessSample } from "@/utils/componentMonitor";
import { groupJava, type JavaGroup } from "@/utils/javaMonitor";
import { formatBytes } from "@/utils/format";
import { AppMenu, serviceNameColors } from "./host-apps";
import { JavaSubscription } from "./java-subscription";
import { JavaHistory } from "./java-history";

type Line = { id: string; group: JavaGroup; index: number; child?: Instance };
type Props = {
  host: string;
  rows: Instance[];
  history: Map<string, ProcessSample[]>;
  isUnknown: boolean;
  filter: string;
  onInspect: (row: Instance) => void;
  onLogs: (row: Instance) => void;
};

export function JavaList({ host, rows, history, isUnknown, filter, onInspect, onLogs }: Props) {
  const rules = useSettings(state => state.javaSubscriptions).filter((r) => r.host === host);
  const groups = groupJava(rows, rules);
  const colors = serviceNameColors(groups.map((g) => ({ service: g.name })));
  const [scope, setScope] = useState("全部");
  const [expanded, setExpanded] = useState<string[]>([]);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number }>();
  const [editing, setEditing] = useState<JavaGroup>();
  const [charts, setCharts] = useState<Line>();
  const lines: Line[] = [];
  const term = filter.trim().toLowerCase();
  let index = 0;
  for (const group of groups) {
    if (scope === "已订阅" && !group.rule) continue;
    if (scope === "离线" && (isUnknown || group.rows.length)) continue;
    const matches = group.name.toLowerCase().includes(term) ? group.rows : filterInstances(group.rows, term);
    if (term && !matches.length && !group.name.toLowerCase().includes(term)) continue;
    lines.push({ id: group.id, group, index: ++index });
    if (group.rows.length > 1 && (term || expanded.includes(group.id))) {
      for (const child of matches) lines.push({ id: "child:" + instanceKey(child), group, index, child });
    }
  }
  const visible = useProgressiveList(lines, scope + term);
  const target = menu && lines.find((l) => l.id === menu.id);
  const proc = target && (target.child || (target.group.rows.length === 1 ? target.group.rows[0] : undefined));
  function toggle(id: string) {
    setExpanded((old) => old.includes(id) ? old.filter((v) => v !== id) : [...old, id]);
  }
  return <>
    <div className="flex items-center gap-2 pb-3">
      {["全部", "已订阅", "离线"].map((label) =>
        <Button key={label} size="sm" aria-pressed={scope === label} onClick={() => setScope(label)}>{label}</Button>)}
      <span className="ml-2 text-xs text-muted">{groups.length} 个应用 · {rules.length} 个已订阅</span>
    </div>
    <div className="min-h-0 overflow-auto">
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
        <TableBody>
          {visible.map(({ group, id, child, index }) => {
            const count = group.rows.length;
            const isMulti = !child && count > 1;
            const isExpanded = !!term || expanded.includes(group.id);
            const row = child ?? (count === 1 ? group.rows[0] : undefined);
            const items = row ? [row] : group.rows;
            const path = row ? instancePath(row) : "";
            const ports = items.map(listenPorts).filter(Boolean).join(", ");
            const hasMetrics = items.length && items.every((r) => !!r.start);
            const isShort = !child && group.rule && count < group.rule.minimum;
            const state = isUnknown ? "未知" : !count ? "离线" : isShort ? "实例不足" : "运行中";
            return <TableRow key={id} tabIndex={0} aria-haspopup="menu" aria-expanded={menu?.id === id}
              className="h-table-row border-b border-line hover:bg-item-hover aria-expanded:bg-item-selected focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
              onContextMenu={(e) => {
                e.preventDefault();
                e.currentTarget.focus({ preventScroll: true });
                setMenu({ id, x: e.clientX, y: e.clientY });
              }}
              onKeyDown={(e) => {
                if (e.key !== "ContextMenu" && !(e.shiftKey && e.key === "F10")) return;
                e.preventDefault();
                const rect = e.currentTarget.getBoundingClientRect();
                setMenu({ id, x: rect.left + 56, y: rect.bottom });
              }}>
              <TableCell className="px-3 text-xs text-muted">{child ? "" : index}</TableCell>
              <TableCell className="px-3">
                {child ? <span className="pl-7 text-muted">└ PID {child.pid}</span> :
                  <Button variant="row" title={group.name} aria-expanded={isMulti ? isExpanded : undefined}
                    className="flex w-full items-center gap-1.5 text-left font-semibold hover:text-info"
                    onClick={() => isMulti ? toggle(group.id) : setCharts({ group, id, index })}>
                    {isMulti && (isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />)}
                    <span className="size-2 shrink-0 rounded-full" style={{ background: colors.get(group.name) }} />
                    <span className="truncate">{group.name}</span>
                    {isMulti && <span className="shrink-0 text-xs font-normal text-muted">{count} 实例</span>}
                  </Button>}
              </TableCell>
              <TableCell className="px-3 text-right">{row?.pid || "—"}</TableCell>
              <TableCell className="truncate px-3 text-right" title={ports}>{ports || "—"}</TableCell>
              <TableCell className="px-3 text-right">{hasMetrics ? items.reduce((n, r) => n + r.cpu, 0).toFixed(1) + "%" : "—"}</TableCell>
              <TableCell className="px-3 text-right">{hasMetrics ? formatBytes(items.reduce((n, r) => n + r.rss, 0)) : "—"}</TableCell>
              <TableCell className="truncate px-3">{row?.startedAt ? new Date(row.startedAt * 1000).toLocaleString("sv-SE", { hour12: false }) : "—"}</TableCell>
              <TableCell className="truncate px-3" title={path}>{path || "—"}</TableCell>
              <TableCell className="px-3"><Badge variant={state === "运行中" ? "ok" : state === "未知" ? "neutral" : "warn"}>{state}</Badge></TableCell>
              <TableCell className="text-center">{!child && <Checkbox checked={!!group.rule} disabled={!group.key}
                aria-label={"订阅 " + group.name} data-tip={group.key || "缺少稳定的应用标识"}
                onChange={() => setEditing(group)} />}</TableCell>
            </TableRow>;
          })}
        </TableBody>
      </Table>
      {!lines.length && <p role="status" className="py-8 text-center text-sm text-muted">
        {isUnknown ? "当前无法确认应用状态" : term ? "没有匹配的应用" : scope === "离线" ? "没有离线应用" : scope === "已订阅" ? "暂无订阅" : "未发现运行实例"}
      </p>}
    </div>
    {menu && target && <AppMenu target={menu} name={target.group.name} onClose={() => setMenu(undefined)}
      onOpenProcess={proc ? () => onInspect(proc) : undefined}
      onOpenLogs={proc?.start ? () => onLogs(proc) : undefined}
      onOpen={() => setCharts(target)}
      extra={<MenuItem label="订阅设置" disabled={!target.group.key}
        className="block h-9 border-t border-line disabled:opacity-40"
        onClick={() => { setMenu(undefined); setEditing(target.group); }} />} />}
    {editing && <JavaSubscription group={editing} host={host} onClose={() => setEditing(undefined)} />}
    {charts && <JavaHistory group={charts.group} child={charts.child} host={host} history={history} onClose={() => setCharts(undefined)} />}
  </>;
}
