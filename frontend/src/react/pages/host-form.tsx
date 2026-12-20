/**
 * 主机新建 / 编辑表单（从 entry 抽出并补齐分组、别名、端口可改）。
 *
 * INTEGRATION:
 * - entry 里的创建/编辑改用本文件导出
 */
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

  const [name, setName] = useState("");
  const [hostName, setHostName] = useState("");
  const [user, setUser] = useState("root");
  const [password, setPassword] = useState("");
  const [note, setNote] = useState("");
  const [groupId, setGroupId] = useState(preferred);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSave() {
    if (kind === "group") {
      const groupName = name.trim();
      if (!groupName) {
        setError("分组名不能为空");
        return;
      }
      if (!GROUP_NAME_RE.test(groupName)) {
        setError("只允许英文字母、数字和短横线，例如 cdcp-main 或 01-cdcp-main");
        return;
      }
      setBusy(true);
      setError("");
      try {
        await api.upsertGroup({
          id: "",
          name: groupName,
          parentId: "",
          order: 0,
          hosts: [],
        });
        onDone();
      } catch (err) {
        setError(formatErr(err));
      } finally {
        setBusy(false);
      }
      return;
    }

    const alias = name.trim();
    const addr = hostName.trim();
    const login = user.trim();
    if (!alias || !addr || !login || !password) {
      setError("别名、地址、用户、密码不能为空");
      return;
    }

    setBusy(true);
    setError("");
    setSuccess("");
    try {
      // 密码必填：密码验证 + 检查/上传公钥；agent 的 sudo 提权也依赖存储的密码
      const msg = await api.addHost({
        name: alias,
        hostName: addr,
        user: login,
        password,
        note: note.trim(),
      });
      const gid = groupId.trim();
      if (gid) {
        await api.assignHost(alias, gid);
      }
      if (msg) {
        // 抽屉挂在 Shell 层拿不到页面 FlashNotices，验证结果内联展示片刻再收起
        setSuccess(msg);
        await new Promise((resolve) => setTimeout(resolve, SUCCESS_PAUSE_MS));
      }
      onDone();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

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
              value={name}
              disabled={busy}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void handleSave();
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
                value={hostName}
                disabled={busy}
                onChange={(event) => setHostName(event.target.value)}
                autoFocus
              />
            </section>

            <section className="mb-5">
              <div className="mb-2 text-xs text-muted">常规</div>
              <div className="flex flex-col gap-2">
                <Input
                  className={EDIT_INPUT}
                  placeholder="别名"
                  value={name}
                  disabled={busy}
                  onChange={(event) => setName(event.target.value)}
                />
                <GroupSelect
                  className={EDIT_INPUT}
                  value={groupId}
                  disabled={busy}
                  onChange={setGroupId}
                />
              </div>
            </section>

            <section className="mb-5">
              <div className="mb-2 text-xs text-muted">登录</div>
              <div className="flex flex-col gap-2">
                <Input
                  className={EDIT_INPUT}
                  placeholder="用户"
                  value={user}
                  disabled={busy}
                  onChange={(event) => setUser(event.target.value)}
                />
                <Input
                  className={EDIT_INPUT}
                  placeholder="密码"
                  type="password"
                  value={password}
                  disabled={busy}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </div>
            </section>

            <section className="mb-2">
              <div className="mb-2 text-xs text-muted">备注</div>
              <Textarea
                className="min-h-[88px] w-full resize-y rounded-control px-3 py-2 text-sm text-ink"
                placeholder="备注（可选）"
                value={note}
                disabled={busy}
                onChange={(event) => setNote(event.target.value)}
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
  const [alias, setAlias] = useState(host.name);
  const [hostName, setHostName] = useState(host.hostName);
  const [user, setUser] = useState(host.user);
  const [password, setPassword] = useState("");
  const [note, setNote] = useState(host.note || "");
  const [port, setPort] = useState(normalizePort(host.port || ""));
  const [groupId, setGroupId] = useState(() => session.groupIdOf(host.name));
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [busy, setBusy] = useState(false);
  // 改名成功但后续步骤失败时，重试要以已生效的新别名为准
  const currentNameRef = useRef(host.name);

  useEffect(() => {
    currentNameRef.current = host.name;
    setAlias(host.name);
    setHostName(host.hostName);
    setUser(host.user);
    setNote(host.note || "");
    setPort(normalizePort(host.port || ""));
    setGroupId(session.groupIdOf(host.name));
    setPassword("");
    setError("");
    setSuccess("");
    void api
      .getHostPassword(host.name)
      .then((pwd) => {
        setPassword(pwd || "");
      })
      .catch(() => {
        /* 预填失败不影响编辑，用户可手动输入 */
      });
  }, [host, session.groupIdOf]);

  async function handleSave() {
    const nextAlias = alias.trim();
    const addr = hostName.trim();
    const login = user.trim();
    if (!nextAlias || !addr || !login || !password) {
      setError("别名、地址、用户、密码不能为空");
      return;
    }

    // 在任何 rename/update 之前记下原分组，避免 rename 后用旧别名查不到
    const prevGroup = session.groupIdOf(host.name);
    const nextGroup = groupId.trim();
    const nextNote = note.trim();

    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const verifyMsg = await api.updateHost({
        name: currentNameRef.current,
        newName: nextAlias,
        hostName: addr,
        port: normalizePort(port),
        user: login,
        password,
        note: nextNote,
      });
      currentNameRef.current = nextAlias;

      // 空字符串表示未分组。
      if (nextGroup !== prevGroup) {
        await api.assignHost(nextAlias, nextGroup);
      }

      session.renameHostRefs(host.name, nextAlias);
      if (verifyMsg) {
        // 抽屉挂在 Shell 层拿不到页面 FlashNotices，验证结果内联展示片刻再收起
        setSuccess(verifyMsg);
        await new Promise((resolve) => setTimeout(resolve, SUCCESS_PAUSE_MS));
      }
      await onDone();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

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
            value={hostName}
            disabled={busy}
            onChange={(event) => setHostName(event.target.value)}
          />
        </section>

        <section className="mb-5">
          <div className="mb-2 text-xs text-muted">常规</div>
          <div className="flex flex-col gap-2">
            <Input
              className={EDIT_INPUT}
              placeholder="别名"
              value={alias}
              disabled={busy}
              onChange={(event) => setAlias(event.target.value)}
            />
            <GroupSelect
              className={EDIT_INPUT}
              value={groupId}
              disabled={busy}
              onChange={setGroupId}
            />
          </div>
        </section>

        <section className="mb-5">
          <div className="mb-2 text-xs text-muted">SSH</div>
          <div className="flex items-center gap-2 text-sm text-ink">
            <span>端口</span>
            <Input
              className="h-9 w-16 rounded-control px-2 text-center text-sm text-ink disabled:text-muted"
              value={port}
              disabled={busy}
              onChange={(event) => setPort(event.target.value)}
            />
          </div>
        </section>

        <section className="mb-5">
          <div className="mb-2 text-xs text-muted">登录</div>
          <div className="flex flex-col gap-2">
            <Input
              className={EDIT_INPUT}
              placeholder="用户"
              value={user}
              disabled={busy}
              onChange={(event) => setUser(event.target.value)}
            />
            <Input
              className={EDIT_INPUT}
              placeholder="密码"
              type="password"
              value={password}
              disabled={busy}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
        </section>

        <section className="mb-2">
          <div className="mb-2 text-xs text-muted">备注</div>
          <Textarea
            className="min-h-[88px] w-full resize-y rounded-control px-3 py-2 text-sm text-ink"
            placeholder="备注"
            value={note}
            disabled={busy}
            onChange={(event) => setNote(event.target.value)}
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
