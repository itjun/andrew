import { queryOptions, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, type monitor } from "@/api";
import { isConnectionLost } from "@/react/lib/host-connection-error";
import { isWindowsPlatform } from "@/react/lib/platform";
import { formatErr } from "@/utils/format";
import { getSftpLocation, saveSftpLocation } from "@/utils/sftpLocationState";

const empty: monitor.FileEntry[] = [];

export function useSftpDirectory(host: string, connectionId: string, side: "local" | "remote") {
  const isRemote = side === "remote";
  const [place, setPlace] = useState(() => {
    const saved = getSftpLocation(connectionId);
    return isRemote
      ? { cwd: saved.remoteCwd, home: saved.remoteHome, back: saved.remoteBack, forward: saved.remoteFwd }
      : { cwd: saved.localCwd, home: saved.localHome, back: saved.localBack, forward: saved.localFwd };
  });
  const options = {
    gcTime: 0, networkMode: "always" as const,
    refetchOnWindowFocus: false, refetchOnReconnect: false,
    retry: (count: number, error: unknown) => isRemote && count === 0 && isConnectionLost(error),
    retryDelay: 250,
  };
  const homeQuery = queryOptions({
    ...options, queryKey: ["sftp-home", host, connectionId, side], staleTime: Infinity,
    queryFn: async () => isRemote ? normalizeRemote(await api.sftpHomeDir(host, connectionId)) : api.localHomeDir(),
  });
  // 从磁盘或组件页直达某个目录时，用户根目录可以独立读取，不阻塞列表。
  const isDirect = !!place.cwd && !place.home;
  const lookup = useQuery({ ...homeQuery, enabled: isDirect });
  const directory = useQuery({
    ...options, queryKey: ["sftp-directory", host, connectionId, side, place.cwd],
    enabled: !!connectionId,
    queryFn: async ({ signal, client }) => {
      const cwd = place.cwd || place.home || await client.fetchQuery({ ...homeQuery, retry: false });
      signal.throwIfAborted();
      const entries = isRemote ? await api.listSftp(host, cwd, connectionId) : await api.listLocalDir(cwd);
      return { cwd, entries };
    },
    structuralSharing: false,
  });
  const { data, isSuccess, isFetching } = directory;
  const home = place.home || lookup.data || "";
  const cwd = data?.cwd || place.cwd;
  const error = directory.error ?? (isDirect ? lookup.error : null);

  async function onRefresh() {
    // 直接跳转时列表可以先显示，手动刷新则要等用户目录也有结果。
    const [listing, userHome] = await Promise.all([
      directory.refetch({ cancelRefetch: false }),
      isDirect && !lookup.isSuccess ? lookup.refetch({ cancelRefetch: false }) : undefined,
    ]);
    return listing.isSuccess && (!userHome || userHome.isSuccess);
  }

  // 可以显示正在尝试的路径，只有成功读到该目录后才写回主机的浏览历史。
  useEffect(() => {
    if (!isSuccess || isFetching) return;
    saveSftpLocation(connectionId, isRemote
      ? { remoteCwd: cwd, remoteHome: home, remoteBack: place.back, remoteFwd: place.forward }
      : { localCwd: cwd, localHome: home, localBack: place.back, localFwd: place.forward });
  }, [connectionId, isRemote, isSuccess, isFetching, cwd, home, place]);

  function navigate(path: string | undefined, direction?: "back" | "forward") {
    if (!path) return;
    const next = isRemote ? normalizeRemote(path) : normalizeLocal(path, home);
    if (next === cwd) return;
    const current = isSuccess && cwd ? [cwd] : [];
    const back = direction === "back" ? place.back.slice(0, -1) : [...place.back, ...current];
    const forward = direction === "back" ? [...place.forward, ...current] : direction === "forward" ? place.forward.slice(0, -1) : [];
    // 读取失败或尚未返回时，点面包屑也能回到栈顶。不能让后退或前进指向自己。
    if (back[back.length - 1] === next) back.pop();
    if (forward[forward.length - 1] === next) forward.pop();
    setPlace({ cwd: next, home, back, forward });
  }

  return {
    cwd, homePath: home,
    entries: isSuccess ? data.entries : empty,
    loading: isFetching,
    error: error ? formatErr(error) : "",
    isReady: isSuccess && !isFetching,
    canBack: place.back.length > 0,
    canForward: place.forward.length > 0,
    onNavigate: navigate,
    onBack: () => navigate(place.back[place.back.length - 1], "back"),
    onForward: () => navigate(place.forward[place.forward.length - 1], "forward"),
    onRefresh,
    refetch: directory.refetch,
  };
}

export function normalizeRemote(raw: string) {
  let value = raw || "";
  if (!value) return "/";
  if (!value.startsWith("/")) value = `/${value}`;
  value = value.replace(/\/{2,}/g, "/");
  if (value.length > 1 && value.endsWith("/")) value = value.slice(0, -1);
  return value;
}

function normalizeLocal(value: string, home: string) {
  if (!value) return home || "/";
  if (value === "~") return home || value;
  if (isWindowsPlatform()) {
    const path = value.replace(/\//g, "\\");
    if (/^[A-Za-z]:$/.test(path)) return path + "\\";
    return path.startsWith("~\\") ? home + path.slice(1) : path;
  }
  return value.startsWith("~/") ? home + value.slice(1) : value;
}
