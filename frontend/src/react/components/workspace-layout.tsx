import * as Tabs from "@radix-ui/react-tabs";
import { useLayoutEffect, type ReactElement, type ReactNode } from "react";
import { Group, Panel, Separator, usePanelRef } from "react-resizable-panels";
import { ModuleRail } from "./module-rail";
import { WorkspaceRail } from "./workspace-rail";
import { HostToolTabs } from "./host-tool-tabs";
import { useSettingsShortcut, useToolbarDoubleClickMaximize, WindowControls } from "./window-chrome";
import { detectAppOs } from "@/react/lib/platform";
import { useSession, type Tool } from "@/react/state/session";
import { WORKSPACE_DESIGNS } from "@/react/lib/workspace-design";
import { SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX, saveSidebarWidth, useSidebarWidths } from "@/react/state/sidebar";

/** 三端共用纵向布局；只有远程主机工具标签占用 C 顶部一行。 */
export function WorkspaceLayout({ children, dock, isEditing = false }: {
  children: ReactElement;
  dock?: ReactNode;
  isEditing?: boolean;
}) {
  const session = useSession();
  const appOs = detectAppOs();
  const module = session.settingsOpen ? "settings" : session.workspace;
  const panel = usePanelRef();
  const defaultWidth = WORKSPACE_DESIGNS[module].sidebarWidth;
  const width = useSidebarWidths(widths => widths[module] ?? defaultWidth);
  useLayoutEffect(() => {
    panel.current?.resize(width);
  }, [module, panel, width]);
  const isRemoteHostWorkspace = module === "remote" && !!session.activeHost;
  useToolbarDoubleClickMaximize(appOs === "linux");
  useSettingsShortcut();

  const content = (
    <section
      className="shell-content relative flex min-h-0 min-w-0 flex-1 flex-col"
      data-workspace-toolbar={isRemoteHostWorkspace ? "true" : undefined}
    >
      {isRemoteHostWorkspace ? (
        <header className="shell-app-toolbar box-border h-10 min-h-10 max-h-10 shrink-0 py-0 glass-chrome drag-region flex min-w-0 items-center">
          <HostToolTabs />
        </header>
      ) : null}
      {appOs === "mac" ? null : (
        <div className="bg-surface in-data-workspace-toolbar:bg-transparent box-border h-10 min-h-10 max-h-10 shrink-0 py-0 absolute top-0 right-0 z-30 flex items-center pr-1">
          <WindowControls />
        </div>
      )}
      <main className="glass-chrome-main relative flex min-h-0 min-w-0 flex-1">
        {isRemoteHostWorkspace ? (
          <Tabs.Content value={session.activeTool} asChild tabIndex={-1}>{children}</Tabs.Content>
        ) : children}
        {/* 切换工具或临时进入设置时只替换页面，保留编辑中的抽屉。 */}
        {dock}
      </main>
    </section>
  );

  return <div className="react-root relative flex h-full min-h-0" data-os={appOs} data-module={module} data-edit={isEditing ? "open" : undefined}>
    <ModuleRail />
    <Group
      orientation="horizontal"
      className="shell-columns relative min-h-0 min-w-0 flex-1"
      resizeTargetMinimumSize={{ coarse: 20, fine: 8 }}
      onLayoutChanged={(_, { isUserInteraction }) => {
        if (isUserInteraction && panel.current)
          saveSidebarWidth(module, panel.current.getSize().inPixels);
      }}
    >
      <Panel
        id="workspace-sidebar"
        panelRef={panel}
        defaultSize={defaultWidth}
        minSize={SIDEBAR_WIDTH_MIN}
        maxSize={SIDEBAR_WIDTH_MAX}
        groupResizeBehavior="preserve-pixel-size"
        className="workspace-sidebar flex min-h-0 min-w-0 border-r border-line bg-sidebar"
        style={{ overflow: "hidden" }}
      >
        <WorkspaceRail />
      </Panel>
      <Separator
        className="relative z-20 w-0 outline-none before:absolute before:inset-y-0 before:-left-1 before:w-2"
        disableDoubleClick
        onDoubleClick={() => saveSidebarWidth(module, defaultWidth)}
        aria-label="调整侧栏宽度"
        aria-valuetext={`${width} 像素`}
        data-tip="拖动调整宽度，双击恢复默认"
        onKeyDownCapture={event => {
          // 保留原来的十像素步长和 Home 恢复模块默认宽度的行为。
          const next = event.key === "ArrowLeft" ? width - 10
            : event.key === "ArrowRight" ? width + 10
            : event.key === "Home" ? defaultWidth
            : event.key === "End" ? SIDEBAR_WIDTH_MAX : undefined;
          if (next === undefined) return;
          event.preventDefault();
          if (!event.metaKey && !event.ctrlKey && !event.altKey) saveSidebarWidth(module, next);
        }}
      />
      <Panel className="flex min-h-0 min-w-0 flex-col" style={{ overflow: "hidden" }}>
        <Tabs.Root value={session.activeTool} onValueChange={tool => session.setTool(tool as Tool)} asChild>
          {content}
        </Tabs.Root>
      </Panel>
    </Group>
  </div>;
}
