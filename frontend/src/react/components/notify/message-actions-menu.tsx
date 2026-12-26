import { Fragment } from "react";
import { ActionMenu, MenuItem } from "../ui/action-menu";
import { Separator } from "@/react/components/ui/separator";

export type MessageAction = {
  label: string;
  isDisabled?: boolean;
  isDanger?: boolean;
  isSeparated?: boolean;
  run: () => void;
};

export type MessageMenuTarget = {
  incidentId: string;
  anchor: HTMLElement;
  point?: { x: number; y: number };
};

/** 消息右键菜单（也支持键盘菜单快捷键）；操作对象由消息 ID 决定。 */
export function MessageActionsMenu({ target, label, items, onClose }: {
  target: MessageMenuTarget;
  label: string;
  items: MessageAction[];
  onClose: () => void;
}) {
  const first = items.findIndex(item => !item.isDisabled && !item.isDanger);
  return (
    <ActionMenu x={target.point?.x} y={target.point?.y} anchor={target.anchor} label={label} onClose={onClose}>
      {items.map((item, index) => (
        <Fragment key={item.label}>
          {item.isSeparated && index > 0 ? <Separator decorative={false} className="my-1 bg-line" /> : null}
          <MenuItem autoFocus={index === first} label={item.label} disabled={item.isDisabled} danger={item.isDanger} onClick={item.run}
            className="h-auto min-h-9 gap-2 py-2 text-[14px] whitespace-nowrap disabled:text-inherit disabled:opacity-50" />
        </Fragment>
      ))}
    </ActionMenu>
  );
}
