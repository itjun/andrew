import { cn } from "@/react/lib/utils";
import { Cpu, Gauge, HardDrive, MemoryStick, Thermometer } from "lucide-react";
import type { ComponentProps } from "react";
import { LiveReading } from "@/react/components/monitor/live-reading";
import { ResourceRing } from "@/react/components/ui/resource-ring";

export const metricIcons = { load: Gauge, cpu: Cpu, memory: MemoryStick, disk: HardDrive, temperature: Thermometer };

type OverviewRingProps = Omit<ComponentProps<typeof ResourceRing>, "children">;

const ringStyle = cn(
  "aspect-square h-auto w-[clamp(126px,15cqw,185px)] overflow-clip [&>svg]:[transform:scale(1.14)]",
  "[&_.resource-ring-center_strong]:text-[clamp(27px,3.12cqw,40px)]",
  "[&_.resource-ring-center_strong]:leading-[1.2] [&_.resource-ring-center_strong]:tracking-[-0.035em]",
  "[&_.resource-ring-center_.resource-ring-unit]:text-[.66em] [&_.resource-ring-center_.resource-ring-unit]:[font-weight:inherit]",
);

/** 单位缩小显示，仪表的无障碍读数仍保留原文。 */
export function OverviewRing(props: OverviewRingProps) {
  const unit = props.valueText.match(/(?:%|°C)$/)?.[0];
  const number = unit ? props.valueText.slice(0, -unit.length).trimEnd() : props.valueText;
  return (
    <ResourceRing {...props} className={ringStyle}>
      <strong><LiveReading text={number} />{unit ? <span className="resource-ring-unit tracking-normal">{unit}</span> : null}</strong>
      <span className="overview-metric-label font-semibold">{props.label}</span>
    </ResourceRing>
  );
}
