import { Separator } from "@/react/components/ui/separator";
import { ActionMenu, MenuItem } from "./ui/action-menu";
export type HostContextMenuState = {
  host: string;
  hosts: string[];
  x: number;
  y: number;
};

/**
 * 侧栏主机右键菜单：只放主机操作，功能切换走主机页顶部的标签条（HostToolTabs）。
 * 单选和多选结构一样，多选时只能对单台生效的项置灰。
 */
type Props = {
  menu: HostContextMenuState | null;
  pinned: string[];
  onClose: () => void;
  onOpenInTerminal: (hosts: string[]) => void;
  onTogglePin: (host: string) => void;
  onEdit: (host: string) => void;
  onDisconnect: (hosts: string[]) => void;
};

export function HostContextMenu({
  menu,
  pinned,
  onClose,
  onOpenInTerminal,
  onTogglePin,
  onEdit,
  onDisconnect,
}: Props) {
  if (!menu) return null;
  const active = menu;
  const hosts = active.hosts.length > 0 ? active.hosts : [active.host];
  const batch = hosts.length > 1;
  const isPinned = pinned.includes(active.host);

  let title = active.host;
  if (batch) title = `已选 ${hosts.length} 台`;

  return (
    <ActionMenu x={menu.x} y={menu.y} onClose={onClose} className="min-w-[160px]">
      <div className="truncate px-3 py-1.5 text-sm font-semibold text-ink">{title}</div>
      <MenuItem
        label="打开终端"
        onClick={() => {
          onClose();
          onOpenInTerminal(hosts);
        }}
      />
      <MenuItem
        label={isPinned ? "取消置顶" : "置顶显示"}
        disabled={batch}
        onClick={() => {
          onClose();
          onTogglePin(active.host);
        }}
      />
      <MenuItem
        label="编辑主机"
        disabled={batch}
        onClick={() => {
          onClose();
          onEdit(active.host);
        }}
      />
      <Separator className="my-1" />
      <MenuItem
        label="断开连接"
        danger
        onClick={() => {
          onClose();
          onDisconnect(hosts);
        }}
      />
    </ActionMenu>
  );
}
