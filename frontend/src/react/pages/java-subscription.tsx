import { useSession } from "@/react/state/session";
import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { submitOnce } from "@/react/lib/submit-once";
import { Label } from "@/react/components/ui/label";
import { InputNumber } from "@/react/components/ui/input-number";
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
import type { JavaGroup } from "@/utils/javaMonitor";
import { WATCH_SERVICE_META } from "@/utils/watchServices";
import { formatErr } from "@/utils/format";

const limits = {
  minimum: { label: "最低运行实例数", min: 1, max: 10000 },
  grace: { label: "告警宽限时间（秒）", min: 0, max: 86400 },
};

const subscriptionSchema = z.object({
  confirmed: z.boolean().refine(Boolean),
  rule: z.object({
    host: z.string(), key: z.string(), name: z.string().trim().min(1),
    minimum: z.number().int().min(limits.minimum.min).max(limits.minimum.max),
    grace: z.number().int().min(limits.grace.min).max(limits.grace.max),
    shortage: z.boolean(), offline: z.boolean(), recover: z.boolean(), restart: z.boolean(),
    legacy: z.string(), cutover: z.number(),
  }).refine((rule) => rule.shortage || rule.offline || rule.restart),
});

export function JavaSubscription({ host, group, onClose, onCloseAutoFocus }: {
  host: string; group: JavaGroup; onClose: () => void; onCloseAutoFocus?: (event: Event) => void;
}) {
  const settings = useSettings(({ hostAppNotifySubs, alertContentKinds }) => ({ hostAppNotifySubs, alertContentKinds }));
  const legacy = (settings.hostAppNotifySubs[host] || []).filter((name) => !WATCH_SERVICE_META.some((m) => m.name === name && m.runtime !== "java"));
  const [error, setError] = useState("");
  const guard = useRef(false);
  const [isRemoving, setRemoving] = useState(false);
  const { control, register, watch, setValue, handleSubmit, formState: { isValid, isSubmitting: isBusy } } = useForm({
    mode: "onChange",
    // 取消订阅只需要原来的主机和应用标识，未保存的草稿不参与校验。
    resolver: isRemoving ? undefined : zodResolver(subscriptionSchema),
    defaultValues: {
      confirmed: !!group.rule || group.key.startsWith("spring:"),
      rule: group.rule ?? {
        host, key: group.key, name: group.name, minimum: Math.max(group.rows.length, 1), grace: 120,
        shortage: true, offline: true, recover: true, restart: false, legacy: "", cutover: 0,
      },
    },
  });
  const connectionId = useSession().hostsByName.get(host)?.connectionId ?? "";
  const { rule, confirmed } = watch();
  const check = useQuery({
    queryKey: ["java-latest", host, connectionId], queryFn: () => api.javaFrames(host), staleTime: 0, gcTime: 0,
    retry: false, refetchInterval: 15000,
  });
  const frame = check.data?.[0];
  const matched = frame?.processes?.filter((p) => p.key === group.key) || [];
  const isUnavailable = !frame || !!frame.error || check.isError;
  const isMatched = group.rows.some((row) => matched.some((p) =>
    row.pid === p.pid && row.start === p.start && row.bootId === frame?.bootId));
  const isReady = !isUnavailable && (!!group.rule || isMatched);
  const save = submitOnce(guard, handleSubmit(async ({ rule: values }) => {
    if (!isRemoving && !isReady) return;
    setError("");
    try {
      if (isRemoving && group.rule) await saveJavaSubscription(group.rule, true);
      else await saveJavaSubscription({ ...values, cutover: values.cutover || frame?.ts || 0 });
      onClose();
    } catch (err) {
      setError(formatErr(err));
    }
  }));
  const flags = [["shortage", "实例数量不足"], ["offline", "全部离线"], ["recover", "恢复运行"], ["restart", "进程重启"]] as const;
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !guard.current) onClose(); }}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} aria-busy={isBusy || undefined} aria-describedby={undefined}>
        <DialogTitle>{isRemoving ? "取消订阅" : "订阅设置"} {group.name}</DialogTitle>
        <form onSubmit={save} noValidate>
        {isRemoving ? (
          <p className="mt-4 text-sm">停止此应用的通知，保留历史采样。{rule.legacy && "原服务订阅不会自动恢复。"}</p>
        ) : <div className="mt-4 space-y-4 text-sm">
          <div className="break-all text-xs text-muted">{host} / {group.key}</div>
          {!group.key.startsWith("spring:") && <>
            <Label className="flex items-center justify-between">订阅名称
              <Input disabled={isBusy} className="h-8 w-52 px-2" maxLength={100} {...register("rule.name")} />
            </Label>
            <Checkbox disabled={isBusy} checked={confirmed} onChange={(value) => setValue("confirmed", value, { shouldValidate: true })}>跟踪所有匹配此{group.key.startsWith("unit:") ? "服务单元" : "启动入口"}的进程</Checkbox>
          </>}
          {check.isLoading ? <p>正在确认 Agent 采样…</p> : isUnavailable ?
            <Notice tone="warning" text={frame?.error || "暂无有效采样，请检查主机的 jps 和 Agent 版本。"} /> :
            !isMatched && !group.rule ? <Notice tone="warning" text="Agent 尚未确认当前进程，请等下一次采样或刷新列表。" /> :
            <p className="text-xs text-muted">Agent 匹配到 {matched.length} 个实例{matched.length ? "，PID " + matched.map((p) => p.pid).join("、") : ""}</p>}
          {!group.rule?.legacy && legacy.length > 0 && <Label className="flex items-center justify-between gap-2">迁移旧订阅
            <Select disabled={isBusy} aria-label="迁移旧订阅" className="w-52" value={rule.legacy || "-"}
              options={[{ value: "-", label: "不迁移" }, ...legacy.map((name) => ({ value: name, label: name }))]}
              onChange={(value) => {
                setValue("rule.legacy", value === "-" ? "" : value);
                setValue("rule.minimum", value === "-" ? Math.max(group.rows.length, 1) : 1, { shouldValidate: true });
              }} />
          </Label>}
          {rule.legacy && <p className="text-xs text-muted">原服务 {rule.legacy} 的订阅将由组件接管。旧曲线按服务保留，最低实例数默认为 1。</p>}
          {(["minimum", "grace"] as const).map(key => {
            const { label, min, max } = limits[key];
            const id = "subscription-" + key;
            return <Controller key={key} control={control} name={`rule.${key}`} render={({ field, fieldState }) => (
              <div>
                <div className="flex items-center justify-between">
                  <Label htmlFor={id}>{label}</Label>
                  <InputNumber {...field} disabled={isBusy} id={id} min={min} max={max} className="w-28 [&_button]:w-6"
                    aria-invalid={fieldState.invalid} aria-describedby={fieldState.invalid ? id + "-error" : undefined} />
                </div>
                {fieldState.invalid && <p className="mt-1 text-right text-xs text-danger" id={id + "-error"}>请输入 {min} 至 {max} 的整数</p>}
              </div>
            )} />;
          })}
          <div className="grid grid-cols-2 gap-3">{flags.map(([key, text]) =>
            <Checkbox disabled={isBusy} key={key} checked={rule[key]} onChange={(value) => setValue(`rule.${key}`, value, { shouldValidate: true })}>{text}</Checkbox>)}</div>
          <p className="text-xs text-muted">按运行中的 JVM 数量判断。Agent 持续采样，Andrew 运行时发送通知。</p>
          {!settings.alertContentKinds.includes("app") && <Notice tone="warning" text="通知设置中的应用告警已关闭。" />}
        </div>}
        {error && <Notice text={error} />}
        <DialogFooter>
          {group.rule && !isRemoving && <Button className="mr-auto text-danger" variant="ghost" disabled={isBusy} onClick={() => setRemoving(true)}>取消订阅</Button>}
          <Button disabled={isBusy} onClick={onClose}>取消</Button>
          <Button type="submit" disabled={isBusy || (!isRemoving && (!isReady || !isValid))} variant={isRemoving ? "danger" : "primary"}>
            {isBusy ? "保存中…" : isRemoving ? "确认取消订阅" : group.rule ? "保存" : "确认订阅"}
          </Button>
        </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
