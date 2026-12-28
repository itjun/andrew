import { WorkspaceLayout } from "@/react/components/workspace-layout";
import { HostNavigator } from "@/react/components/host-navigator";
import { DialogHost } from "@/react/components/ui/confirm-dialog";
import { FlashToaster } from "@/react/components/page";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { AgentInstallDialogHost } from "@/react/components/agent-install-dialog";
import { HostSetupDialogHost } from "@/react/components/host-setup";
import { UpdateCheckFailDialog, UpdateDialog, UpdateResultDialog } from "@/react/components/update-dialog";
import { AnimatePresence } from "motion/react";
import { chartEngineQuery } from "@/react/lib/chart-query";
import { usePaintGate } from "@/react/lib/use-paint-gate";
import { HostHomePage } from "@/react/pages/host-home";
import { PageRefreshProvider, usePageRefresh } from "@/react/state/page-refresh";
import { SessionProvider, useHostTarget, useSession } from "@/react/state/session";
import { useAlertFocus, type AlertFocus } from "@/react/lib/use-notification-history";
import { useNotifySave } from "@/react/state/settings";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Events } from "@wailsio/runtime";
import { lazy, Suspense, useEffect, useEffectEvent, useRef, type ReactNode } from "react";
import { api } from "@/api";
import { initializeWindowTheme } from "@/react/state/window-theme";
import { startAppWatchAlertPoll, stopAppWatchAlertPoll } from "@/utils/appWatchAlerts";
import { startCertAlertPoll, stopCertAlertPoll } from "@/utils/certAlerts";
import { startHostResourceAlertPoll, stopHostResourceAlertPoll } from "@/utils/hostResourceAlerts";

// 重页（echarts / codemirror / 文件工具）延后加载，避免冷启动预取 ~2.7MB JS。
const ConfigDataPage = lazy(() =>
  import("@/react/pages/config-data").then((m) => ({ default: m.ConfigDataPage })),
);
const GroupPage = lazy(() =>
  import("@/react/pages/group-page").then((m) => ({ default: m.GroupPage })),
);
const HostFormSheet = lazy(() =>
  import("@/react/pages/host-form").then((m) => ({ default: m.HostFormSheet })),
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

function PageFallback() {
  return (
    <div className="py-8 text-center text-sm text-muted" role="status">
      加载中…
    </div>
  );
}

const queryClient = new QueryClient();

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <PageRefreshProvider>
          <Shell />
        </PageRefreshProvider>
      </SessionProvider>
    </QueryClientProvider>
  );
}

function useNotifyError(key: "webhookError" | "writeError") {
  const error = useNotifySave(state => state[key]);
  const flash = useFlashMessage();
  useEffect(() => {
    if (!error) {
      flash.clearError();
      return;
    }
    flash.showError(error.message, () => {
      if (useNotifySave.getState()[key] === error) useNotifySave.setState({ [key]: undefined });
    });
  }, [flash, key, error]);
}

function Shell() {
  useEffect(() => initializeWindowTheme(), []);
  const session = useSession();
  const refresh = usePageRefresh();
  const refreshFlash = useFlashMessage();
  useNotifyError("webhookError");
  useNotifyError("writeError");
  const isReloading = useRef(false);
  const { hostForm, hostFormSaving } = session;

  // 监控和网络页一打开就需要绘图。其他页面只在用户打开图表弹窗时加载。
  const isChartPage = !session.settingsOpen && (
    (session.workspace === "local" && session.localSection === "monitor") ||
    (session.workspace === "remote" && !!session.activeHost && (session.activeTool === "monitor" || session.activeTool === "network"))
  );
  useEffect(() => {
    if (isChartPage) void queryClient.prefetchQuery(chartEngineQuery);
  }, [isChartPage]);

  function openCreateHost(groupId?: string) {
    session.openHostForm({ kind: "host", groupId });
  }

  function openCreateGroup() {
    session.openHostForm({ kind: "group" });
  }

  // 通知页尚未挂载时也保留最后一次点击，包括只有主机名的旧通知。
  const openAlert = useEffectEvent((target: AlertFocus) => {
    useAlertFocus.setState({ target });
    session.setWorkspace("notify");
  });
  useEffect(() => {
    const off = Events.On("alert-open-host", (event: { data?: AlertFocus }) => {
      openAlert(event.data || {});
      void api.focusMainWindow();
    });
    const onFocus = (event: Event) => openAlert((event as CustomEvent<AlertFocus>).detail || {});
    window.addEventListener("1pannel-focus-alert", onFocus);
    return () => {
      off();
      window.removeEventListener("1pannel-focus-alert", onFocus);
    };
  }, []);

  useEffect(() => {
    startHostResourceAlertPoll();
    startAppWatchAlertPoll();
    startCertAlertPoll(session.isCurrentConnection);
    return () => {
      stopHostResourceAlertPoll();
      stopAppWatchAlertPoll();
      stopCertAlertPoll();
    };
  }, [session.isCurrentConnection]);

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

  return (
    <>
      <HostNavigator onReload={() => {
        if (hostFormSaving.current || isReloading.current || refresh.busy) return;
        isReloading.current = true;
        session.closeHostForm();
        refreshFlash.clear();
        void refresh.run().then((result) => {
          if (result !== "started") refreshFlash.showToast("刷新成功");
        }).catch(() => {
          refreshFlash.showError("刷新失败，请重试");
        }).finally(() => { isReloading.current = false; });
      }} />
      <WorkspaceLayout isEditing={!!hostForm && !session.settingsOpen} dock={
        <Suspense fallback={null}>
          <AnimatePresence>
            {hostForm && (
              <HostFormSheet key={hostForm.id} target={hostForm} onClose={session.closeHostForm} />
            )}
          </AnimatePresence>
        </Suspense>
      }>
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
        </div>
      </WorkspaceLayout>
      <FlashToaster />
      <DialogHost />
      <HostSetupDialogHost />
      <Suspense fallback={null}>
        <AgentInstallDialogHost />
      </Suspense>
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
  return (
    <div key={key} className="motion-fade-in h-full min-h-0">
      <Suspense fallback={<PageFallback />}>{body}</Suspense>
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
  const { connectionId } = useHostTarget(host);
  // 应用页按连接隔离列表和操作，换机时保留只读的监视配置草稿。
  const paneKey = tool === "apps" ? `${host}:apps` : `${host}:${tool}:${connectionId}`;
  // 先画壳再挂重页：侧栏 / 通栏标签在闸门打开前仍可点
  const isPaneReady = usePaintGate(paneKey);
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <div key={paneKey} data-host-connection={connectionId} className={`flex min-h-0 flex-1 flex-col ${paneClass}`}>
        {!connectionId || !isPaneReady ? (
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
