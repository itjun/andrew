/**
 * 主机新建 / 编辑表单（从 entry 抽出并补齐分组、别名、端口可改）。
 *
 * INTEGRATION:
 * - entry 里的创建/编辑改用本文件导出
 */
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/react/components/ui/button";
import { Input } from "@/react/components/ui/input";
import { Textarea } from "@/react/components/ui/textarea";
import { useEffect, useRef, useState } from "react";
import { api, type sshconfig } from "@/api";
import { DistroBadge } from "@/react/components/distro-badge";
import { Notice } from "@/react/components/page";
import { Select } from "@/react/components/ui/select";
import { UNGROUPED_ID, useSession } from "@/react/state/session";
import { formatErr } from "@/utils/format";

const EDIT_INPUT =
  "h-9 w-full rounded-control px-3 text-sm text-ink disabled:text-muted";
const DOCK_SAVE_BUTTON =
  "h-10 w-full rounded-control bg-primary text-sm font-semibold text-on-accent disabled:cursor-not-allowed disabled:opacity-60";

const GROUP_NAME_RE = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;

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
const groupSchema = fields.extend({
  name: z.string().trim().min(1, "分组名不能为空").regex(GROUP_NAME_RE, "只允许英文字母、数字和短横线，例如 cdcp-main 或 01-cdcp-main"),
});
type HostFields = z.infer<typeof fields>;

function useHostForm(kind: "host" | "group", defaults: HostFields, save: (values: HostFields) => Promise<void>) {
  const form = useForm({ defaultValues: defaults, resolver: zodResolver(kind === "group" ? groupSchema : hostSchema) });
  const [success, setSuccess] = useState("");
  const saving = useRef(false);
  const { errors, isSubmitting } = form.formState;

  async function handleSave() {
    if (saving.current) return;
    saving.current = true;
    setSuccess("");
    try {
      await form.handleSubmit(save)();
    } catch (err) {
      form.setError("root", { message: formatErr(err) });
    } finally {
      saving.current = false;
    }
  }

  return { form, handleSave, success, setSuccess, busy: isSubmitting, error: errors.name?.message ?? errors.root?.message };
}

/** 保存成功后验证结果（密码验证/公钥状态）在抽屉内联展示的时长 */
const SUCCESS_PAUSE_MS = 1100;

function DockCloseButton({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="unstyled"
      aria-label="关闭"
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control text-muted hover:bg-item-hover"
      onClick={onClick}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M18 6L6 18" />
        <path d="M6 6l12 12" />
      </svg>
    </Button>
  );
}

/** 把端口规范成可写入 Panel 的字符串；空则 22 */
function normalizePort(raw: string): string {
  const trimmed = raw.trim();
  return trimmed || "22";
}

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
      disabled={disabled}
      onChange={onChange}
      options={[
        { value: "", label: "未分组" },
        ...groups.map((group) => ({ value: group.id, label: group.name })),
      ]}
    />
  );
}

/**
 * 右侧抽屉：新建主机或新建分组。
 * 新建主机时可选分组：先 addHost，再按需 assignHost。
 */
export function HostCreateForm({
  kind,
  onClose,
  onDone,
  defaultGroupId,
}: {
  kind: "host" | "group";
  onClose: () => void;
  onDone: () => void;
  /** 打开时预选的分组；未传则用当前活动分组（若有） */
  defaultGroupId?: string;
}) {
  const session = useSession();
  let preferred = "";
  if (defaultGroupId !== undefined) {
    preferred = defaultGroupId;
  } else if (session.activeGroupId && session.activeGroupId !== UNGROUPED_ID) {
    preferred = session.activeGroupId;
  }

  const { form, handleSave, success, setSuccess, error, busy } = useHostForm(kind, {
    name: "", hostName: "", user: "root", password: "", note: "", groupId: preferred, port: "",
  }, async ({ name, hostName, user, password, note, groupId }) => {
    if (kind === "group") {
      await api.upsertGroup({ id: "", name, parentId: "", order: 0, hosts: [] });
    } else {
      const msg = await api.addHost({ name, hostName, user, password, note });
      if (groupId) await api.assignHost(name, groupId);
      if (msg) {
        setSuccess(msg);
        await new Promise((resolve) => setTimeout(resolve, SUCCESS_PAUSE_MS));
      }
    }
    onDone();
  });
  const { name, hostName, user, password, groupId } = form.watch();

  const title = kind === "group" ? "新建分组" : "添加主机";
  const saveLabel =
    busy
      ? kind === "host"
        ? "连接中"
        : "保存中"
      : kind === "host"
        ? "测试并保存"
        : "保存";
  const canSave =
    kind === "group"
      ? !!name.trim()
      : !!name.trim() && !!hostName.trim() && !!user.trim() && !!password;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-auto px-5 pb-4 pt-5">
        <div className="host-form-heading mb-6 flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <div className="text-lg font-semibold leading-tight text-ink">{title}</div>
          </div>
          <DockCloseButton onClick={onClose} />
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

        {kind === "group" ? (
          <section className="mb-5">
            <div className="mb-2 text-xs text-muted">分组名</div>
            <Input
              className={EDIT_INPUT}
              placeholder="如 04-new-group"
              {...form.register("name")}
              disabled={busy}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) void handleSave();
              }}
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
                disabled={busy}
                autoFocus
              />
            </section>

            <section className="mb-5">
              <div className="mb-2 text-xs text-muted">常规</div>
              <div className="flex flex-col gap-2">
                <Input
                  className={EDIT_INPUT}
                  placeholder="别名"
                  {...form.register("name")}
                  disabled={busy}
                />
                <GroupSelect
                  className={EDIT_INPUT}
                  value={groupId}
                  disabled={busy}
                  onChange={(id) => form.setValue("groupId", id)}
                />
              </div>
            </section>

            <section className="mb-5">
              <div className="mb-2 text-xs text-muted">登录</div>
              <div className="flex flex-col gap-2">
                <Input
                  className={EDIT_INPUT}
                  placeholder="用户"
                  {...form.register("user")}
                  disabled={busy}
                />
                <Input
                  className={EDIT_INPUT}
                  placeholder="密码"
                  type="password"
                  {...form.register("password")}
                  disabled={busy}
                />
              </div>
            </section>

            <section className="mb-2">
              <div className="mb-2 text-xs text-muted">备注</div>
              <Textarea
                className="min-h-[88px] w-full resize-y rounded-control px-3 py-2 text-sm text-ink"
                placeholder="备注（可选）"
                {...form.register("note")}
                disabled={busy}
              />
            </section>
          </>
        )}
      </div>

      <div className="shrink-0 border-t border-line p-4">
        <Button variant="unstyled"
          disabled={busy || !canSave}
          className={DOCK_SAVE_BUTTON}
          onClick={() => void handleSave()}
        >
          {saveLabel}
        </Button>
      </div>
    </div>
  );
}

/** 编辑主机并在保存时检查 OpenSSH 主机指纹。 */
export function HostEditForm({
  host,
  onClose,
  onDone,
}: {
  host: sshconfig.HostConfig;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const session = useSession();
  const currentNameRef = useRef(host.name);
  const defaults = {
    name: host.name, hostName: host.hostName, user: host.user, password: "", note: host.note || "",
    port: normalizePort(host.port || ""), groupId: session.groupIdOf(host.name),
  };
  const { form, handleSave, success, setSuccess, error, busy } = useHostForm("host", defaults,
    async ({ name: nextAlias, hostName, user, password, note, port, groupId }) => {
      // 名称修改后分组更新可能失败，重试时使用已生效的名称。
      const prevGroup = session.groupIdOf(host.name);
      const verifyMsg = await api.updateHost({
        name: currentNameRef.current,
        newName: nextAlias,
        hostName,
        port: normalizePort(port),
        user,
        password,
        note,
      });
      currentNameRef.current = nextAlias;

      // 空字符串表示未分组。
      if (groupId !== prevGroup) {
        await api.assignHost(nextAlias, groupId);
      }

      session.renameHostRefs(host.name, nextAlias);
      if (verifyMsg) {
        // 抽屉挂在 Shell 层拿不到页面 FlashNotices，验证结果内联展示片刻再收起
        setSuccess(verifyMsg);
        await new Promise((resolve) => setTimeout(resolve, SUCCESS_PAUSE_MS));
      }
      await onDone();
    },
  );
  const { name: alias, hostName, user, password, groupId } = form.watch();
  const { reset, setValue, getFieldState } = form;
  useEffect(() => {
    currentNameRef.current = host.name;
    reset(defaults);
    setSuccess("");
    let cancelled = false;
    void api.getHostPassword(host.name).then((pwd) => {
      if (!cancelled && !getFieldState("password").isDirty) setValue("password", pwd || "");
    }).catch(() => {
      // 预填失败不影响用户手动输入。
    });
    return () => { cancelled = true; };
  }, [host, session.groupIdOf, reset, setValue, getFieldState]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-auto px-5 pb-4 pt-5">
        <div className="host-form-heading mb-6 flex items-start gap-4">
          <DistroBadge osRelease={session.osRelease[host.name]} />
          <div className="min-w-0 flex-1">
            <div className="text-lg font-semibold leading-tight text-ink">编辑主机</div>
            <div className="mt-0.5 truncate text-xs text-muted">{host.name}</div>
          </div>
          <DockCloseButton onClick={onClose} />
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

        <section className="mb-5">
          <div className="mb-2 text-xs text-muted">地址</div>
          <Input
            className={EDIT_INPUT}
            placeholder="IP / 域名"
            {...form.register("hostName")}
            disabled={busy}
          />
        </section>

        <section className="mb-5">
          <div className="mb-2 text-xs text-muted">常规</div>
          <div className="flex flex-col gap-2">
            <Input
              className={EDIT_INPUT}
              placeholder="别名"
              {...form.register("name")}
              disabled={busy}
            />
            <GroupSelect
              className={EDIT_INPUT}
              value={groupId}
              disabled={busy}
              onChange={(id) => form.setValue("groupId", id)}
            />
          </div>
        </section>

        <section className="mb-5">
          <div className="mb-2 text-xs text-muted">SSH</div>
          <div className="flex items-center gap-2 text-sm text-ink">
            <span>端口</span>
            <Input
              className="h-9 w-16 rounded-control px-2 text-center text-sm text-ink disabled:text-muted"
              {...form.register("port")}
              disabled={busy}
            />
          </div>
        </section>

        <section className="mb-5">
          <div className="mb-2 text-xs text-muted">登录</div>
          <div className="flex flex-col gap-2">
            <Input
              className={EDIT_INPUT}
              placeholder="用户"
              {...form.register("user")}
              disabled={busy}
            />
            <Input
              className={EDIT_INPUT}
              placeholder="密码"
              type="password"
              {...form.register("password")}
              disabled={busy}
            />
          </div>
        </section>

        <section className="mb-2">
          <div className="mb-2 text-xs text-muted">备注</div>
          <Textarea
            className="min-h-[88px] w-full resize-y rounded-control px-3 py-2 text-sm text-ink"
            placeholder="备注"
            {...form.register("note")}
            disabled={busy}
          />
        </section>
      </div>

      <div className="shrink-0 border-t border-line p-4">
        <Button variant="unstyled"
          disabled={busy || !alias.trim() || !hostName.trim() || !user.trim() || !password}
          className={DOCK_SAVE_BUTTON}
          onClick={() => void handleSave()}
        >
          {busy ? "检查并保存中" : "检查并保存"}
        </Button>
      </div>
    </div>
  );
}
