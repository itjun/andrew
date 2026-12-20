import { overviewLayout } from "@/react/components/overview/overview-layout";
import type { MouseEventHandler, ReactNode } from "react";
import { Server } from "lucide-react";
import type { monitor } from "@/api";
import { DistroBadge } from "@/react/components/distro-badge";
import { formatDurationLong } from "@/utils/format";
import { overviewMemory } from "@/react/components/overview/overview-identity";
import { DetailFact, OverviewDetails } from "@/react/components/local/overview-details";

export function HostWorkbenchHeader({ host, data, isUnavailable, status, onContextMenu }: {
  host: string;
  data?: monitor.Overview;
  isUnavailable: boolean;
  status: ReactNode;
  onContextMenu?: MouseEventHandler<HTMLElement>;
}) {
  return (
    <header className={`${overviewLayout.identity} remote-summary-identity`} onContextMenu={onContextMenu}>
      <OverviewDetails label="主机设备详情" className="local-summary-device size-[37px]" trigger={
        <DistroBadge osRelease={data?.osRelease} boxSize={37} fallback={<Server size={36} strokeWidth={1.7} aria-hidden />} />
      }>
        <h2>
          <DistroBadge osRelease={data?.osRelease} boxSize={20} isTooltipEnabled={false} fallback={<Server size={20} aria-hidden />} />
          主机设备
        </h2>
        {isUnavailable ? <p>{data ? "系统采集异常，以下为最后已知信息" : "系统信息暂不可用"}</p> : null}
        <dl>
          <DetailFact label="主机名">{data?.hostname || host}</DetailFact>
          <DetailFact label="系统">{data?.osRelease || "—"}</DetailFact>
          <DetailFact label="CPU 型号">{data?.cpuModel || "—"}</DetailFact>
          <DetailFact label="CPU 核心">{data ? `${data.cpuCount} 核` : "—"}</DetailFact>
          <DetailFact label="内存">{data ? overviewMemory(data.memTotal) : "—"}</DetailFact>
          <DetailFact label="内核">{data?.kernel || "—"}</DetailFact>
          <DetailFact label="架构">{data?.arch || "—"}</DetailFact>
          <DetailFact label="已运行">{data ? formatDurationLong(data.uptime) : "—"}</DetailFact>
        </dl>
      </OverviewDetails>
      <div className={`${overviewLayout.host} remote-summary-host`}>
        <div className="remote-summary-title flex flex-wrap items-center gap-x-[17px] gap-y-1"><h2 className={overviewLayout.title}>{host}</h2>{status}</div>
      </div>
    </header>
  );
}
