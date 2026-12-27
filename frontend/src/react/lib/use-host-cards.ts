import { useLayoutEffect, useMemo, useRef } from "react";
import { useStore } from "zustand";
import { shallow } from "zustand/vanilla/shallow";
import { api, type sshconfig } from "@/api";
import { selectAlertBands, useSettings } from "@/react/state/settings";
import { createHostCardSelector } from "@/utils/hostCardModel";
import { HostCardPoller } from "@/utils/hostCardPoller";

const poller = new HostCardPoller((host, isDetailsIncluded) => api.getHostCardSnapshot(host, isDetailsIncluded));

type Hosts = ReadonlyMap<string, sshconfig.HostConfig>;
type HostCardWatch = { hosts: Hosts; names: string[]; visible: string[] | null };
const watches = new Map<symbol, HostCardWatch>();

function applyWatches(hosts = watches.values().next().value?.hosts) {
  const names = new Set<string>();
  const visible = new Set<string>();
  let isAllVisible = false;
  for (const watch of watches.values()) {
    for (const name of watch.names) if (hosts?.has(name)) names.add(name);
    if (watch.visible == null) isAllVisible = true;
    else for (const name of watch.visible) visible.add(name);
  }
  poller.setHosts([...names], isAllVisible ? null : [...visible], hosts);
}

function syncActive() {
  poller.setActive(watches.size > 0 && document.visibilityState !== "hidden");
}

export function useHostCards(names: string[], visible: string[] | null, hosts: Hosts, latestVersion?: string) {
  const watchId = useRef(Symbol());
  const settings = useSettings(selectAlertBands);
  const select = useMemo(() => createHostCardSelector(names, latestVersion, settings), [names, latestVersion, settings]);
  useLayoutEffect(() => {
    const previous = watches.get(watchId.current);
    if (previous?.hosts === hosts && shallow(previous.names, names) && shallow(previous.visible, visible)) return;
    // 直接替换当前视口。先撤销再注册会误删仍在列表内的主机缓存和采集时间。
    watches.set(watchId.current, { names, visible, hosts });
    applyWatches(hosts);
  }, [names, visible, hosts]);
  useLayoutEffect(() => {
    const id = watchId.current;
    if (watches.size === 1) {
      document.addEventListener("visibilitychange", syncActive);
      syncActive();
    }
    return () => {
      watches.delete(id);
      if (!watches.size) {
        document.removeEventListener("visibilitychange", syncActive);
        syncActive();
      }
      applyWatches();
    };
  }, []);
  return useStore(poller.store, select);
}
