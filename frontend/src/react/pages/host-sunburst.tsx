import { Events } from "@wailsio/runtime";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "@/api";
import type { monitor } from "@/api";
import { useSession } from "@/react/state/session";
import { rememberRemoteDirectory } from "@/utils/sftpLocationState";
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

export function useRemoteSunburst(host: string, mount: string) {
  const session = useSession();
  const [path, setPath] = useState("");
  const [results, setResults] = useState<Record<string, Result>>({});
  const [started, setStarted] = useState<number>();
  const [event, setProgress] = useState<ProgressEvent>();
  const task = useRef<{
    id: string;
    mount: string;
    call: ReturnType<typeof api.collectDiskTree>;
  } | null>(null);

  useEffect(() => {
    setPath("");
  }, [mount]);

  useEffect(() => {
    const off = Events.On(
      "disk-tree-progress",
      (evt: { data?: ProgressEvent }) => {
        const data = evt.data;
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

  function openDirectory(value: string, isDir: boolean) {
    const directory = isDir
      ? value
      : value.slice(0, value.lastIndexOf("/")) || "/";
    rememberRemoteDirectory(session.hostsByName.get(host)?.connectionId, directory);
    session.setTool("files");
  }

  const result = results[mount];
  const live = event?.progress.root.path === mount ? event.progress : undefined;
  const scanningMount = task.current?.mount;

  return {
    path,
    setPath,
    result,
    results,
    live,
    event,
    started: scanningMount === mount ? started : undefined,
    scanningMount,
    scan,
    stop,
    openDirectory,
  };
}

export function RemoteSunburstPanel({
  host,
  mount,
  mounts,
  isPending,
  disksError,
  state,
  onMount,
  hideVolumeBar = false,
  mountSubtitle,
  headerExtra,
  inlineStatus = false,
}: {
  host: string;
  mount: string;
  mounts: monitor.DiskInfo[];
  isPending: boolean;
  disksError?: unknown;
  state: ReturnType<typeof useRemoteSunburst>;
  onMount?: (key: string) => void;
  hideVolumeBar?: boolean;
  mountSubtitle?: string;
  headerExtra?: ReactNode;
  inlineStatus?: boolean;
}) {
  const volume = mounts.find((d) => d.mount === mount) ||
    mounts[0] || { mount: "", used: 0, total: 0, avail: 0 };
  const { result, live, event, started, path, setPath, scan, stop, openDirectory } = state;

  return (
    <SunburstView
      key={mount}
      {...result}
      hideVolumeBar={hideVolumeBar}
      mountSubtitle={mountSubtitle}
      headerExtra={headerExtra}
      inlineStatus={inlineStatus}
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
      onMount={onMount}
      started={started}
      isPending={isPending}
      error={disksError ? formatErr(disksError) : result?.error}
      onScan={mount ? () => void scan(mount) : undefined}
      onStop={stop}
      onReveal={openDirectory}
      revealLabel="在文件管理中打开"
      path={started ? "" : path}
      onNavigate={setPath}
    />
  );
}

export function SunburstPage({ host, title, toolbar }: { host: string; title?: string; toolbar?: ReactNode }) {
  return <HostSunburstPage key={host} host={host} title={title} toolbar={toolbar} />;
}

function HostSunburstPage({ host, title, toolbar }: { host: string; title?: string; toolbar?: ReactNode }) {
  const session = useSession();
  const disks = useQuery({
    queryKey: ["disks", host, session.hostsByName.get(host)?.connectionId],
    queryFn: () => api.collectDisks(host),
    refetchInterval: 15000,
  });
  const [selected, setSelected] = useState("/");
  const mounts = mountDisks(disks.data);
  const volume = mounts.find((d) => d.mount === selected) ||
    mounts[0] || { mount: "", used: 0, total: 0, avail: 0 };
  const mount = volume.mount;
  const state = useRemoteSunburst(host, mount);

  return (
    <Page
      title={title}
      heading={title ?? false}
      toolbar={toolbar}
      flush
      onRefresh={async () => {
        await disks.refetch({ throwOnError: true });
        return true;
      }}
    >
      <RemoteSunburstPanel
        host={host}
        mount={mount}
        mounts={mounts}
        isPending={disks.isLoading}
        disksError={disks.error}
        state={state}
        onMount={(key) => {
          setSelected(key);
          state.setPath("");
          if (!state.results[key]?.snapshot) void state.scan(key);
        }}
      />
    </Page>
  );
}
