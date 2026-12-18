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
  // 完整树到达前留在本轮，即使扫描结束得很快，还没收到第一帧。
  const isFinishing =
    isDone &&
    !isStopped &&
    !root.isError &&
    (!!lastLive || (round > 0 && snapshot?.time !== finished));
  const isLive = isRunning || isFinishing;
  const live = isLive ? root.data ?? lastLive : undefined;
  const visibleSnapshot = isLive ? undefined : snapshot;
  const applied = useRef("");
  useEffect(() => {
    if (!root.data || !isDone || isPending || isStopped) return;
    const id = round + "-" + finished;
    if (applied.current === id) return;
    applied.current = id;
    filled.current.clear();
    setPath("");
    setPrevious(snapshot);
    setSnapshot({
      tree: root.data,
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
    // 等完整树替换实时树后再下钻。
    if (
      !path ||
      !snapshot ||
      !isDone ||
      isLive ||
      isPending ||
      filled.current.has(path)
    )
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
  }, [snapshot, path, isDone, isLive, isPending]);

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
        setLive(undefined);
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
