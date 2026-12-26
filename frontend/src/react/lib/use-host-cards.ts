import { useEffect, useRef, useSyncExternalStore } from "react";
import { shallow } from "zustand/vanilla/shallow";
import { api } from "@/api";
import { HostCardPoller } from "@/utils/hostCardPoller";

const poller = new HostCardPoller((host, isDetailsIncluded) => api.getHostCardSnapshot(host, isDetailsIncluded));

type HostCardWatch = { names: string[]; visible: string[] | null };
const watches = new Map<symbol, HostCardWatch>();

function applyWatches() {
  const names = new Set<string>();
  const visible = new Set<string>();
  let isAllVisible = false;
  for (const watch of watches.values()) {
    for (const name of watch.names) names.add(name);
    if (watch.visible == null) isAllVisible = true;
    else for (const name of watch.visible) visible.add(name);
  }
  poller.setHosts([...names], isAllVisible ? null : [...visible]);
}

function syncActive() {
  poller.setActive(watches.size > 0 && document.visibilityState !== "hidden");
}

export function useHostCards(names: string[], visible: string[] | null = null) {
  const watchId = useRef(Symbol());
  const store = useSyncExternalStore(poller.subscribe, poller.getSnapshot, poller.getSnapshot);
  useEffect(() => {
    const previous = watches.get(watchId.current);
    if (previous && shallow(previous.names, names) && shallow(previous.visible, visible)) return;
    // 直接替换当前视口。先撤销再注册会误删仍在列表内的主机缓存和采集时间。
    watches.set(watchId.current, { names, visible });
    applyWatches();
  }, [names, visible]);
  useEffect(() => {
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
  return store;
}
