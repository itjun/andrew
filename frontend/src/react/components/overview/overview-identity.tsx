import { Clock3 } from "lucide-react";
import { formatDurationLong, formatMemCapacity } from "@/utils/format";

export function overviewMemory(bytes: number) {
  return formatMemCapacity(bytes).replace(/(\d)G$/, "$1 GB");
}

export function OverviewUptime({ seconds }: { seconds: number }) {
  const duration = formatDurationLong(seconds);
  const summary = seconds < 60 ? duration : duration.replace(/ \d+秒$/, "");
  return <p className="local-summary-uptime"><Clock3 size={15} aria-hidden />已运行 {summary}</p>;
}
