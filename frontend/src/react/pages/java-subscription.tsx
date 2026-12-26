import { Label } from "@/react/components/ui/label";
import { Input } from "@/react/components/ui/input";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { api } from "@/api";
import { Notice } from "@/react/components/page";
import { Button } from "@/react/components/ui/button";
import { Checkbox } from "@/react/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "@/react/components/ui/dialog";
import { Select } from "@/react/components/ui/select";
import { saveJavaSubscription, useSettings } from "@/react/state/settings";
import type { JavaGroup, JavaRule } from "@/utils/javaMonitor";
import { WATCH_SERVICE_META } from "@/utils/watchServices";
import { formatErr } from "@/utils/format";

export function JavaSubscription({ host, group, onClose }: { host: string; group: JavaGroup; onClose: () => void }) {
  const settings = useSettings(({ hostAppNotifySubs, alertContentKinds }) => ({ hostAppNotifySubs, alertContentKinds }));
  const legacy = (settings.hostAppNotifySubs[host] || []).filter((name) => !WATCH_SERVICE_META.some((m) => m.name === name && m.runtime !== "java"));
  const [rule, setRule] = useState<JavaRule>(group.rule ?? {
    host, key: group.key, name: group.name, minimum: Math.max(group.rows.length, 1), grace: 120,
    shortage: true, offline: true, recover: true, restart: false, legacy: "", cutover: 0,
  });
  const [error, setError] = useState("");
  const [isBusy, setBusy] = useState(false);
  const guard = useRef(false);
  const [isRemoving, setRemoving] = useState(false);
  const [confirmed, setConfirmed] = useState(!!group.rule || group.key.startsWith("spring:"));
  const check = useQuery({
    queryKey: ["java-latest", host], queryFn: () => api.javaFrames(host), staleTime: 0, gcTime: 0,
    retry: false, refetchInterval: 15000,
  });
  const frame = check.data?.[0];
  const matched = frame?.processes?.filter((p) => p.key === group.key) || [];
  const isUnavailable = !frame || !!frame.error || check.isError;
  const isMatched = group.rows.some((row) => matched.some((p) =>
    row.pid === p.pid && row.start === p.start && row.bootId === frame?.bootId));
  const canSave = !isUnavailable && (group.rule || isMatched) && confirmed && rule.name.trim() &&
    Number.isInteger(rule.minimum) && rule.minimum >= 1 && rule.minimum <= 10000 &&
    Number.isInteger(rule.grace) && rule.grace >= 0 && rule.grace <= 86400 && (rule.shortage || rule.offline || rule.restart);
  async function save() {
    if (guard.current || (!canSave && !isRemoving)) return;
    guard.current = true;
    setBusy(true);
    try {
      await saveJavaSubscription({ ...rule, name: rule.name.trim(), cutover: rule.cutover || frame?.ts || 0 }, isRemoving);
      onClose();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      guard.current = false;
      setBusy(false);
    }
  }
  const flags = [["shortage", "实例数量不足"], ["offline", "全部离线"], ["recover", "恢复运行"], ["restart", "进程重启"]] as const;
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !isBusy) onClose(); }}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>{isRemoving ? "取消订阅" : "订阅设置"} · {group.name}</DialogTitle>
        {isRemoving ? (
          <p className="mt-4 text-sm">停止此应用的通知，保留历史采样。{rule.legacy && "原服务订阅不会自动恢复。"}</p>
        ) : <div className="mt-4 space-y-4 text-sm">
          <div className="break-all text-xs text-muted">{host} · {group.key}</div>
          {!group.key.startsWith("spring:") && <>
            <Label className="flex items-center justify-between">订阅名称
              <Input className="h-8 w-52 px-2" maxLength={100} value={rule.name}
                onChange={(e) => setRule({ ...rule, name: e.target.value })} />
            </Label>
            <Checkbox checked={confirmed} onChange={setConfirmed}>跟踪所有匹配此{group.key.startsWith("unit:") ? "服务单元" : "启动入口"}的进程</Checkbox>
          </>}
          {check.isLoading ? <p>正在确认 Agent 采样…</p> : isUnavailable ?
            <Notice tone="warn" text={frame?.error || "暂无有效采样，请检查主机的 jps 和 Agent 版本。"} /> :
            !isMatched && !group.rule ? <Notice tone="warn" text="Agent 尚未确认当前进程，请等下一次采样或刷新列表。" /> :
            <p className="text-xs text-muted">Agent 匹配到 {matched.length} 个实例{matched.length ? " · PID " + matched.map((p) => p.pid).join("、") : ""}</p>}
          {!group.rule?.legacy && legacy.length > 0 && <Label className="flex items-center justify-between gap-2">迁移旧订阅
            <Select aria-label="迁移旧订阅" className="w-52" value={rule.legacy || "-"}
              options={[{ value: "-", label: "不迁移" }, ...legacy.map((name) => ({ value: name, label: name }))]}
              onChange={(value) => setRule({ ...rule, legacy: value === "-" ? "" : value, minimum: value === "-" ? Math.max(group.rows.length, 1) : 1 })} />
          </Label>}
          {rule.legacy && <p className="text-xs text-muted">原服务 {rule.legacy} 的订阅将由组件接管。旧曲线按服务保留，最低实例数默认为 1。</p>}
          <Label className="flex items-center justify-between">最低运行实例数
            <Input type="number" min="1" max="10000" className="h-8 w-28 px-2" value={rule.minimum}
              onChange={(e) => setRule({ ...rule, minimum: Number(e.target.value) })} />
          </Label>
          <Label className="flex items-center justify-between">告警宽限时间（秒）
            <Input type="number" min="0" max="86400" className="h-8 w-28 px-2" value={rule.grace}
              onChange={(e) => setRule({ ...rule, grace: Number(e.target.value) })} />
          </Label>
          <div className="grid grid-cols-2 gap-3">{flags.map(([key, text]) =>
            <Checkbox key={key} checked={rule[key]} onChange={(value) => setRule({ ...rule, [key]: value })}>{text}</Checkbox>)}</div>
          <p className="text-xs text-muted">按运行中的 JVM 数量判断。Agent 持续采样，Andrew 运行时发送通知。</p>
          {!settings.alertContentKinds.includes("app") && <Notice tone="warn" text="通知设置中的应用告警已关闭。" />}
        </div>}
        {error && <Notice text={error} />}
        <DialogFooter>
          {group.rule && !isRemoving && <Button className="mr-auto text-danger" variant="ghost" disabled={isBusy} onClick={() => setRemoving(true)}>取消订阅</Button>}
          <Button disabled={isBusy} onClick={onClose}>取消</Button>
          <Button disabled={isBusy || (!isRemoving && !canSave)} variant={isRemoving ? "danger" : "primary"} onClick={() => void save()}>
            {isBusy ? "保存中…" : isRemoving ? "确认取消订阅" : group.rule ? "保存" : "确认订阅"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
