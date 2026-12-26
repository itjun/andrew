import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/api";
import { detectAppOs } from "@/react/lib/platform";
import { Page } from "@/react/components/page";
import { SunburstView } from "../storage/sunburst-view";
import type { DiskSnapshot } from "../storage/disk-result";
import {
  findSunburstNode,
  graftSunburstNode,
  sunburstChildDepth,
} from "../storage/sunburst-tree";
import { SUNBURST_RINGS } from "../storage/sunburst-types";
import { FullDiskAccessDialog } from "./full-disk-access-dialog";
import { useLocalStorageScan } from "./use-local-storage-scan";
import { formatErr } from "@/utils/format";

export function LocalSunburstPage() {
  const [path, setPath] = useState("");
  const [lastLive, setLive] = useState<DiskSnapshot["tree"]>();
  const [snapshot, setSnapshot] = useState<DiskSnapshot & { round: number }>();
  const [previous, setPrevious] = useState<DiskSnapshot>();
  const [isStopped, setStopped] = useState(false);
  const [round, setRound] = useState(0);
  const [start, setStart] = useState(0);
  const scan = useLocalStorageScan("sunburst", (result, isStop) => {
    setStopped(isStop && (result.state === "idle" || result.finishedAt * 1000 === snapshot?.time));
    if (!isStop) {
      setLive(undefined);
      setRound((i) => i + 1);
      setStart(Date.now());
    }
  });
  const { statusQuery: status, isPending, error, setError } = scan;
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
    queryFn: async () => {
      const tree = await api.localSysStorageSunburst("", SUNBURST_RINGS);
      // 状态轮询可能晚于目录树完成，末次增量也需排除未覆盖空间。
      const children = (tree.children || []).filter(
        (n) => !(n.isAggregate && n.name === "隐藏空间"),
      );
      return {
        ...tree,
        children,
        size: children.reduce((sum, n) => sum + n.size, 0),
      };
    },
    enabled: isRunning || (isDone && !isStopped),
    refetchInterval: isRunning ? 180 : false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
  });
  useEffect(() => {
    if (isRunning && root.data) setLive(root.data);
    if (!isRunning && !root.isLoading) setLive(undefined);
  }, [isRunning, root.data, root.isLoading]);
  const isCurrent = snapshot?.round === round && snapshot.time === finished;
  // 完整树到达前留在本轮，即使扫描结束得很快，还没收到第一帧。
  const isFinishing =
    isDone &&
    !isStopped &&
    !root.isError &&
    (!!lastLive || (round > 0 && !isCurrent));
  const isLive = isRunning || isFinishing;
  const live = isLive ? root.data ?? lastLive : undefined;
  const visibleSnapshot = isLive ? undefined : snapshot;
  useEffect(() => {
    if (!root.data || !isDone || isPending || isStopped) return;
    if (isCurrent) return;
    setPath("");
    setPrevious(snapshot);
    setSnapshot({
      round,
      tree: root.data,
      time: finished,
      elapsed: Math.max(0, finished - started),
    });
  }, [
    root.data,
    isCurrent,
    isDone,
    isPending,
    isStopped,
    round,
    finished,
    started,
    snapshot,
  ]);

  // 停止扫描时后端会恢复上次完整结果。仍用新轮次隔离迟到的请求。
  const target = useMemo(() => {
    if (!path || !snapshot || isLive || isPending || !isDone) return "";
    if (!isCurrent && !(isStopped && snapshot.time === finished)) return "";
    const node = findSunburstNode(snapshot.tree, path);
    if (!node) return null;
    if (node === snapshot.tree || node.isSubtreeLoaded || sunburstChildDepth(node) >= SUNBURST_RINGS) return "";
    return path;
  }, [path, snapshot, isLive, isPending, isDone, isCurrent, isStopped, finished]);
  const subtree = useQuery({
    queryKey: ["local-storage-subtree", round, finished, target, SUNBURST_RINGS],
    queryFn: () => api.localSysStorageSunburst(path, SUNBURST_RINGS),
    enabled: !!target,
    retry: false, networkMode: "always", gcTime: 0, structuralSharing: false,
    refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  useEffect(() => {
    if (target === null) setPath("");
    if (!target || !subtree.data || !snapshot) return;
    setSnapshot({
      ...snapshot,
      tree: graftSunburstNode(snapshot.tree, target, subtree.data),
    });
  }, [target, subtree.data, snapshot]);

  const issue =
    error ||
    s?.error ||
    (status.error || root.error || subtree.error
      ? formatErr(status.error || root.error || subtree.error)
      : undefined);
  const denied = s?.deniedDirs || 0;
  const os = detectAppOs();
  return (
    <Page heading={false} flush>
      <SunburstView
        scanID={String(round)}
        roots={s?.roots}
        volume={{
          mount: "",
          used: s?.containerUsed || 0,
          total: s?.containerTotal || 0,
          avail: s?.containerAvail || 0,
        }}
        snapshot={visibleSnapshot}
        previous={previous}
        currentPath={s?.currentPath}
        live={live}
        started={isLive ? start || started : undefined}
        files={s?.scannedFiles}
        scanned={live?.size ?? visibleSnapshot?.tree.size ?? s?.scannedBytes}
        isPending={
          isPending || status.isLoading || isFinishing || (isDone && root.isLoading)
        }
        isStopped={isStopped}
        path={isLive ? "" : path}
        onNavigate={setPath}
        onScan={scan.start}
        onStop={scan.stop}
        error={issue}
        warning={scan.warning}
        accessHint={scan.accessHint}
        facts={
          s
            ? [
                ...(s.fullDiskAccessSupported
                  ? [
                      [
                        "当前权限",
                        s.fullDiskAccessUnknown ? "暂时无法确认" : s.fullDiskAccess ? "可访问受保护目录" : "访问范围受限",
                      ] as [string, string],
                    ]
                  : []),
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
        onPrivacy={scan.needsAccess ? scan.manage : undefined}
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
      <FullDiskAccessDialog scan={scan} />
    </Page>
  );
}
