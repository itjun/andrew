import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, type monitor } from "@/api";
import { isWindowsPlatform } from "@/react/lib/platform";
import { formatErr } from "@/utils/format";
import { getSftpLocation, saveSftpLocation } from "@/utils/sftpLocationState";

const empty: monitor.FileEntry[] = [];

export function useSftpDirectory(host: string, side: "local" | "remote") {
  const isRemote = side === "remote";
  const [place, setPlace] = useState(() => {
    const saved = getSftpLocation(host);
    return isRemote
      ? { cwd: saved.remoteCwd, home: saved.remoteHome, back: saved.remoteBack, forward: saved.remoteFwd }
      : { cwd: saved.localCwd, home: saved.localHome, back: saved.localBack, forward: saved.localFwd };
  });
  const directory = useQuery({
    queryKey: ["sftp-directory", host, side, place.cwd],
    queryFn: async ({ signal, client, queryKey }) => {
      // 初次打开的查询键没有路径。刷新时沿用已经解析的根目录，避免再次请求或跳到别处。
      let home = place.home || client.getQueryData<{ home: string }>(queryKey)?.home || "";
      if (!home && (!isRemote || !place.cwd)) {
        home = isRemote ? normalizeRemote(await api.sftpHomeDir(host)) : await api.localHomeDir();
        signal.throwIfAborted();
      }
      const cwd = place.cwd || home;
      const entries = isRemote ? await api.listSftp(host, cwd) : await api.listLocalDir(cwd);
      return { cwd, home, entries };
    },
    gcTime: 0, structuralSharing: false, networkMode: "always",
    refetchOnWindowFocus: false, refetchOnReconnect: false,
    retry: (count, error) => isRemote && count === 0 && remoteConnDead(error),
    retryDelay: 250,
  });
  const { data, isSuccess, isFetching } = directory;
  const { cwd, home } = data ?? place;

  // 可以显示正在尝试的路径，只有成功读到该目录后才写回主机的浏览历史。
  useEffect(() => {
    if (!isSuccess || isFetching) return;
    saveSftpLocation(host, isRemote
      ? { remoteCwd: cwd, remoteHome: home, remoteBack: place.back, remoteFwd: place.forward }
      : { localCwd: cwd, localHome: home, localBack: place.back, localFwd: place.forward });
  }, [host, isRemote, isSuccess, isFetching, cwd, home, place]);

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
    error: directory.isError ? formatErr(directory.error) : "",
    isReady: isSuccess && !isFetching,
    canBack: place.back.length > 0,
    canForward: place.forward.length > 0,
    onNavigate: navigate,
    onBack: () => navigate(place.back[place.back.length - 1], "back"),
    onForward: () => navigate(place.forward[place.forward.length - 1], "forward"),
    onRefresh: () => directory.refetch({ cancelRefetch: false }),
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

function remoteConnDead(err: unknown) {
  const text = formatErr(err).toLowerCase();
  return (
    text.includes("eof") ||
    text.includes("closed") ||
    text.includes("reset") ||
    text.includes("broken pipe") ||
    text.includes("会话创建失败") ||
    text.includes("connection lost")
  );
}
