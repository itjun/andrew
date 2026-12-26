import { Button } from "@/react/components/ui/button";
import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { menuNavigation, MenuItem } from "./ui/action-menu";
import { RailSelection } from "./rail-selection";
import { cn } from "@/react/lib/utils";
import { HOST_TOOLS, useSession, type Tool } from "@/react/state/session";
import { measuredToolIndices } from "@/utils/toolOverflow";

// 可见标签和离屏量尺共用同一套尺寸。字号变更后，溢出菜单立即按实测宽度重新分配。
const toolTab = "workbench-tab relative flex h-full w-(--workbench-tab-width) min-w-(--workbench-tab-width) flex-none cursor-pointer items-center justify-center px-3 text-[length:var(--app-font-size,14px)] whitespace-nowrap text-muted transition-[color] duration-(--duration-base) ease-standard focus-visible:-outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none";
const moreTab = "workbench-more flex h-full w-(--workbench-tab-width) min-w-(--workbench-tab-width) flex-none cursor-pointer items-center justify-center gap-1.5 px-2.5 text-[length:var(--app-font-size,14px)] text-muted transition-[color,background-color] duration-(--duration-base) ease-standard focus-visible:-outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none";
const inactiveTab = "hover:bg-item-hover hover:text-ink active:bg-item-hover active:text-ink";

export function HostToolTabs() {
  const session = useSession();
  const frame = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const selected = session.activeTool;
  const pendingFocus = useRef<Tool | null>(null);
  useLayoutEffect(() => {
    // 从「更多」切换使用并发更新。等新标签真正进入可见区再回焦。
    if (pendingFocus.current !== selected) return;
    pendingFocus.current = null;
    frame.current?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
  }, [selected]);
  const [size, setSize] = useState({available: 0, widths: [] as number[], more: 76});
  const focusLast = useRef(false);
  const [open, setOpen] = useState(false);
  const focusMenu = useCallback((menu: HTMLDivElement | null) => {
    if (!open || !menu) return;
    const last = focusLast.current && menu.querySelector<HTMLElement>('[role="menuitem"]:last-child');
    focusLast.current = false;
    (last || menu).focus({ preventScroll: true });
  }, [open]);
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = () => {
      if (!measureRef.current) return;
      setSize({available: el.clientWidth, widths: [...measureRef.current.querySelectorAll<HTMLElement>('[data-tool-size]')].map(node => node.getBoundingClientRect().width), more: measureRef.current.querySelector<HTMLElement>('[data-more-size]')?.getBoundingClientRect().width || 76});
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el); if (measureRef.current) observer.observe(measureRef.current);
    return () => observer.disconnect();
  }, []);
  const activeIndex = HOST_TOOLS.findIndex(tool => tool.id === selected);
  const visible = size.widths.length === HOST_TOOLS.length
    ? measuredToolIndices(size.widths, size.available, activeIndex, size.more)
    : [Math.max(0, activeIndex)];
  const hidden = HOST_TOOLS.filter((_, i) => !visible.includes(i));
  useEffect(() => {
    if (!hidden.length) setOpen(false);
  }, [hidden.length]);
  useEffect(() => setOpen(false), [session.activeHost, selected]);
  return (
    <div ref={frame} className="workbench-tabs pointer-events-auto relative mr-[calc(var(--window-controls-inset,0px)+16px)] flex h-full min-w-0 flex-1 items-stretch overflow-hidden [--workbench-tab-width:calc(var(--app-font-size,14px)*4+24px)] max-[1051px]:mr-[calc(var(--window-controls-inset,0px)+8px)]">
      <RailSelection horizontal selection={selected} />
      <Tabs.List aria-label="主机功能" className="relative flex min-w-0 items-stretch">
        {visible.map(i => {
          const tool = HOST_TOOLS[i];
          return (
            <Tabs.Trigger key={tool.id} value={tool.id} asChild>
              <Button variant="plain" className={cn(
                toolTab,
                selected === tool.id
                  ? "rounded-t-control font-semibold text-[color:var(--color-tab-selected-text,var(--color-info))] [.workbench-tabs:not([data-moving])_&]:bg-[var(--color-tab-selected,var(--color-surface))]"
                  : inactiveTab,
              )}>
                {tool.label}
              </Button>
            </Tabs.Trigger>
          );
        })}
      </Tabs.List>
      {!!hidden.length && (
        <Menu.Root open={open} onOpenChange={setOpen} modal={false}>
          <Menu.Trigger ref={moreRef} asChild>
            <Button variant="plain"
              className={cn(moreTab, open ? "rounded-t-control bg-item-selected font-semibold text-item-selected-text" : inactiveTab)}
              aria-label="更多主机工具"
              onKeyDown={(event) => {
                if (event.key === "ArrowUp") {
                  event.preventDefault();
                  focusLast.current = true;
                  setOpen(true);
                }
              }}>
              更多
              <ChevronDown size={14} />
            </Button>
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content loop align="start" sideOffset={4} collisionPadding={8}
              aria-label="更多主机工具"
              inert={!open}
              ref={focusMenu} {...menuNavigation(moreRef, setOpen)}
              onCloseAutoFocus={event => {
                if (pendingFocus.current || document.activeElement?.getAttribute("role") === "tab") event.preventDefault();
              }}
              className="react-popup motion-popup z-50 max-h-(--radix-dropdown-menu-content-available-height) min-w-40 overflow-auto rounded-panel border border-border bg-popover p-1 text-popover-foreground outline-none">
              {hidden.map((tool) => (
                <MenuItem key={tool.id} label={tool.label}
                  onClick={() => {
                    pendingFocus.current = tool.id;
                    session.setTool(tool.id);
                  }}
                  className="rounded-control text-sm focus-visible:outline-2 focus-visible:outline-accent-focus" />
              ))}
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      )}
      <div ref={measureRef} className="pointer-events-none invisible absolute top-0 left-0 flex h-full w-max gap-0 [contain:layout]" aria-hidden="true">
        {HOST_TOOLS.map(tool => <span data-tool-size className={toolTab} key={tool.id}>{tool.label}</span>)}
        <span data-more-size className={moreTab}>更多<ChevronDown size={14}/></span>
      </div>
    </div>
  );
}
