import type { HostQueryTarget } from "@/react/lib/host-queries";
import { useQuery } from "@tanstack/react-query";
import { HardDrive, X } from "lucide-react";
import { useRef, useState } from "react";
import { api, type monitor } from "@/api";
import { Notice, Page } from "@/react/components/page";
import { Button } from "@/react/components/ui/button";
import { Popup } from "@/react/components/ui/popup";
import { PhysicalDiskRows } from "@/react/components/overview/overview-parts";
import { RemoteSunburstPanel, useRemoteSunburst } from "@/react/pages/host-sunburst";
import { isDiskFull, mountDisks, physicalDisks } from "@/utils/alerts";
import { selectAlertBands, useSettings } from "@/react/state/settings";
import { percentBands, resolveAlertBands } from "@/utils/alert-bands";
import type { UsageBands } from "@/react/lib/usage-tone";
import { formatBytes, formatErr } from "@/utils/format";

export function DiskPage(target: HostQueryTarget) {
  return <HostDiskPage key={target.connectionId} {...target} />;
}

function RemotePhysicalDisksButton({
  disks,
  mounts,
  bands,
  loading,
}: {
  disks: monitor.DiskInfo[];
  mounts: monitor.DiskInfo[];
  bands: UsageBands;
  loading: boolean;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <>
      <Button
        ref={triggerRef}
        variant="secondary"
        size="sm"
        className="h-8 gap-1.5 px-2.5 text-[13px]"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
      >
        <HardDrive size={14} aria-hidden />
        <span>物理盘{disks.length ? ` (${disks.length})` : ""}</span>
      </Button>
      <Popup
        open={open}
        anchorRef={triggerRef}
        onClose={() => setOpen(false)}
        aria-label="物理磁盘与分区详情"
        className="w-[min(520px,calc(100vw-32px))] p-3.5"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-ink">物理磁盘{disks.length ? ` (${disks.length})` : ""}</h2>
          <Button variant="icon" size="icon-sm" aria-label="关闭" onClick={() => setOpen(false)}>
            <X size={14} />
          </Button>
        </div>
        {disks.length ? (
          <PhysicalDiskRows disks={disks} bands={bands} />
        ) : (
          <p className="text-xs text-muted">{loading ? "加载中…" : "未采集到物理磁盘"}</p>
        )}
        {mounts.length > 0 ? (
          <div className="mt-3 border-t border-line pt-3">
            <h3 className="mb-2 text-xs font-semibold text-muted">挂载分区 ({mounts.length})</h3>
            <div className="space-y-1.5 text-xs">
              {mounts.map((m) => (
                <div key={`${m.mount}-${m.filesystem}`} className="flex items-center justify-between gap-3 rounded-control bg-raised px-2.5 py-1.5">
                  <span className="min-w-0 truncate font-mono text-ink" title={m.mount}>{m.mount}</span>
                  <span className="shrink-0 font-mono text-muted">{m.filesystem}{m.fsType ? ` · ${m.fsType}` : ""}</span>
                  <span className="shrink-0 font-mono text-ink">{formatBytes(m.used)} / {formatBytes(m.total)}</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </Popup>
    </>
  );
}

function HostDiskPage({ host, connectionId }: HostQueryTarget) {
  const disks = useQuery({
    queryKey: ["disks", host, connectionId],
    queryFn: () => api.collectDisks(host),
    refetchInterval: 15000,
  });
  const [selectedMount, setSelectedMount] = useState<string | null>(null);
  const thresholds = resolveAlertBands(host, useSettings(selectAlertBands));
  const bands = percentBands(thresholds);
  const physDisks = physicalDisks(disks.data);
  const mounts = mountDisks(disks.data);
  const roots = [...new Set(mounts.map((disk) => disk.mount))];

  const activeMount = roots.find((mount) => mount === selectedMount) ?? roots[0] ?? "";
  const activeDisk = mounts.find((d) => d.mount === activeMount);
  const mountSubtitle = [activeDisk?.filesystem, activeDisk?.fsType].filter(Boolean).join(" · ");
  const sunburst = useRemoteSunburst(host, activeMount);

  return (
    <Page
      title="磁盘"
      heading={false}
      flush
      onRefresh={async () => {
        await disks.refetch({ throwOnError: true });
        return true;
      }}
    >
      {disks.error ? (
        <div className="px-4 pt-3"><Notice text={formatErr(disks.error)} /></div>
      ) : null}
      {isDiskFull(disks.data, thresholds) ? (
        <div className="px-4 pt-3"><Notice text={`有分区使用率达到 ${bands.danger}%`} tone="warning" /></div>
      ) : null}
      <RemoteSunburstPanel
        host={host}
        mount={activeMount}
        mounts={mounts}
        isPending={disks.isLoading}
        disksError={disks.error}
        state={sunburst}
        inlineStatus
        mountSubtitle={mountSubtitle}
        headerExtra={
          <RemotePhysicalDisksButton
            disks={physDisks}
            mounts={mounts}
            bands={bands}
            loading={disks.isLoading}
          />
        }
        onMount={(key) => {
          setSelectedMount(key);
          sunburst.setPath("");
        }}
      />
    </Page>
  );
}
