import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/react/components/ui/table";
import { useEffect, useRef, useState } from "react";
import { api, type agentcli } from "@/api";
import { Button } from "@/react/components/ui/button";
import { Checkbox } from "@/react/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/react/components/ui/dialog";
import { confirmAgentUninstall, startAgentRepair, useAgentInstall } from "@/react/state/agent-install";
import { agentRepairFor, checkAgentFleet } from "@/utils/agentFleetCheck";
import { formatErr } from "@/utils/format";

type CheckRow = { host: string; report?: agentcli.CheckReport; error?: string };

/** 只有确认装没装的主机才能勾选，否则安装和卸载都无从下手。 */
function isSelectable(row: CheckRow) {
  return row.report?.binaryState === "missing" || row.report?.binaryState === "installed";
}

export function AgentFleetCheckDialog({ hosts, latestVersion, onClose }: {
  hosts: string[];
  latestVersion: string;
  onClose: () => void;
}) {
  const [targets] = useState(() => [...new Set(hosts)]);
  const [rows, setRows] = useState<CheckRow[]>(() => targets.map(host => ({ host })));
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [isChecking, setIsChecking] = useState(true);
  const generation = useRef(0);
  const installTask = useAgentInstall();
  const targetVersion = latestVersion.trim().replace(/^v/, "");

  function runCheck() {
    const current = ++generation.current;
    setRows(targets.map(host => ({ host })));
    setSelected(new Set());
    setIsChecking(true);
    void checkAgentFleet(targets, host => api.checkAgent(host), (host, result) => {
      setRows(previous => previous.map(row => row.host !== host ? row : "report" in result
        ? { host, report: result.report } : { host, error: formatErr(result.error) }));
      if ("report" in result && agentRepairFor(result.report, latestVersion) === "upgrade") {
        setSelected(previous => new Set(previous).add(host));
      }
    }, () => generation.current !== current).then(() => {
      if (generation.current !== current) return;
      setIsChecking(false);
    });
  }

  useEffect(() => {
    runCheck();
    return () => { generation.current++; };
  }, []);

  function toggle(host: string, isChecked: boolean) {
    setSelected(previous => {
      const next = new Set(previous);
      if (isChecked) next.add(host);
      else next.delete(host);
      return next;
    });
  }

  const checked = rows.filter(row => row.report || row.error).length;
  const upgradable = rows.filter(row => row.report && agentRepairFor(row.report, latestVersion) === "upgrade").length;
  const missing = rows.filter(row => row.report?.binaryState === "missing").length;
  const needsReview = rows.filter(row => row.error || (row.report && !row.report.ok && agentRepairFor(row.report, latestVersion) === "none")).length;
  const selectableRows = rows.filter(isSelectable);
  const selectedRows = selectableRows.filter(row => selected.has(row.host));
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
        <div className="agent-fleet-list mt-4 max-h-[min(60vh,560px)] overflow-auto overscroll-contain">
          <Table className="agent-fleet-table min-w-[680px] table-fixed text-[13px] leading-[1.5] [&_:is(th,td)]:border-b [&_:is(th,td)]:border-line [&_:is(th,td)]:px-3 [&_:is(th,td)]:py-2.5 [&_:is(th,td)]:text-left [&_:is(th,td)]:align-top [&_:is(th,td)]:wrap-anywhere" aria-label="Agent 检查结果">
            <TableHeader className="sticky top-0 z-1 bg-surface text-[12px] text-muted [&_th]:font-semibold"><TableRow>
              <TableHead scope="col" className="w-10">
                <Checkbox aria-label="全选" disabled={!selectableRows.length}
                  checked={selectableRows.length > 0 && selectedRows.length === selectableRows.length}
                  indeterminate={selectedRows.length > 0 && selectedRows.length < selectableRows.length}
                  onChange={isChecked => setSelected(isChecked ? new Set(selectableRows.map(row => row.host)) : new Set())} />
              </TableHead>
              <TableHead scope="col" className="w-[24%]">主机</TableHead><TableHead scope="col" className="w-[14%]">状态</TableHead><TableHead scope="col" className="w-[22%]">版本检查</TableHead><TableHead scope="col">未通过的检查</TableHead>
            </TableRow></TableHeader>
            <TableBody>{rows.map(row => {
              const repair = row.report ? agentRepairFor(row.report, latestVersion) : "none";
              const label = row.error ? "检查失败" : !row.report ? "检查中…" : repair === "install" ? "未安装"
                : repair === "upgrade" ? "需要处理"
                  : row.report.ok ? "正常" : "需查看";
              const isMissing = row.report?.binaryState === "missing";
              const failures = isMissing ? [] : row.report?.items?.filter(item => !item.ok) || [];
              const versionCheck = row.report?.items?.find(item => item.key === "version");
              const currentVersion = row.report?.agentVersion?.trim().replace(/^v/, "");
              const isVersionWarning = !!row.error || (!!row.report && !isMissing && (!currentVersion || versionCheck?.ok === false));
              return <TableRow key={row.host}>
                <TableCell>
                  <Checkbox aria-label={`选择 ${row.host}`} disabled={!isSelectable(row)}
                    checked={isSelectable(row) && selected.has(row.host)} onChange={isChecked => toggle(row.host, isChecked)} />
                </TableCell>
                <TableHead scope="row" className="font-semibold text-ink">{row.host}</TableHead>
                <TableCell className={repair !== "install" && (row.error || repair !== "none" || (row.report && !row.report.ok)) ? "text-warn" : "text-muted"}>{label}</TableCell>
                <TableCell className={`tabular-nums ${isVersionWarning ? "text-warn" : row.report ? "text-ink" : "text-muted"}`}>
                  {row.report ? <span data-tip={versionCheck?.detail}>
                    {currentVersion ? `v${currentVersion}` : row.report.binaryState === "missing" ? "未安装" : "未能读取"}
                  </span> : row.error ? "未能读取" : "检查中…"}
                </TableCell>
                <TableCell className="agent-fleet-failures space-y-1 whitespace-pre-wrap text-muted">
                  {row.error ? <span>{row.error}</span> : failures.length ? failures.map(item => (
                    <div key={item.key}><span className="text-ink">{item.name}：</span>{item.detail || "检查未通过"}</div>
                  )) : isMissing ? "不纳入监控" : row.report && !row.report.ok ? row.report.summary : "—"}
                </TableCell>
              </TableRow>;
            })}</TableBody>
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
