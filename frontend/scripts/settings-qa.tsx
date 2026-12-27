/** Dev-only fixture: actual settings/shell components, isolated in-memory native APIs. */
import React from "react";
import { createRoot } from "react-dom/client";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api } from "@/api";
import "@/react/styles/globals.css";

const params = new URLSearchParams(location.search);
const os = params.get("os") || "mac";
Object.defineProperty(navigator, "platform", { configurable: true, value: os === "mac" ? "MacIntel" : os === "win" ? "Win32" : "Linux x86_64" });
Object.defineProperty(navigator, "userAgent", { configurable: true, value: os === "mac" ? "Macintosh" : os === "win" ? "Windows NT 10.0" : "Linux" });
localStorage.setItem("1pannel-react-nav", JSON.stringify({ workspace: "remote", settingsOpen: true, settingsSection: params.get("section") || "look" }));
if (params.has("offline")) onlineManager.setOnline(false);
let startupWrites = 0;
let launchAtLogin = params.get("startup") !== "off";
let operation = "尚无原生写入";
let fontReads = 0;
const record = (value: string) => { operation = value; window.dispatchEvent(new Event("settings-qa-operation")); };
Object.assign(api, {
  listHosts: async () => [], listGroups: async () => [], listHostIcons: async () => [],
  listAlertHistory: async () => [],
  getPanelConfigOverview: async () => ({}),
  getMyEgress: async () => ({ ip: "203.0.113.8", location: "本机出口示例" }),
  getPanelConfigStatus: async () => ({ needsReview: false }),
  getLaunchAtLoginState: async () => ({ enabled: launchAtLogin, supported: true, reason: "" }),
  setLaunchAtLogin: async (value: boolean) => {
    document.documentElement.dataset.startupWrites = String(++startupWrites);
    if (params.has("slow-startup")) await (window as Window & { pendingStartup?: () => Promise<void> }).pendingStartup?.();
    if (params.has("startup-error")) throw new Error("系统拒绝更改开机启动");
    launchAtLogin = value;
    record(`开机启动：${value}`);
    return { enabled: launchAtLogin, supported: true, reason: "" };
  },
  listTerminalApps: async () => [
    { id: "default", name: os === "mac" ? "Terminal" : os === "win" ? "Windows Terminal" : "GNOME Terminal", default: true, supportsWindow: true },
    { id: "other", name: os === "mac" ? "iTerm2" : os === "win" ? "PowerShell" : "Konsole", supportsWindow: false },
  ],
  getAppInfo: async () => ({ appName: "Andrew", description: "桌面运维工作台", version: "开发版", os: os === "mac" ? "darwin" : os === "win" ? "windows" : "linux", arch: "arm64", copyright: "Andrew", goVersion: "go1.25", commit: "本地验证", agentVer: "1.0" }),
  setThemeAppearance: async () => {},
  setNotifySubs: async () => {},
  listSystemFonts: async () => {
    document.documentElement.dataset.fontReads = String(++fontReads);
    if (params.has("many")) return Array.from({ length: 500 }, (_, i) => ({
      family: "Demo " + String(i).padStart(3, "0"), monospace: i % 2 === 0,
    }));
    return [{ family: "Fixture Sans", monospace: false }, { family: "Fixture Mono", monospace: true }];
  },
  getUpdateState: async () => ({ enabled: true, autoCheck: true, status: "idle", latest: "1.0.0" }),
  checkUpdate: async () => ({ enabled: true, autoCheck: true, status: "idle", latest: "1.0.0", lastChecked: new Date().toISOString() }),
  setUpdateAutoCheck: async (value: boolean) => record(`自动更新：${value}`),
  openExternalURL: async () => record("外部链接"),
});
const { updateSettings } = await import("@/react/state/settings");
if (params.has("theme")) updateSettings({ appearance: params.get("theme") as "light" | "dark" | "system" });
const { setUpdateState } = await import("@/react/state/app-update");
setUpdateState({ enabled: true, autoCheck: true, status: "idle", latest: "1.0.0" } as never);
const { SessionProvider, useSession } = await import("@/react/state/session");
const { PageRefreshProvider } = await import("@/react/state/page-refresh");
const { WorkspaceLayout } = await import("@/react/components/workspace-layout");
const { SettingsPage } = await import("@/react/pages/settings-page");
const { useThemeKey } = await import("@/react/lib/use-theme-mode");
const { ChartHost, lineOption } = await import("@/react/components/monitor/charts");
const { ResourceRing } = await import("@/react/components/ui/resource-ring");
const { Meter } = await import("@/react/components/ui/meter");

function PaletteMonitorFixture() {
  const theme = useThemeKey();
  const option = React.useMemo(() => lineOption(["12:00", "12:05", "12:10", "12:15", "12:20", "12:25"], [
    { name: "接收", direction: "read", data: [80, 160, 130, 210, 170, 220] },
    { name: "发送", direction: "write", data: [35, 70, 50, 95, 65, 110] },
  ]), [theme]);
  return <div style={{ padding: 24 }}>
    <h1 className="text-xl font-semibold">主机概览</h1>
    <p className="text-sm text-muted">示例数据</p>
    <div className="flex justify-between gap-4 py-6">
      {[{ label: "CPU", value: 32 }, { label: "内存", value: 68 }, { label: "磁盘", value: 87 }, { label: "负载", value: 24 }].map(({ label, value }) => <div key={label} className="text-center">
        <ResourceRing value={value} label={label} valueText={`${value}%`}><strong>{value}%</strong></ResourceRing><span>{label}</span>
      </div>)}
    </div>
    <h2 className="text-base font-semibold">网络流量</h2>
    <ChartHost option={option} height={240} />
    <output className="sr-only" aria-label="图表配色">{JSON.stringify(option.color)}</output>
    <div className="flex items-center gap-4 py-6"><span>磁盘使用</span><Meter value={87} segments={20} /></div>
  </div>;
}

function Fixture() {
  const [isMonitor, setIsMonitor] = React.useState(params.has("sample"));
  const session = useSession();
  const [last, setLast] = React.useState(operation);
  React.useEffect(() => {
    const changed = () => setLast(operation);
    window.addEventListener("settings-qa-operation", changed);
    return () => window.removeEventListener("settings-qa-operation", changed);
  }, []);
  return <>
    <WorkspaceLayout>
      <div className="min-h-0 min-w-0 flex-1">
        {session.settingsOpen && !isMonitor ? <SettingsPage /> : <PaletteMonitorFixture />}
      </div>
    </WorkspaceLayout>
    <button className="absolute bottom-4 z-30 bg-surface p-2 text-sm text-accent" style={{ right: "1rem" }} onClick={() => { session.openSettings(true); setIsMonitor(!isMonitor); }}>{isMonitor ? "返回外观设置" : "查看监控示例"}</button>
    <output className="sr-only" aria-label="隔离操作结果">{last}</output>
    <output className="sr-only" aria-label="导航历史分区">{session.settingsSection}</output>
  </>;

}
const root = createRoot(document.getElementById("app")!);
import.meta.hot?.dispose(() => root.unmount());
root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SessionProvider><PageRefreshProvider><Fixture /></PageRefreshProvider></SessionProvider></QueryClientProvider>);
