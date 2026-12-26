import { cva } from "class-variance-authority";
import { memo } from "react";
import type { AlertBandsSettingsSnap } from "@/utils/alert-bands";
import { CardHeader } from "@/react/components/ui/card";
import { Button } from "@/react/components/ui/button";
import { Check, Pencil } from "lucide-react";
import { DistroBadge } from "@/react/components/distro-badge";
import { ResourceRing } from "@/react/components/ui/resource-ring";
import { hostCardView } from "@/utils/hostCardModel";
import type { HostCardEntry } from "@/utils/hostCardPoller";
import "./host-card.css";

// 选中异常主机时仍展示告警底色，健康主机使用普通选中色。
export const hostCardVariants = cva(
  "host-card group/host relative flex min-h-40 min-w-0 cursor-grab touch-none flex-col gap-1.5 rounded-control p-3 text-ink outline-none transition-[background-color,opacity] duration-(--duration-base) ease-standard active:cursor-grabbing focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent data-drag-source:opacity-45 motion-reduce:transition-none",
  {
    variants: {
      tone: {
        warn: "bg-warn-soft [--meter-off:var(--color-warn-track)] pointer-fine:hover:bg-warn-soft-hover [&_.host-card-name]:text-warn",
        danger: "bg-danger-soft [--meter-off:var(--color-danger-track)] pointer-fine:hover:bg-danger-soft-hover [&_.host-card-name]:text-danger",
        info: "bg-info-soft [--meter-off:var(--color-info-track)] pointer-fine:hover:bg-info-soft-hover [&_.host-card-name]:text-info",
        normal: "[--meter-off:var(--color-card-track,var(--color-line))]",
      },
      isSelected: { true: "is-selected", false: null },
      isDimmed: { true: "opacity-38 pointer-fine:hover:opacity-72", false: null },
    },
    compoundVariants: [
      { tone: "normal", isSelected: true, className: "bg-accent-soft text-item-selected-text [&_.host-card-name]:text-accent" },
      { tone: "normal", isSelected: false, className: "bg-raised pointer-fine:hover:bg-line" },
      { tone: ["warn", "danger", "info"], isSelected: true, className: "outline-2 -outline-offset-2 outline-accent" },
    ],
    defaultVariants: { tone: "normal", isSelected: false },
  },
);

export const HostCardContent = memo(function HostCardContent({ name, entry, now, latestAgentVersion, osRelease, alertSettings, onEdit }: {
  name: string;
  entry?: HostCardEntry;
  now: number;
  latestAgentVersion?: string;
  osRelease?: string;
  alertSettings?: AlertBandsSettingsSnap;
  onEdit: (name: string) => void;
}) {
  const view = hostCardView(entry, now, latestAgentVersion, name, alertSettings);
  const agentTip = view.isAgentOutdated
    ? `${view.agentLabel}，与内置版本 v${latestAgentVersion?.trim().replace(/^v/, "")} 不一致，需要处理`
    : view.agentLabel;
  return <>
    <CardHeader className="min-h-5.5 min-w-0">
      <DistroBadge boxSize={22} osRelease={view.osRelease || osRelease} isTooltipEnabled={false} />
      <span className="flex items-center gap-1.5 flex-1 min-w-0">
        <span className="host-card-name truncate min-w-0 text-[14px] leading-5.5 font-semibold transition-[color] duration-(--duration-base) ease-standard motion-reduce:transition-none" data-tip={name} data-tip-overflow="">{name}</span>
        <Check className="host-card-selection shrink-0 text-accent invisible group-[.is-selected]/host:visible" size={16} strokeWidth={2.5} aria-hidden="true" />
      </span>
      <Button variant="icon" size="icon-sm" aria-label={`编辑主机 ${name}`} data-tip="编辑主机"
        className="host-card-edit invisible translate-x-1 cursor-pointer opacity-0 group-hover/host:visible group-hover/host:translate-x-0 group-hover/host:opacity-100 group-focus-within/host:visible group-focus-within/host:translate-x-0 group-focus-within/host:opacity-100 hover:bg-surface focus-visible:-outline-offset-2 focus-visible:outline-accent motion-reduce:translate-none!"
        onPointerDown={event => event.stopPropagation()}
        onDoubleClick={event => event.stopPropagation()}
        onClick={event => { event.stopPropagation(); onEdit(name); }}><Pencil size={14} aria-hidden="true" /></Button>
    </CardHeader>
    <div className="flex items-center justify-between gap-2 min-h-4.5 min-w-0 text-[12px] leading-4.5 text-muted">
      <span className="truncate flex-1 min-w-0 data-[tone=danger]:text-danger" data-tone={view.tone}>
        {view.statusLabel}
      </span>
      <span className="host-card-agent truncate min-w-0 data-[state=stopped]:text-warn data-[outdated=true]:text-warn" data-state={view.agentState} data-outdated={view.isAgentOutdated || undefined}
        role={view.isAgentOutdated ? "note" : undefined}
        aria-label={view.isAgentOutdated ? agentTip : undefined}>{view.agentLabel}</span>
    </div>
    <div className="grid grid-cols-3 gap-1 mt-auto" aria-label={`${name} 资源占用`}>
      {view.metrics.map(metric => <div key={metric.label} className="host-card-metric flex flex-col items-center min-w-0 data-[tone=danger]:[&_strong]:text-danger"
        data-tone={metric.tone}>
        <ResourceRing className="size-13 [&_.resource-ring-center_strong]:text-[16px] [&_.resource-ring-center_strong]:leading-5" label={`${name} ${metric.label}`} value={metric.value} tone={metric.tone}
          valueText={metric.value != null ? `${metric.value.toFixed(1)}%` : "暂无有效读数"}>
          <strong>{metric.value != null ? <>{Math.round(metric.value)}<span className="text-[10px] ml-px font-normal">%</span></> : "—"}</strong>
        </ResourceRing>
        <span className="text-[12px] leading-4.5 text-muted">{metric.label}</span>
      </div>)}
    </div>
  </>;
});
