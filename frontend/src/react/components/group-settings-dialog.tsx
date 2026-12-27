import { zodResolver } from "@hookform/resolvers/zod";
import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { api, type groups } from "@/api";
import { Notice } from "@/react/components/page";
import { Button } from "@/react/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "@/react/components/ui/dialog";
import { Input } from "@/react/components/ui/input";
import { Label } from "@/react/components/ui/label";
import { groupNameSchema, verifyGroupRename } from "@/react/lib/group-name";
import { submitOnce } from "@/react/lib/submit-once";
import { useSession } from "@/react/state/session";
import { readSettings, updateSettings } from "@/react/state/settings";
import { formatErr } from "@/utils/format";

const schema = z.object({ name: groupNameSchema });
type PendingRename = { before: groups.Group[]; error: string };

export function GroupSettingsDialog({ id, name, isCompact, onClose, onSaved }: {
  id: string;
  name: string;
  isCompact?: boolean;
  onClose: () => void;
  onSaved: (nextId: string, warning?: string) => void;
}) {
  const session = useSession();
  const lock = useRef(false);
  const [saved, setSaved] = useState<{ id: string; warning?: string }>();
  const [unconfirmed, setUnconfirmed] = useState<PendingRename>();
  const { register, handleSubmit, setError, formState: { errors, isSubmitting } } =
    useForm({ resolver: zodResolver(schema), defaultValues: { name } });
  const error = errors.name?.message ?? errors.root?.message;

  const save = submitOnce(lock, handleSubmit(async ({ name: nextName }) => {
    if (!saved && session.isOrderLocked) return;
    // 改名后分组 ID 会变。刷新失败时再次保存只重试刷新，不能用旧 ID 再改一次。
    let nextId = saved?.id ?? "";
    let warning = saved?.warning;
    // 先只读核对，避免 refresh 在机柜 ID 迁移前反写旧顺序。
    async function verify(pending: PendingRename) {
      const state = verifyGroupRename(pending.before, await api.listGroups(), id, nextName);
      setUnconfirmed(undefined);
      if (state === "taken") throw new Error(pending.error);
      if (state === "renamed") {
        nextId = nextName;
        warning = `名称已保存，改名时报告错误：${pending.error}`;
      }
    }
    try {
      if (!saved && nextName !== name) {
        if (unconfirmed) await verify(unconfirmed);
        if (!nextId) {
          try {
            nextId = await api.renameGroup(id, nextName);
          } catch (error) {
            const pending = { before: session.groups, error: formatErr(error) };
            setUnconfirmed(pending);
            await verify(pending);
            if (!nextId) throw error;
          }
        }
        setSaved({ id: nextId, warning });
        if (nextId !== id) {
          const racks = readSettings().hostHomeRacks.map((rack) => ({
            ...rack, groups: rack.groups.map((item) => item === id ? nextId : item),
          }));
          updateSettings({ hostHomeRacks: racks });
        }
      }
      if (!await session.refresh()) throw new Error("请重新刷新分组列表");
      onClose();
      onSaved(nextId || id, warning);
    } catch (err) {
      const prefix = nextId ? "名称已保存，刷新失败：" : "保存失败：";
      setError("root", { message: prefix + formatErr(err) });
    }
  }));

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !lock.current) onClose(); }}>
      <DialogContent aria-busy={isSubmitting || undefined} aria-describedby={undefined}>
        <DialogTitle>分组设置</DialogTitle>
        <form onSubmit={save}>
          {error ? <div className="mt-3" role="alert"><Notice text={error} /></div> : null}
          <Label className={isCompact ? "mt-3 block" : "mt-4 block"}>
            <span className={isCompact ? "mb-1 block text-sm text-muted" : "mb-1.5 block text-sm text-muted"}>分组名称</span>
            <Input {...register("name")} className="h-9 w-full rounded-control px-3 text-sm text-ink"
              readOnly={isSubmitting || !!saved || !!unconfirmed} placeholder={isCompact ? undefined : "如 04-new-group"} />
          </Label>
          <DialogFooter>
            <Button type="button" disabled={isSubmitting} onClick={onClose}>取消</Button>
            <Button type="submit" variant="primary" disabled={isSubmitting || (!saved && session.isOrderLocked)}>{isSubmitting ? "保存中" : "保存"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
