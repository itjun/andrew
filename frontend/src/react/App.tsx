import { WorkspaceLayout } from "@/react/components/workspace-layout";
import { HostNavigator } from "@/react/components/host-navigator";
import "@/react/styles/workbench.css";
import "@/react/styles/uiux.css";
import { DialogHost } from "@/react/components/ui/confirm-dialog";
import { FlashNotices } from "@/react/components/page";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { AgentInstallDialogHost } from "@/react/components/agent-install-dialog";
import { HostSetupDialogHost } from "@/react/components/host-setup-dialog";
import { HostRenameDialogHost } from "@/react/components/host-rename-dialog";
import { UpdateCheckFailDialog, UpdateDialog, UpdateResultDialog } from "@/react/components/update-dialog";
import { MOTION_MS, usePresence } from "@/react/lib/motion";
import { usePaintGate } from "@/react/lib/use-paint-gate";
import { GroupPage } from "@/react/pages/group-page";
import { HostCreateForm, HostEditForm } from "@/react/pages/host-form";
import { HostHomePage } from "@/react/pages/host-home";
import { PageRefreshProvider, usePageRefresh } from "@/react/state/page-refresh";
import { SessionProvider, useSession } from "@/react/state/session";
import { SidebarProvider } from "@/react/state/sidebar";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Events } from "@wailsio/runtime";
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "@/api";
import { initializeWindowTheme } from "@/react/state/window-theme";
import { startAppWatchAlertPoll, stopAppWatchAlertPoll } from "@/utils/appWatchAlerts";
import { startCertAlertPoll, stopCertAlertPoll } from "@/utils/certAlerts";
import { startHostResourceAlertPoll, stopHostResourceAlertPoll } from "@/utils/hostResourceAlerts";

// 重页（echarts / codemirror / 文件工具）延后加载，避免冷启动预取 ~2.7MB JS。
const ConfigDataPage = lazy(() =>
  import("@/react/pages/config-data").then((m) => ({ default: m.ConfigDataPage })),
);
const HostFilePage = lazy(() =>
  import("@/react/pages/host-files").then((m) => ({ default: m.HostFilePage })),
);
const HostToolPage = lazy(() =>
  import("@/react/pages/host-ops").then((m) => ({ default: m.HostToolPage })),
);
const AppStorePage = lazy(() =>
  import("@/react/pages/host-appstore").then((m) => ({ default: m.AppStorePage })),
);
const LocalPage = lazy(() =>
  import("@/react/pages/local").then((m) => ({ default: m.LocalPage })),
);
const NotifyPage = lazy(() =>
  import("@/react/pages/notify").then((m) => ({ default: m.NotifyPage })),
);
const SettingsPage = lazy(() =>
  import("@/react/pages/settings-page").then((m) => ({ default: m.SettingsPage })),
);
const SpeedtestPage = lazy(() =>
  import("@/react/pages/speedtest").then((m) => ({ default: m.SpeedtestPage })),
);

function PageFallback() {
  return (
    <div className="py-8 text-center text-sm text-muted" role="status">
      加载中…
    </div>
  );
}

const queryClient = new QueryClient();

const FOCUS_ALERT_STORAGE_KEY = "1pannel-focus-alert-id";
const FOCUS_ALERT_WINDOW_EVENT = "1pannel-focus-alert";

type CreatingState = { kind: "host" | "group"; groupId?: string };

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <PageRefreshProvider>
          <SidebarProvider>
            <Shell />
          </SidebarProvider>
        </PageRefreshProvider>
      </SessionProvider>
    </QueryClientProvider>
  );
}

function Shell() {
  useEffect(() => initializeWindowTheme(), []);
  const session = useSession();
  const [creating, setCreating] = useState<CreatingState | null>(null);
  const refresh = usePageRefresh();
  const refreshFlash = useFlashMessage();
  const isReloading = useRef(false);
  const editing = session.hosts.find((host) => host.name === session.editingHost) || null;
  const createOpen = !session.settingsOpen && !!creating;
  const editOpen = !session.settingsOpen && !!editing && !creating;
  const lastCreateRef = useRef(creating);
  if (creating) lastCreateRef.current = creating;
  const lastEditRef = useRef(editing);
  if (editing) lastEditRef.current = editing;
  const createPresence = usePresence(createOpen, MOTION_MS.slow);
  const editPresence = usePresence(editOpen, MOTION_MS.slow);
  const createState = creating ?? lastCreateRef.current;
  const editHost = editing ?? lastEditRef.current;

  function openCreateHost(groupId?: string) {
    session.setEditingHost("");
    setCreating({ kind: "host", groupId });
  }

  function openCreateGroup() {
    session.setEditingHost("");
    setCreating({ kind: "group" });
  }

  function closeCreate() {
    setCreating(null);
  }

  async function finishCreate() {
    setCreating(null);
    await session.refresh();
  }

  // 编辑打开时关掉创建抽屉，保持互斥
  useEffect(() => {
    if (session.editingHost && creating) {
      setCreating(null);
    }
  }, [session.editingHost, creating]);

  useEffect(() => {
    const offs = [
      // 系统通知点进来：切到通知工作区，并把定位 id 交给 NotifyPage
      Events.On(
        "alert-open-host",
        (ev: { data?: { host?: string; eventId?: string } }) => {
          const data = ev?.data || {};
          const eventId = (data.eventId || "").trim();
          session.setWorkspace("notify");
          if (eventId) {
            try {
              sessionStorage.setItem(FOCUS_ALERT_STORAGE_KEY, eventId);
            } catch {
              /* ignore */
            }
          }
          window.dispatchEvent(
            new CustomEvent(FOCUS_ALERT_WINDOW_EVENT, {
              detail: { host: data.host, eventId: data.eventId },
            }),
          );
          void api.focusMainWindow();
        },
      ),
    ];
    return () => offs.forEach((off) => off());
  }, [session]);

  useEffect(() => {
    startHostResourceAlertPoll();
    startAppWatchAlertPoll();
    startCertAlertPoll();
    return () => {
      stopHostResourceAlertPoll();
      stopAppWatchAlertPoll();
      stopCertAlertPoll();
    };
  }, []);

  // Radix Dialog 异常卸载可能留下 body pointer-events:none，导航时清掉假死
  useEffect(() => {
    function clearStuckPointerEvents() {
      if (document.body.style.pointerEvents !== "none") return;
      const openDialog = document.querySelector(
        '[role="dialog"][data-state="open"], [data-radix-dialog-content][data-state="open"]',
      );
      if (!openDialog) document.body.style.pointerEvents = "";
    }
    clearStuckPointerEvents();
    const id = requestAnimationFrame(clearStuckPointerEvents);
    return () => cancelAnimationFrame(id);
  }, [
    session.activeHost,
    session.activeTool,
    session.workspace,
    session.settingsOpen,
    session.homeView,
  ]);

  const dockMounted = createPresence.mounted || editPresence.mounted;

  return (
    <>
      <HostNavigator onReload={() => {
        if (isReloading.current || refresh.busy) return;
        isReloading.current = true;
        setCreating(null);
        session.setEditingHost("");
        refreshFlash.clear();
        void refresh.run().then((result) => {
          if (result !== "started") refreshFlash.showToast("刷新成功");
        }).catch(() => {
          refreshFlash.showError("刷新失败，请重试");
        }).finally(() => { isReloading.current = false; });
      }} />
      <FlashNotices flash={refreshFlash} />
      <WorkspaceLayout isEditing={dockMounted}>
          <div className="relative min-h-0 min-w-0 flex-1">
            {session.settingsOpen ? (
              <div key="settings" className="motion-fade-in h-full min-h-0">
                <Suspense fallback={<PageFallback />}>
                  <SettingsPage />
                </Suspense>
              </div>
            ) : (
              <WorkspaceBody onCreateHost={openCreateHost} onCreateGroup={openCreateGroup} />
            )}
            {dockMounted ? (
              <div className="absolute inset-0 z-20 flex justify-end">
                <button
                  type="button"
                  className="motion-overlay absolute inset-0 bg-scrim"
                  data-open={
                    createPresence.visible || editPresence.visible
                      ? "true"
                      : "false"
                  }
                  aria-label="关闭"
                  onClick={() => {
                    if (createOpen) closeCreate();
                    else session.setEditingHost("");
                  }}
                />
                {createPresence.mounted && createState ? (
                  <aside
                    className="edit-dock motion-drawer-panel relative z-10 flex flex-col"
                    data-open={createPresence.visible ? "true" : "false"}
                  >
                    <HostCreateForm
                      key={`${createState.kind}:${createState.groupId || ""}`}
                      kind={createState.kind}
                      defaultGroupId={createState.groupId}
                      onClose={closeCreate}
                      onDone={() => {
                        void finishCreate();
                      }}
                    />
                  </aside>
                ) : null}
                {editPresence.mounted && editHost ? (
                  <aside
                    className="edit-dock motion-drawer-panel relative z-10 flex flex-col"
                    data-open={editPresence.visible ? "true" : "false"}
                  >
                    <HostEditForm
                      key={editHost.name}
                      host={editHost}
                      onClose={() => session.setEditingHost("")}
                      onDone={async () => {
                        session.setEditingHost("");
                        await session.refresh();
                      }}
                    />
                  </aside>
                ) : null}
              </div>
            ) : null}
          </div>
      </WorkspaceLayout>
      <DialogHost />
      <HostSetupDialogHost />
      <AgentInstallDialogHost />
      <HostRenameDialogHost />
      <UpdateDialog />
      <UpdateCheckFailDialog />
      <UpdateResultDialog />
    </>
  );
}


function workspaceKey(session: ReturnType<typeof useSession>): string {
  if (session.workspace === "notify") return "notify";
  if (session.workspace === "config") return "config";
  if (session.workspace === "local") return "local";
  if (session.workspace === "speedtest") return "speedtest";
  // 主机工作区键稳定：切主机只换内容区，不整树卸载（避免应用等重页同步重挂卡死）
  if (session.activeHost) return "host";
  if (session.homeView === "group") return `group:${session.activeGroupId || ""}`;
  return "home";
}

function WorkspaceBody({
  onCreateHost,
  onCreateGroup,
}: {
  onCreateHost: (groupId?: string) => void;
  onCreateGroup: () => void;
}) {
  const session = useSession();
  const key = workspaceKey(session);
  let body: ReactNode;
  if (session.workspace === "notify") body = <NotifyPage />;
  else if (session.workspace === "config") body = <ConfigDataPage />;
  else if (session.workspace === "local") body = <LocalPage />;
  else if (session.workspace === "speedtest") body = <SpeedtestPage />;
  else if (session.activeHost) body = <HostWorkspace />;
  else if (session.homeView === "group")
    body = <GroupPage onCreateHost={onCreateHost} />;
  else {
    body = (
      <div className="flex h-full min-h-0 flex-col overflow-auto">
        <HostHomePage onCreateHost={onCreateHost} onCreateGroup={onCreateGroup} />
      </div>
    );
  }
  const needsSuspense =
    session.workspace === "notify" ||
    session.workspace === "config" ||
    session.workspace === "local" ||
    session.workspace === "speedtest" ||
    !!session.activeHost;
  return (
    <div key={key} className="motion-fade-in h-full min-h-0">
      {needsSuspense ? <Suspense fallback={<PageFallback />}>{body}</Suspense> : body}
    </div>
  );
}

function HostWorkspace() {
  const session = useSession();
  const host = session.activeHost;
  const tool = session.activeTool;
  const fileTool =
    tool === "files" ||
    tool === "nginx" ||
    tool === "apt" ||
    tool === "hosts";
  // 终端 / 代码编辑器 / 图表页只淡入，避免整页 X 轴平移拖垮 canvas
  const heavyPane =
    fileTool ||
    tool === "overview" ||
    tool === "monitor" ||
    tool === "apps";
  const paneClass = heavyPane ? "motion-fade-in" : "motion-axis-x-in";
  const paneKey = `${host}:${tool}`;
  // 先画壳再挂重页：侧栏 / 通栏标签在闸门打开前仍可点
  const isPaneReady = usePaintGate(paneKey);
  return (
    <div className="workspace-host flex h-full min-h-0 min-w-0 flex-col">
      <div key={paneKey} className={`flex min-h-0 flex-1 flex-col ${paneClass}`}>
        {!isPaneReady ? (
          <div className="py-8 text-center text-sm text-muted" role="status">
            加载中…
          </div>
        ) : tool === "appstore" ? (
          <AppStorePage host={host} />
        ) : fileTool ? (
          <HostFilePage host={host} tool={tool} />
        ) : (
          <HostToolPage host={host} tool={tool} />
        )}
      </div>
    </div>
  );
}
