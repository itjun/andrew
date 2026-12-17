import { Cpu, Gauge, HardDrive, MemoryStick, Thermometer } from "lucide-react";
import type { ComponentProps } from "react";
import { ResourceRing } from "@/react/components/ui/resource-ring";

export const metricIcons = { load: Gauge, cpu: Cpu, memory: MemoryStick, disk: HardDrive, temperature: Thermometer };

type OverviewRingProps = Omit<ComponentProps<typeof ResourceRing>, "children">;

/** 单位缩小显示，仪表的无障碍读数仍保留原文。 */
export function OverviewRing(props: OverviewRingProps) {
  const unit = props.valueText.match(/(?:%|°C)$/)?.[0];
  const number = unit ? props.valueText.slice(0, -unit.length).trimEnd() : props.valueText;
  return (
    <ResourceRing {...props}>
      <strong>{number}{unit ? <span className="resource-ring-unit">{unit}</span> : null}</strong>
      <span className="overview-metric-label">{props.label}</span>
    </ResourceRing>
  );
}
