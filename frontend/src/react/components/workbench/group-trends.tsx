import { Button } from "@/react/components/ui/button";
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  HardDrive,
  Server,
} from "lucide-react";
import type { main } from "@/api";
import { summarizeDisks } from "@/utils/alerts";
import { NetworkRates } from "./network-rates";
import { ResourceTrends } from "./resource-trends";
import type { TrendMetric } from "./state";
import { currentGroupSample, snapshotAlerts } from "@/utils/groupSnapshot";

export function GroupTrends({
  names,
  snapshots,
  from,
  to,
  unavailable,
  sampledAt,
  onOpen,
}: {
  names: string[];
  snapshots: Map<string, main.HostOverviewSnapshot>;
  from: number;
  to: number;
  unavailable: boolean;
  sampledAt: number;
  onOpen: (host: string, metric?: TrendMetric) => void;
}) {
  return (
    <div
      className={`group-trend-grid grid grid-cols-2 @max-[901px]/workbench-group:grid-cols-1${names.length === 1 ? " is-single grid-cols-1!" : ""}`}
    >
      {names.map((name) => {
        const snap = snapshots.get(name);
        const bad = unavailable || !!snap?.error || !!snap?.notInstalled;
        const sample = currentGroupSample(snap, unavailable);
        const ov = sample.overview;
        const alerts = snapshotAlerts(snap);
        const disk = summarizeDisks(sample.disks);
        const status = unavailable
          ? "采集更新失败"
          : snap?.notInstalled
            ? "Agent 未安装"
            : snap?.error
              ? "采集异常"
              : !ov
                ? "等待采样"
                : alerts.length
                  ? `${alerts.join("、")}达到危险档`
                  : "运行正常";
        return (
          <article className="group-trend-host min-w-0 border-b border-line py-3 pr-5 even:border-l even:pr-0 even:pl-5 @max-[901px]/workbench-group:pr-0 @max-[901px]/workbench-group:even:border-l-0 @max-[901px]/workbench-group:even:pl-0" key={name}>
            <header className="group-trend-heading flex items-center justify-between flex-wrap gap-y-2 gap-x-3 mb-2">
            <Button variant="plain"
              className="group-trend-name min-w-0 flex items-center gap-2 text-[16px] min-h-8.5 max-w-full text-left focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2"
              onClick={() => onOpen(name)}
            >
              <Server size={26} />
              <strong className="truncate font-semibold">{name}</strong>
              <ChevronRight size={16} />
            </Button>
            <p
              className={`group-trend-status flex items-center gap-[7px] text-[12px] m-0 ${bad || alerts.length ? "text-danger" : ov ? "text-success-text" : "text-muted"}`}
              title={snap?.error}
            >
              {bad || alerts.length ? (
                <AlertCircle size={15} />
              ) : (
                <CheckCircle2 size={15} />
              )}{" "}
              {status}
            </p>
            </header>
            <ResourceTrends
              host={name}
              overview={snap?.overview}
              currentAvailable={!bad}
              from={from}
              to={to}
              onOpen={(metric) => onOpen(name, metric)}
            />
            <footer className="mt-1 flex flex-wrap items-center gap-4 border-t border-line pt-2 text-[12px] text-muted [&_span]:flex [&_span]:items-center [&_span]:gap-1.5">
              <span>
                <HardDrive size={15} />
                磁盘 {disk ? `${disk.percent.toFixed(1)}%` : "—"}
              </span>
              <NetworkRates overview={ov} sampledAt={sampledAt} />
            </footer>
          </article>
        );
      })}
    </div>
  );
}
