import { zodResolver } from "@hookform/resolvers/zod";
import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Notice } from "@/react/components/page";
import { Button } from "@/react/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "@/react/components/ui/dialog";
import { Input } from "@/react/components/ui/input";
import { Label } from "@/react/components/ui/label";
import { groupNameSchema } from "@/react/lib/group-name";
import { submitOnce } from "@/react/lib/submit-once";
import { useSession } from "@/react/state/session";
import { formatErr } from "@/utils/format";
import { verifyGroupRename } from "@/utils/hostRacks";

const schema = z.object({ name: groupNameSchema });

export function GroupSettingsDialog({ id, name, isCompact, onClose, onSaved }: {
  id: string;
  name: string;
  isCompact?: boolean;
  onClose: () => void;
  onSaved: (nextId: string, warning?: string) => void;
}) {
  const session = useSession();
  const lock = useRef(false);
  const [initialGroups] = useState(session.groups);
  const isRefreshed = initialGroups !== session.groups && initialGroups.some(group => group.id === id);
  const isReplaced = isRefreshed && !session.groups.some(group => group.id === id && (group.name || group.id) === name);
  const pending = session.pendingRename?.id === id ? session.pendingRename : undefined;
  const isBlocked = session.isOrderLocked && (!pending || session.loading);
  const { register, handleSubmit, setError, formState: { errors, isSubmitting } } =
    useForm({ resolver: zodResolver(schema), defaultValues: { name: pending?.name ?? name } });
  const error = errors.name?.message ?? errors.root?.message ??
    (pending?.isSaved && !isSubmitting ? "名称已保存，分组列表尚未同步。请点保存重新刷新。" : "");

  const save = submitOnce(lock, handleSubmit(async ({ name: nextName }) => {
    if (isBlocked) return;
    let result;
    try {
      // 配置同步可能先于用户重试。已迁移的分组只能核对结果，不能再拿旧 ID 改名。
      if (!pending && isRefreshed) {
        const checked = verifyGroupRename(initialGroups, session.groups, id, nextName);
        if (checked === "renamed") {
          onClose();
          onSaved(nextName);
          return;
        }
        if (checked === "changed") throw new Error("分组信息已变化，请刷新列表后核对");
      }
      if (pending || nextName !== name) {
        result = await session.renameGroup(id, nextName);
      }
      if (!await session.refresh()) throw new Error("请重新刷新分组列表");
      onClose();
      onSaved(result?.id || id, result?.warning);
    } catch (err) {
      const prefix = result ? "名称已保存，刷新失败：" : "保存失败：";
      setError("root", { message: prefix + formatErr(err) });
    }
  }));

  return (
    <Dialog open onOpenChange={(isOpen) => { if (!isOpen && !lock.current) onClose(); }}>
      <DialogContent aria-busy={isSubmitting || undefined} aria-describedby={undefined}>
        <DialogTitle>分组设置</DialogTitle>
        <form onSubmit={save}>
          {error ? <div className="mt-3" role="alert"><Notice text={error} /></div> : null}
          <Label className={isCompact ? "mt-3 block" : "mt-4 block"}>
            <span className={isCompact ? "mb-1 block text-sm text-muted" : "mb-1.5 block text-sm text-muted"}>分组名称</span>
            <Input {...register("name")} className="h-9 w-full rounded-control px-3 text-sm text-ink"
              readOnly={isSubmitting || !!pending || isReplaced} placeholder={isCompact ? undefined : "如 04-new-group"} />
          </Label>
          <DialogFooter>
            <Button type="button" disabled={isSubmitting} onClick={onClose}>取消</Button>
            <Button type="submit" variant="primary" disabled={isSubmitting || isBlocked}>{isSubmitting ? "保存中" : "保存"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
