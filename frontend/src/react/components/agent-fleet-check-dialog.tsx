import { Table, TableHeader, TableRow, TableHead, VirtualTableBody, TableCell } from "@/react/components/ui/table";
import { useTable } from "@tanstack/react-table";
import { selectableTableFeatures } from "@/utils/tableFeatures";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type agentcli } from "@/api";
import { Button } from "@/react/components/ui/button";
import { Checkbox } from "@/react/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/react/components/ui/dialog";
import { confirmAgentUninstall, startAgentRepair, useAgentInstall } from "@/react/state/agent-install";
import { agentRepairFor, checkAgentFleet } from "@/utils/agentFleetCheck";
import { formatErr } from "@/utils/format";

type CheckRow = { host: string; report?: agentcli.CheckReport; error?: string };

/** 只有确认装没装的主机才能勾选，否则安装和卸载都无从下手。 */
function isSelectable(row?: CheckRow) {
  return row?.report?.binaryState === "missing" || row?.report?.binaryState === "installed";
}

export function AgentFleetCheckDialog({ hosts, latestVersion, onClose }: {
  hosts: string[];
  latestVersion: string;
  onClose: () => void;
}) {
  const [targets] = useState(() => [...new Set(hosts)]);
  const [data] = useState(() => targets.map(host => ({ host })));
  const [checks, setChecks] = useState(() => new Map<string, CheckRow>());
  const [isChecking, setIsChecking] = useState(true);
  const [focus, setFocus] = useState(-1);
  const generation = useRef(0);
  const frame = useRef(0);
  const installTask = useAgentInstall();
  const targetVersion = latestVersion.trim().replace(/^v/, "");
  const table = useTable({
    features: selectableTableFeatures, data, columns: [],
    getRowId: row => row.host,
    enableRowSelection: row => isSelectable(checks.get(row.id)),
  });
  const rows = table.getCoreRowModel().rows;

  function runCheck() {
    const current = ++generation.current;
    const results = new Map<string, CheckRow>();
    let upgrades: string[] = [];
    table.resetRowSelection();
    setFocus(-1);
    setChecks(new Map());
    setIsChecking(true);
    // 同一帧完成的结果一起发布。只新增本次需要升级的勾选，不能覆盖用户已做的选择。
    function publish() {
      frame.current = 0;
      if (generation.current !== current) return;
      setChecks(new Map(results));
      if (upgrades.length) {
        const added = Object.fromEntries(upgrades.map(host => [host, true] as const));
        table.setRowSelection(previous => ({ ...previous, ...added }));
        upgrades = [];
      }
    }
    void checkAgentFleet(targets, host => api.checkAgent(host), (host, result) => {
      results.set(host, "report" in result ? { host, report: result.report } : { host, error: formatErr(result.error) });
      if ("report" in result && agentRepairFor(result.report, latestVersion) === "upgrade") upgrades.push(host);
      if (!frame.current) frame.current = requestAnimationFrame(publish);
    }, () => generation.current !== current).then(() => {
      if (generation.current !== current) return;
      cancelAnimationFrame(frame.current);
      publish();
      setIsChecking(false);
    });
  }

  useEffect(() => {
    runCheck();
    return () => { generation.current++; cancelAnimationFrame(frame.current); };
  }, []);

  const checked = checks.size;
  const { upgradable, missing, needsReview, selectable } = useMemo(() => {
    let upgradable = 0, missing = 0, needsReview = 0;
    const selectable: number[] = [];
    targets.forEach((host, index) => {
      const row = checks.get(host);
      if (!row) return;
      if (isSelectable(row)) selectable.push(index);
      if (row.report?.binaryState === "missing") missing++;
      else if (row.report && agentRepairFor(row.report, latestVersion) === "upgrade") upgradable++;
      else if (row.error || !row.report?.ok) needsReview++;
    });
    return { upgradable, missing, needsReview, selectable };
  }, [targets, checks, latestVersion]);

  // 保留首尾和焦点前后可选行。连续 Tab 和 Shift+Tab 由浏览器处理，不必等滚动事件。
  const position = selectable.indexOf(focus);
  const keepMounted = selectable.length ? [selectable[0], selectable[selectable.length - 1],
    ...selectable.slice(Math.max(0, position - 1), position + 2)] : [];
  const selectedRows = table.getSelectedRowModel().rows.map(item => checks.get(item.id)!).filter(isSelectable);
  const installTargets = selectedRows.map(row => ({
    host: row.host, action: row.report?.binaryState === "missing" ? "install" as const : "upgrade" as const,
  }));
  const uninstallHosts = selectedRows.filter(row => row.report?.binaryState === "installed").map(row => row.host);
  const isBusy = isChecking || installTask.phase === "running";

  return (
    <Dialog open onOpenChange={isOpen => { if (!isOpen) onClose(); }}>
      <DialogContent className="w-[min(960px,calc(100vw-32px))]">
        <DialogTitle>检查 Agent</DialogTitle>
        <DialogDescription className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
          <span>{isChecking ? `正在检查 ${checked} / ${targets.length} 台主机…`
            : `检查完成：${upgradable} 台需要处理${needsReview ? `，${needsReview} 台需查看` : ""}${missing ? `，${missing} 台未安装（不监控）` : ""}。`}</span>
          <span>最新版本 <strong className="font-semibold text-ink">{targetVersion ? `v${targetVersion}` : "暂不可用"}</strong></span>
          <span>已选 <strong className="font-semibold text-ink tabular-nums">{selectedRows.length}</strong> 台</span>
        </DialogDescription>
        <div data-table-viewport="" className="mt-4 max-h-[min(60vh,560px)] overflow-auto overscroll-contain">
          <Table className="min-w-[680px] table-fixed text-[13px] leading-[1.5] [&_:is(th,td)]:border-b [&_:is(th,td)]:border-line [&_:is(th,td)]:px-3 [&_:is(th,td)]:py-2.5 [&_:is(th,td)]:text-left [&_:is(th,td)]:align-top [&_:is(th,td)]:wrap-anywhere" aria-label="Agent 检查结果">
            <TableHeader className="sticky top-0 z-1 bg-surface text-[12px] text-muted [&_th]:font-semibold"><TableRow>
              <TableHead scope="col" className="w-10">
                <Checkbox aria-label="全选" disabled={!selectable.length}
                  checked={selectable.length > 0 && selectedRows.length === selectable.length}
                  indeterminate={selectedRows.length > 0 && selectedRows.length < selectable.length}
                  onChange={isChecked => table.toggleAllRowsSelected(isChecked)} />
              </TableHead>
              <TableHead scope="col" className="w-[24%]">主机</TableHead><TableHead scope="col" className="w-[14%]">状态</TableHead><TableHead scope="col" className="w-[22%]">版本检查</TableHead><TableHead scope="col">未通过的检查</TableHead>
            </TableRow></TableHeader>
            <VirtualTableBody rows={rows} colSpan={5} anchorTo="end" keepMounted={keepMounted}>{(item, index, measure) => {
              const row: CheckRow = checks.get(item.id) ?? item.original;
              const repair = row.report ? agentRepairFor(row.report, latestVersion) : "none";
              const label = row.error ? "检查失败" : !row.report ? "检查中…" : repair === "install" ? "未安装"
                : repair === "upgrade" ? "需要处理"
                  : row.report.ok ? "正常" : "需查看";
              const isMissing = row.report?.binaryState === "missing";
              const failures = isMissing ? [] : row.report?.items?.filter(item => !item.ok) || [];
              const versionCheck = row.report?.items?.find(item => item.key === "version");
              const currentVersion = row.report?.agentVersion?.trim().replace(/^v/, "");
              const isVersionWarning = !!row.error || (!!row.report && !isMissing && (!currentVersion || versionCheck?.ok === false));
              return <TableRow key={row.host} {...measure}>
                <TableCell>
                  <Checkbox aria-label={`选择 ${row.host}`} disabled={!item.getCanSelect()} onFocus={() => setFocus(index)}
                    checked={item.getIsSelected()} onChange={isChecked => item.toggleSelected(isChecked)} />
                </TableCell>
                <TableHead scope="row" className="font-semibold text-ink">{row.host}</TableHead>
                <TableCell className={repair !== "install" && (row.error || repair !== "none" || (row.report && !row.report.ok)) ? "text-warn" : "text-muted"}>{label}</TableCell>
                <TableCell className={`tabular-nums ${isVersionWarning ? "text-warn" : row.report ? "text-ink" : "text-muted"}`}>
                  {row.report ? <span data-tip={versionCheck?.detail}>
                    {currentVersion ? `v${currentVersion}` : row.report.binaryState === "missing" ? "未安装" : "未能读取"}
                  </span> : row.error ? "未能读取" : "检查中…"}
                </TableCell>
                <TableCell className="space-y-1 whitespace-pre-wrap text-muted">
                  {row.error ? <span>{row.error}</span> : failures.length ? failures.map(item => (
                    <div key={item.key}><span className="text-ink">{item.name}：</span>{item.detail || "检查未通过"}</div>
                  )) : isMissing ? "不纳入监控" : row.report && !row.report.ok ? row.report.summary : "—"}
                </TableCell>
              </TableRow>;
            }}</VirtualTableBody>
          </Table>
        </div>
        {!isChecking && !targetVersion ? <p className="mt-3 text-xs text-muted">无法读取面板内置版本，暂不能判断是否需要升级。</p> : null}
        <DialogFooter>
          <Button disabled={isChecking} onClick={runCheck}>重新检查</Button>
          <Button onClick={onClose}>关闭</Button>
          <Button disabled={isBusy || uninstallHosts.length === 0} onClick={() => void confirmAgentUninstall(uninstallHosts).then(isStarted => { if (isStarted) onClose(); })}>
            卸载{uninstallHosts.length ? `（${uninstallHosts.length}）` : ""}
          </Button>
          <Button variant="primary" disabled={isBusy || installTargets.length === 0} onClick={() => {
            startAgentRepair(installTargets);
            onClose();
          }}>安装 / 更新{installTargets.length ? `（${installTargets.length}）` : ""}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
