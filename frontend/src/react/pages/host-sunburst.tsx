import { Events } from "@wailsio/runtime";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api } from "@/api";
import { useSession } from "@/react/state/session";
import { getSftpLocation, saveSftpLocation } from "@/utils/sftpLocationState";
import { Page } from "@/react/components/page";
import { SunburstView } from "@/react/components/storage/sunburst-view";
import type { DiskSnapshot } from "@/react/components/storage/disk-result";
import { mountDisks } from "@/utils/alerts";
import { formatErr } from "@/utils/format";

type Progress = {
  root: DiskSnapshot["tree"];
  files: number;
  currentPath: string;
};

type ProgressEvent = { host: string; requestID: string; progress: Progress };

type Result = {
  scanID?: string;
  files?: number;
  isLegacy?: boolean;
  snapshot?: DiskSnapshot;
  previous?: DiskSnapshot;
  warning?: string;
  error?: string;
  isStopped?: boolean;
};

export function SunburstPage({ host }: { host: string }) {
  return <HostSunburstPage key={host} host={host} />;
}
function HostSunburstPage({ host }: { host: string }) {
  const session = useSession();
  function openDirectory(value: string, isDir: boolean) {
    const directory = isDir
      ? value
      : value.slice(0, value.lastIndexOf("/")) || "/";
    const prev = getSftpLocation(host);
    if (directory !== prev.remoteCwd)
      saveSftpLocation(host, {
        remoteCwd: directory,
        remoteBack: prev.remoteCwd
          ? [...prev.remoteBack, prev.remoteCwd]
          : prev.remoteBack,
        remoteFwd: [],
      });
    session.setTool("files");
  }
  const disks = useQuery({
    queryKey: ["disks", host],
    queryFn: () => api.collectDisks(host),
    refetchInterval: 15000,
  });
  const [selected, setSelected] = useState("/");
  const [path, setPath] = useState("");
  const [results, setResults] = useState<Record<string, Result>>({});
  const [started, setStarted] = useState<number>();
  const [event, setProgress] = useState<ProgressEvent>();
  const task = useRef<{
    id: string;
    mount: string;
    call: ReturnType<typeof api.collectDiskTree>;
  } | null>(null);
  const mounts = mountDisks(disks.data);
  const volume = mounts.find((d) => d.mount === selected) ||
    mounts[0] || { mount: "", used: 0, total: 0, avail: 0 };
  const mount = volume.mount;
  useEffect(() => {
    const off = Events.On(
      "disk-tree-progress",
      (event: { data?: ProgressEvent }) => {
        const data = event.data;
        const current = task.current;
        if (
          !current ||
          data?.host !== host ||
          data.requestID !== current.id ||
          data.progress.root.path !== current.mount
        )
          return;
        setProgress(data);
      },
    );
    return () => {
      off();
      const current = task.current;
      task.current = null;
      current?.call.cancel();
    };
  }, [host]);
  function update(key: string, patch: Result) {
    setResults((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));
  }
  async function scan(key: string) {
    if (!key || task.current) return;
    const start = Date.now();
    const id = crypto.randomUUID();
    const call = api.collectDiskTree(host, key, id);
    task.current = { id, mount: key, call };
    setStarted(start);
    update(key, { error: undefined, isStopped: false });
    try {
      const result = await call;
      if (task.current?.call !== call) return;
      if (!result?.root) throw new Error("扫描未返回目录");
      const time = Date.now();
      update(key, {
        scanID: id,
        files: result.scannedFiles ?? undefined,
        isLegacy: result.scannedFiles == null,
        snapshot: {
          tree: result.root,
          time,
          elapsed: result.elapsedMs || time - start,
        },
        previous: results[key]?.snapshot,
        warning: result.incomplete
          ? result.message || "部分目录未展开"
          : undefined,
      });
      setPath("");
    } catch (err) {
      if (task.current?.call === call) update(key, { error: formatErr(err) });
    } finally {
      if (task.current?.call === call) {
        task.current = null;
        setProgress(undefined);
        setStarted(undefined);
      }
    }
  }
  function stop() {
    const current = task.current;
    if (!current) return;
    task.current = null;
    current.call.cancel();
    setProgress(undefined);
    setStarted(undefined);
    update(current.mount, { isStopped: true });
  }
  const result = results[mount];
  const live = event?.progress.root.path === mount ? event.progress : undefined;
  return (
    <Page
      heading={false}
      flush
      onRefresh={async () => {
        await disks.refetch({ throwOnError: true });
        return true;
      }}
    >
      <SunburstView
        key={mount}
        {...result}
        scanID={live ? event?.requestID : result?.scanID}
        snapshot={started ? undefined : result?.snapshot}
        warning={started ? undefined : result?.warning}
        live={live?.root}
        scanned={live?.root.size}
        files={started ? live?.files : result?.files}
        currentPath={live?.currentPath}
        isLegacy={!started && result?.isLegacy}
        host={host}
        volume={volume}
        mounts={mounts}
        onMount={(key) => {
          setSelected(key);
          setPath("");
          if (!results[key]?.snapshot) void scan(key);
        }}
        started={started}
        isPending={disks.isLoading}
        error={disks.error ? formatErr(disks.error) : result?.error}
        onScan={mount ? () => void scan(mount) : undefined}
        onStop={stop}
        onReveal={openDirectory}
        revealLabel="在文件管理中打开"
        path={started ? "" : path}
        onNavigate={setPath}
      />
    </Page>
  );
}
