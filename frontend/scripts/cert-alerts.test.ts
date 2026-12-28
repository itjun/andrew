import { expect, test, mock } from "bun:test";

test("证书轮询默认覆盖所有主机，不依赖旧订阅配置", async () => {
  const scanned: string[] = [];
  let hosts = [{ name: "diteng-nginx", connectionId: "primary" }, { name: "other", connectionId: "secondary" }];
  let now = 100_000;
  let interval: (() => void) | undefined;
  mock.module("@/api", () => ({ api: {
    listHosts: async () => hosts,
    collectCertCheck: async (host: string, connectionId: string) => {
      scanned.push(host);
      if (connectionId === "unsupported") throw new Error("404");
      return { scanned: false };
    },
  } }));
  mock.module("@/utils/settingsAccess", () => ({ settingsAccess: () => ({
    isCertNotifySubscribed: () => false,
    hostsWithCertNotifySubs: () => [],
    isContentKindEnabled: () => true,
  }) }));
  mock.module("@/utils/alertNotify", () => ({ appendAndNotifyDesktop: async () => {} }));
  const realWindow = globalThis.window;
  const dateNow = Date.now;
  globalThis.window = { setInterval: (fn: () => void) => { interval = fn; return 1; } } as never;
  Date.now = () => now;
  const { startCertAlertPoll, stopCertAlertPoll } = await import("../src/utils/certAlerts");
  try {
    startCertAlertPoll((host, id) => hosts.some(h => h.name === host && h.connectionId === id));
    await Bun.sleep(0);
    expect(scanned.sort()).toEqual(["diteng-nginx", "other"]);
    hosts = [...hosts, { name: "new-host", connectionId: "unsupported" }];
    scanned.length = 0;
    now += 60_000;
    interval!();
    await Bun.sleep(0);
    expect(scanned.sort()).toEqual(["diteng-nginx", "new-host", "other"]);
    scanned.length = 0;
    now += 60_000;
    interval!();
    await Bun.sleep(0);
    expect(scanned.sort()).toEqual(["diteng-nginx", "other"]);
    hosts = [{ name: "new-host", connectionId: "replacement" }];
    scanned.length = 0;
    now += 60_000;
    interval!();
    await Bun.sleep(0);
    expect(scanned).toEqual(["new-host"]);
  } finally {
    stopCertAlertPoll();
    globalThis.window = realWindow;
    Date.now = dateNow;
    mock.restore();
  }
});
