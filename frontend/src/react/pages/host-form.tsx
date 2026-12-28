import { X } from "lucide-react";
import { groupNameSchema } from "@/react/lib/group-name";
import { submitOnce } from "@/react/lib/submit-once";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/react/components/ui/button";
import { Input } from "@/react/components/ui/input";
import { Textarea } from "@/react/components/ui/textarea";
import { useEffect, useState } from "react";
import { api } from "@/api";
import { DistroBadge } from "@/react/components/distro-badge";
import { Notice } from "@/react/components/page";
import { SheetLayer, SheetOverlay, SheetPanel } from "@/react/components/ui/sheet";
import { Select } from "@/react/components/ui/select";
import { UNGROUPED_ID, useSession, type HostFormTarget } from "@/react/state/session";
import { CONNECTION_CHANGED } from "@/react/lib/host-queries";
import { normalizeHostPort, saveHostRename } from "@/react/state/settings";
import { formatErr } from "@/utils/format";

const EDIT_INPUT =
  "h-9 w-full rounded-control px-3 text-sm text-ink disabled:text-muted";
const DOCK_SAVE_BUTTON =
  "h-10 w-full rounded-control bg-primary text-sm font-semibold text-on-accent disabled:cursor-not-allowed disabled:opacity-60";

const requiredMessage = "别名、地址、用户、密码不能为空";
const fields = z.object({
  name: z.string().trim(),
  hostName: z.string().trim(),
  user: z.string().trim(),
  password: z.string(),
  groupId: z.string().trim(),
  note: z.string().trim(),
  port: z.string(),
});
const hostSchema = fields.refine(
  ({ name, hostName, user, password }) => !!(name && hostName && user && password),
  { path: ["name"], message: requiredMessage },
);
const groupSchema = fields.extend({ name: groupNameSchema });
type HostFields = z.infer<typeof fields>;

/** 保存成功后验证结果（密码验证/公钥状态）在抽屉内联展示的时长 */
const SUCCESS_PAUSE_MS = 1100;

/** 分组下拉：空字符串表示未分组 */
function GroupSelect({
  value,
  onChange,
  className,
  disabled,
}: {
  value: string;
  onChange: (groupId: string) => void;
  className?: string;
  disabled?: boolean;
}) {
  const session = useSession();
  const groups = [...session.groups].sort((a, b) => a.order - b.order);

  return (
    <Select
      aria-label="分组"
      size="lg"
      className={className}
      value={value}
      disabled={disabled || session.isOrderLocked}
      onChange={onChange}
      options={[
        { value: "", label: "未分组" },
        ...groups.map((group) => ({ value: group.id, label: group.name })),
      ]}
    />
  );
}

function useHostForm(target: HostFormTarget, onClose: () => void) {
  const session = useSession();
  const { hostFormSaving } = session;
  const host = target.kind === "edit" ? target.host : null;
  const connectionId = host?.connectionId ?? "";
  const preferred = session.activeGroupId === UNGROUPED_ID ? "" : session.activeGroupId;
  const groupId = target.kind === "edit" ? session.groupIdOf(target.host.name) : target.groupId ?? preferred;
  const form = useForm<HostFields>({
    defaultValues: {
      name: host?.name ?? "", hostName: host?.hostName ?? "", user: host?.user ?? "root",
      password: "", note: host?.note ?? "", groupId, port: normalizeHostPort(host?.port),
    },
    resolver: zodResolver(target.kind === "group" ? groupSchema : hostSchema),
  });
  const { errors, isSubmitting } = form.formState;
  const { getFieldState, setValue } = form;
  const [success, setSuccess] = useState("");
  const [failure, setFailure] = useState<{ step: "assign" | "refresh"; connectionId: string } | null>(null);
  const failedStep = failure?.step ?? null;
  // 同步旧存储报错时，主存储可能已经成功。只以回读确认的分组为准。
  const fields = form.watch();
  const name = fields.name.trim();
  const isAssigned = failedStep === "assign" && !session.rackOrder && session.groupIdOf(name) === fields.groupId;
  const retry = isAssigned ? "refresh" : failedStep;
  const isRechecking = retry === "assign" && session.rackOrder === "unknown" && !session.loading;
  const isMembershipChange = !host || name !== host.name || fields.groupId !== groupId;
  const currentId = session.hostsByName.get(name)?.connectionId;
  const isStale = failedStep
    ? retry === "assign" && !isRechecking && !!currentId && currentId !== connectionId && currentId !== failure?.connectionId
    : !!host && (!connectionId || session.hostsByName.get(host.name)?.connectionId !== connectionId);
  const isBlocked = isStale || (session.isOrderLocked && !isRechecking && retry !== "refresh" && (isMembershipChange || retry === "assign"));

  useEffect(() => {
    if (host && !isStale && !failedStep && !getFieldState("groupId").isDirty) setValue("groupId", groupId);
  }, [host?.name, isStale, failedStep, groupId, getFieldState, setValue]);

  useEffect(() => {
    if (!host || isStale || failedStep) return;
    let isCancelled = false;
    void api.getHostPassword(host.name, connectionId).then(password => {
      if (!isCancelled && !getFieldState("password").isDirty) setValue("password", password || "");
    }).catch(() => {
      // 预填失败不影响用户手动输入。
    });
    return () => { isCancelled = true; };
  }, [host?.name, connectionId, isStale, failedStep, getFieldState, setValue]);

  // 主机写入、分组归属和列表刷新分别完成。后一步失败时只重试未完成的部分。
  const handleSave = submitOnce(hostFormSaving, form.handleSubmit(async values => {
    if (isBlocked) return;
    const { name, hostName, user, password, note, port, groupId: nextGroup } = values;
    let step = retry;
    let savedId = failure?.connectionId ?? "";
    let message = "";
    setSuccess("");
    try {
      const saveHost = async () => {
        if (host) {
          const recoveredId = await saveHostRename(host, { name, hostName, port, user }, async () => {
            ({ message, connectionId: savedId } = await api.updateHost({ name: host.name, newName: name, hostName, port: normalizeHostPort(port), user, password, note, connectionId }));
          });
          if (recoveredId) savedId = recoveredId;
          session.renameHostRefs(host.name, name);
        } else {
          ({ message, connectionId: savedId } = await api.addHost({ name, hostName, user, password, note }));
        }
        step = "assign";
        return savedId;
      };

      if (step !== "refresh") {
        if (target.kind === "group") {
          await api.upsertGroup({ id: "", name, parentId: "", order: 0, hosts: [] });
        } else if (step === "assign" || (host ? nextGroup !== groupId : !!nextGroup)) {
          await session.saveRackOrder({ kind: "move", host: name, groupId: nextGroup, connectionId: savedId }, step ? undefined : saveHost);
        } else {
          await saveHost();
        }
        step = "refresh";
      }
      if (message) {
        setSuccess(message);
        await new Promise(resolve => setTimeout(resolve, SUCCESS_PAUSE_MS));
      }
      await session.refresh();
      onClose();
    } catch (error) {
      setSuccess("");
      setFailure(step ? { step, connectionId: savedId } : null);
      let prefix = "";
      if (step === "assign") prefix = "主机已保存，";
      if (step === "refresh") prefix = "已保存，刷新失败，";
      form.setError("root", { message: prefix + formatErr(error) });
    }
  }));

  function close() {
    if (hostFormSaving.current) return;
    onClose();
  }

  return { form, fields, handleSave, close, success, retry, isSubmitting, isRechecking, isBlocked, error: isStale && !isSubmitting ? CONNECTION_CHANGED : errors.name?.message ?? errors.root?.message };
}

export function HostFormSheet({ target, onClose }: {
  target: HostFormTarget;
  onClose: () => void;
}) {
  const session = useSession();
  const { form, fields, handleSave, close, success, retry, isSubmitting, isRechecking, isBlocked, error } = useHostForm(target, onClose);
  const { name, hostName, user, password, groupId } = fields;
  const isGroup = target.kind === "group";
  const isEditing = target.kind === "edit";
  const isLocked = isSubmitting || !!retry;
  const isReady = !!name.trim() && (isGroup || !!(hostName.trim() && user.trim() && password));
  let title = "新建分组";
  let saveLabel = isSubmitting ? "保存中" : "保存";
  if (isEditing) {
    title = "编辑主机";
    saveLabel = isSubmitting ? "检查并保存中" : "检查并保存";
  } else if (!isGroup) {
    title = "添加主机";
    saveLabel = isSubmitting ? "连接中" : "测试并保存";
  }
  if (retry === "refresh" || isRechecking) saveLabel = isSubmitting ? "刷新中" : "重新刷新";
  else if (retry === "assign") saveLabel = isSubmitting ? "设置分组中" : "重新设置分组";

  return (
    <SheetLayer className={session.settingsOpen ? "hidden" : "absolute inset-0 z-20 flex justify-end overflow-clip"}>
      <SheetOverlay aria-label="关闭" disabled={isSubmitting} onClick={close} />
      <SheetPanel variant="dock">
        <form className="flex h-full min-h-0 flex-col" onSubmit={handleSave} noValidate>
          <div className="min-h-0 flex-1 overflow-auto px-5 pb-4 pt-5">
            <div className="host-form-heading mb-6 flex items-start gap-4">
              {isEditing && <DistroBadge osRelease={session.osRelease[target.host.name]} />}
              <div className="min-w-0 flex-1">
                <div className="text-lg font-semibold leading-tight text-ink">{title}</div>
                {isEditing && <div className="mt-0.5 truncate text-xs text-muted">{target.host.name}</div>}
              </div>
              <Button variant="icon" aria-label="关闭" disabled={isSubmitting} className="size-8" onClick={close}>
                <X size={16} aria-hidden />
              </Button>
            </div>

            {error ? (
              <div className="mb-4">
                <Notice text={error} />
              </div>
            ) : null}

            {success ? (
              <div className="mb-4">
                <Notice text={success} tone="success" />
              </div>
            ) : null}

            {isGroup ? (
              <section className="mb-5">
                <div className="mb-2 text-xs text-muted">分组名</div>
                <Input
                  className={EDIT_INPUT}
                  placeholder="如 04-new-group"
                  {...form.register("name")}
                  disabled={isLocked}
                  autoFocus
                />
              </section>
            ) : (
              <>
                <section className="mb-5">
                  <div className="mb-2 text-xs text-muted">地址</div>
                  <Input
                    className={EDIT_INPUT}
                    placeholder="IP / 域名"
                    {...form.register("hostName")}
                    disabled={isLocked}
                    autoFocus={!isEditing}
                  />
                </section>

                <section className="mb-5">
                  <div className="mb-2 text-xs text-muted">常规</div>
                  <div className="flex flex-col gap-2">
                    <Input
                      className={EDIT_INPUT}
                      placeholder="别名"
                      {...form.register("name")}
                      disabled={isLocked}
                    />
                    <GroupSelect
                      className={EDIT_INPUT}
                      value={groupId}
                      disabled={isLocked}
                      onChange={(id) => form.setValue("groupId", id, { shouldDirty: true })}
                    />
                  </div>
                </section>

                {isEditing && (
                  <section className="mb-5">
                    <div className="mb-2 text-xs text-muted">SSH</div>
                    <div className="flex items-center gap-2 text-sm text-ink">
                      <span>端口</span>
                      <Input
                        className="h-9 w-16 rounded-control px-2 text-center text-sm text-ink disabled:text-muted"
                        {...form.register("port")}
                        disabled={isLocked}
                      />
                    </div>
                  </section>
                )}

                <section className="mb-5">
                  <div className="mb-2 text-xs text-muted">登录</div>
                  <div className="flex flex-col gap-2">
                    <Input
                      className={EDIT_INPUT}
                      placeholder="用户"
                      {...form.register("user")}
                      disabled={isLocked}
                    />
                    <Input
                      className={EDIT_INPUT}
                      placeholder="密码"
                      type="password"
                      {...form.register("password")}
                      disabled={isLocked}
                    />
                  </div>
                </section>

                <section className="mb-2">
                  <div className="mb-2 text-xs text-muted">备注</div>
                  <Textarea
                    className="min-h-[88px] w-full resize-y rounded-control px-3 py-2 text-sm text-ink"
                    placeholder={isEditing ? "备注" : "备注（可选）"}
                    {...form.register("note")}
                    disabled={isLocked}
                  />
                </section>
              </>
            )}
          </div>

          <div className="shrink-0 border-t border-line p-4">
            <Button variant="unstyled"
              disabled={isSubmitting || !isReady || isBlocked}
              className={DOCK_SAVE_BUTTON}
              type="submit"
            >
              {saveLabel}
            </Button>
          </div>
        </form>
      </SheetPanel>
    </SheetLayer>
  );
}
