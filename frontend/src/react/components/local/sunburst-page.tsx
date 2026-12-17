import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api } from "@/api";
import { detectAppOs, isMacPlatform } from "@/react/lib/platform";
import { Page } from "@/react/components/page";
import { SunburstView } from "../storage/sunburst-view";
import type { DiskSnapshot } from "../storage/disk-result";
import {
  findSunburstNode,
  graftSunburstNode,
  sunburstChildDepth,
} from "../storage/sunburst-tree";
import { SUNBURST_RINGS } from "../storage/sunburst-types";
import { formatErr } from "@/utils/format";

const statusKey = ["local-storage"];
export function LocalSunburstPage() {
  const client = useQueryClient();
  const [path, setPath] = useState("");
  const [lastLive, setLive] = useState<DiskSnapshot["tree"]>();
  const [snapshot, setSnapshot] = useState<DiskSnapshot>();
  const [previous, setPrevious] = useState<DiskSnapshot>();
  const [error, setError] = useState("");
  const [isPending, setPending] = useState(false);
  const [isStopped, setStopped] = useState(false);
  const [round, setRound] = useState(0);
  const [start, setStart] = useState(0);
  const filled = useRef(new Set<string>());
  const status = useQuery({
    queryKey: statusKey,
    queryFn: () => api.localSysStorageStatus(),
    refetchInterval: (q) => (q.state.data?.state === "running" ? 500 : false),
  });
  const s = status.data;
  const isRunning = s?.state === "running";
  const isDone = s?.state === "done";
  const finished = (s?.finishedAt || 0) * 1000;
  const started = (s?.startedAt || 0) * 1000;
  const root = useQuery({
    queryKey: [
      "local-storage-sunburst-root",
      s?.state,
      started,
      finished,
      round,
    ],
    queryFn: () => api.localSysStorageSunburst("", SUNBURST_RINGS),
    enabled: (isRunning && !snapshot) || isDone,
    refetchInterval: isRunning && !snapshot ? 180 : false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
  });
  useEffect(() => {
    if (isRunning && root.data) setLive(root.data);
    if (!isRunning && !root.isLoading) setLive(undefined);
  }, [isRunning, root.data, root.isLoading]);
  const applied = useRef("");
  useEffect(() => {
    if (!root.data || !isDone || isPending || isStopped) return;
    const id = round + "-" + finished;
    if (applied.current === id) return;
    applied.current = id;
    filled.current.clear();
    // 本机容量与已扫描目录分开显示，未覆盖部分不算成目录。
    const children =
      root.data.children?.filter(
        (n) => !(n.isAggregate && n.name === "隐藏空间"),
      ) || [];
    const tree = {
      ...root.data,
      children,
      size: children.reduce((total, n) => total + n.size, 0),
    };
    setPrevious(snapshot);
    setSnapshot({
      tree,
      time: finished,
      elapsed: Math.max(0, finished - started),
    });
  }, [
    root.data,
    isDone,
    isPending,
    isStopped,
    round,
    finished,
    started,
    snapshot,
  ]);

  useEffect(() => {
    if (!path || !snapshot || !isDone || isPending || filled.current.has(path))
      return;
    const node = findSunburstNode(snapshot.tree, path);
    if (!node) {
      setPath("");
      return;
    }
    if (sunburstChildDepth(node) >= SUNBURST_RINGS) return;
    let isIgnored = false;
    api
      .localSysStorageSunburst(path, SUNBURST_RINGS)
      .then((sub) => {
        if (isIgnored) return;
        filled.current.add(path);
        setSnapshot({
          ...snapshot,
          tree: graftSunburstNode(snapshot.tree, path, sub),
        });
      })
      .catch((err) => {
        if (!isIgnored) setError(formatErr(err));
      });
    return () => {
      isIgnored = true;
    };
  }, [snapshot, path, isDone, isPending]);

  const isToggling = useRef(false);
  async function toggle() {
    if (isToggling.current) return;
    isToggling.current = true;
    setPending(true);
    setError("");
    try {
      await client.cancelQueries({ queryKey: statusKey });
      const result = await (isRunning
        ? api.localSysStorageScanStop()
        : api.localSysStorageScanStart());
      client.setQueryData(statusKey, result);
      setStopped(
        isRunning &&
          (result.state === "idle" ||
            result.finishedAt * 1000 === snapshot?.time),
      );
      if (!isRunning) {
        setRound((i) => i + 1);
        setStart(Date.now());
      }
    } catch (err) {
      setError(formatErr(err));
    } finally {
      isToggling.current = false;
      setPending(false);
    }
  }
  const issue =
    error ||
    s?.error ||
    (status.error || root.error
      ? formatErr(status.error || root.error)
      : undefined);
  const denied = s?.deniedDirs || 0;
  const os = detectAppOs();
  return (
    <Page heading={false} flush>
      <SunburstView
        roots={s?.roots}
        volume={{
          mount: "",
          used: s?.containerUsed || 0,
          total: s?.containerTotal || 0,
          avail: s?.containerAvail || 0,
        }}
        snapshot={snapshot}
        previous={previous}
        currentPath={s?.currentPath}
        live={isRunning ? root.data : isDone ? lastLive : undefined}
        started={isRunning ? start || started : undefined}
        files={s?.scannedFiles}
        scanned={
          isRunning && !snapshot && root.data ? root.data.size : s?.scannedBytes
        }
        isPending={isPending || status.isLoading || (isDone && root.isLoading)}
        isStopped={isStopped}
        path={path}
        onNavigate={setPath}
        onScan={toggle}
        onStop={toggle}
        error={issue}
        warning={denied ? "已跳过 " + denied + " 个目录" : undefined}
        facts={
          s
            ? [
                ["文件数", s.scannedFiles.toLocaleString()],
                ["目录数", s.scannedDirs.toLocaleString()],
                ["扫描范围", s.roots?.join("\n") || "—"],
                ...(denied
                  ? [
                      [
                        "跳过的目录",
                        s.deniedPaths?.slice(0, 6).join("\n") || String(denied),
                      ] as [string, string],
                    ]
                  : []),
              ]
            : []
        }
        onPrivacy={
          isMacPlatform() && denied
            ? () =>
                void api
                  .localSysStorageOpenPrivacy()
                  .catch((err) => setError(formatErr(err)))
            : undefined
        }
        onReveal={(value) =>
          void api
            .localSysStorageReveal(value)
            .catch((err) => setError(formatErr(err)))
        }
        revealLabel={
          os === "mac"
            ? "在访达中显示"
            : os === "win"
              ? "在资源管理器中显示"
              : "在文件管理器中显示"
        }
      />
    </Page>
  );
}
