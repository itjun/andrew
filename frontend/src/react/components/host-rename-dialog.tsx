import { create } from "zustand";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Label } from "@/react/components/ui/label";
import { Input } from "@/react/components/ui/input";
import { useRef, useState } from "react";
import { api } from "@/api";
import { Button } from "@/react/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from "@/react/components/ui/dialog";
import { useSession } from "@/react/state/session";
import { formatErr } from "@/utils/format";

const useTarget = create<string | null>(() => null);

export function openHostRename(host: string) {
  useTarget.setState(host, true);
}

function closeHostRename() {
  useTarget.setState(null, true);
}

export function HostRenameDialogHost() {
  const host = useTarget();
  return host ? <HostRenameDialog key={host} host={host} /> : null;
}

const renameSchema = z.object({
  name: z.string().trim().min(1, "请输入主机名称")
    .refine((name) => !/[\s*?#!"'\\]/u.test(name), "主机名称不能包含空白、通配符、注释字符、引号或反斜杠"),
});

function HostRenameDialog({ host }: { host: string }) {
  const session = useSession();
  const { register, watch, handleSubmit, setError, clearErrors, formState: { errors, isSubmitting: busy } } =
    useForm({ resolver: zodResolver(renameSchema), defaultValues: { name: host } });
  const error = errors.name?.message ?? errors.root?.message;
  const saving = useRef(false);
  // 保存成功后若刷新失败，重试只刷新列表，不再提交旧名称。
  const [saved, setSaved] = useState(false);
  const nextName = watch("name").trim();

  const save = handleSubmit(async ({ name }) => {
    if (!saved && name === host) return;
    let renamed = saved;
    try {
      if (!saved) {
        await api.renameHost(host, name);
        renamed = true;
        setSaved(true);
        session.renameHostRefs(host, name);
      }
      await session.refresh();
      closeHostRename();
    } catch (err) {
      setError("root", { message: `${renamed ? "名称已保存，刷新失败：" : ""}${formatErr(err)}` });
    }
  });

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    saving.current = true;
    try {
      await save();
    } finally {
      saving.current = false;
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving.current) closeHostRename(); }}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>重命名主机</DialogTitle>
        <form onSubmit={submit}>
          <Label className="mt-5 block text-sm" htmlFor="host-rename-name">主机名称</Label>
          <Input
            id="host-rename-name"
            className="mt-2 h-9 w-full rounded-control px-3 text-sm text-ink disabled:text-muted"
            {...register("name", { onChange: () => clearErrors() })}
            disabled={busy || saved}
            onFocus={(event) => event.currentTarget.select()}
            aria-invalid={!!error}
            aria-describedby={error ? "host-rename-error" : undefined}
            autoFocus
          />
          {error ? <p id="host-rename-error" role="alert" className="mt-3 text-sm text-danger">{error}</p> : null}
          <DialogFooter>
            <Button type="button" variant="secondary" disabled={busy} onClick={closeHostRename}>取消</Button>
            <Button type="submit" variant="primary" disabled={busy || (!saved && (!nextName || nextName === host))}>
              {busy ? "保存中" : saved ? "重新刷新" : "保存"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
