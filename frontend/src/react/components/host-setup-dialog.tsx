import { create } from "zustand";
import { queryOptions, skipToken, useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LoaderCircle } from "lucide-react";
import { useEffect, useRef } from "react";
import { api } from "@/api";
import { Notice } from "@/react/components/page";
import { Button } from "@/react/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from "@/react/components/ui/dialog";
import { isTimeout } from "@/react/lib/host-connection-error";
import { submitOnce, useIsSubmitting } from "@/react/lib/submit-once";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { copyWithFeedback } from "@/react/lib/use-copy-feedback";
import { formatErr } from "@/utils/format";

const useTarget = create<string | null>(() => null);

export function openHostSetup(host: string) {
  useTarget.setState(host, true);
}

function closeHostSetup() {
  useTarget.setState(null, true);
}

export function HostSetupDialogHost() {
  const host = useTarget();
  return host ? <HostSetupDialog key={host} host={host} /> : null;
}

function HostSetupDialog({ host }: { host: string }) {
  const client = useQueryClient();
  const flash = useFlashMessage();
  const lock = useRef(false);
  const setupKeys = [JSON.stringify(["zsh-setup", host])];
  const isStarting = useIsSubmitting(setupKeys);
  const logRef = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  const observedRun = useRef(0);
  const environment = useQuery({
    queryKey: ["zsh-environment", host],
    queryFn: () => api.inspectZsh(host),
    retry: false,
    refetchOnMount: "always",
  });
  const taskOptions = queryOptions({
    queryKey: ["zsh-setup", host],
    queryFn: () => api.getZshSetup(host),
    networkMode: "always",
    retry: false,
  });
  const task = useQuery({
    ...taskOptions,
    refetchOnMount: "always",
    refetchInterval: (query) =>
      query.state.data?.state === "running" ? 1000 : false,
  });
  const setup = useMutation({
    networkMode: "always", retry: false,
    mutationFn: async () => {
      const previous = task.data?.startedAt;
      try {
        return await api.startHostSetup(host);
      } catch (error) {
        if (!isTimeout(formatErr(error))) throw error;
        // 超时后从本机任务表核对，已经启动就继续展示日志。
        await client.cancelQueries({ queryKey: taskOptions.queryKey });
        const current = await client.fetchQuery(taskOptions);
        if (current.state === "running" || (current.startedAt && current.startedAt !== previous)) return current;
        throw error;
      }
    },
    onSuccess: async next => {
      await client.cancelQueries({ queryKey: taskOptions.queryKey });
      client.setQueryData(taskOptions.queryKey, next);
    },
  });
  // 重新打开时可以接上进行中的上传。对话框关闭后不保留已完成的临时命令。
  const prepareKey = ["prepare-setup", host];
  const isPreparing = useIsMutating({ mutationKey: prepareKey }) > 0;
  const { data: prepared } = useQuery<{ command?: string; error?: string }>({
    queryKey: prepareKey, queryFn: skipToken, gcTime: 0,
  });
  const manualSetup = useMutation({
    mutationKey: prepareKey, networkMode: "always", retry: false, gcTime: 0,
    mutationFn: () => api.prepareHostSetupCommand(host),
    onSettled: (command, error) => {
      client.setQueriesData({ queryKey: prepareKey }, { command, error: error ? formatErr(error) : "" });
    },
  });
  const env = environment.data;
  const job = task.data;
  const running = job?.state === "running";
  const busy = isStarting || running;
  const completed = job?.state === "success" && job.options.basePackages;
  const sourceIssue = env?.supported ? env.aptSourceIssue : "";
  const needsSudo =
    env?.supported && !env.privileged && !environment.isError && !sourceIssue;
  const logs = job?.logs ?? [];
  const restoreCommand =
    logs.find((line) => line.startsWith("[恢复命令] "))?.slice(7) ??
    env?.restoreCommand ??
    "";
  const issue =
    (setup.error ? formatErr(setup.error) : "") ||
    (environment.error ? formatErr(environment.error) : "") ||
    (task.error ? `读取任务失败：${formatErr(task.error)}` : "") ||
    (env && !env.supported
      ? "仅支持使用 apt、dnf、yum、apk 的远程 Linux 主机。"
      : "") ||
    sourceIssue ||
    (job?.state === "error" ? job.error : "");
  const ready =
    !!env?.supported &&
    env.privileged &&
    !sourceIssue &&
    !isPreparing &&
    !environment.isFetching &&
    !environment.isError &&
    !task.isPending &&
    !task.isFetching &&
    !task.isError;

  useEffect(() => {
    if (!job?.startedAt || running || observedRun.current === job.startedAt)
      return;
    observedRun.current = job.startedAt;
    void client.invalidateQueries({ queryKey: ["zsh-environment", host] });
  }, [client, host, job?.startedAt, running]);

  useEffect(() => {
    if (follow.current && logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [logs.length]);

  const start = submitOnce(lock, async () => {
    if (busy || !ready) return;
    follow.current = true;
    // 由 mutation 的错误状态在原位显示失败。
    await setup.mutateAsync().catch(() => undefined);
  }, setupKeys);
  function prepare() {
    if (!busy && !client.isMutating({ mutationKey: prepareKey })) manualSetup.mutate();
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeHostSetup();
      }}
    >
      <DialogContent aria-describedby={undefined} className="w-[min(600px,calc(100vw-32px))]">
        <DialogTitle>初始化主机 {host}</DialogTitle>
        <div className="mt-4 space-y-4 text-sm">
          <div className="text-xs text-muted" aria-live="polite">
            {env
              ? `${env.distribution} / ${env.user} / ${env.shell}`
              : "正在检测目标主机…"}
          </div>
          <dl className="grid grid-cols-[64px_1fr] gap-x-4 gap-y-2">
            <dt className="text-muted">基础软件</dt>
            <dd className="min-w-0 break-words">
              openssh-server、vim、curl、wget、sudo、tree、ca-certificates
              {env?.manager === "apt-get" ? "、htop、btop" : ""}
            </dd>
            <dt className="text-muted">Shell</dt>
            <dd>zsh、Git、完整 Oh My Zsh、ys 主题；设为当前用户的默认 Shell</dd>
            <dt className="text-muted">增强功能</dt>
            <dd>命令高亮、历史建议；拼写纠错默认关闭</dd>
          </dl>
          {issue ? <Notice tone="error" text={issue} /> : null}
          {env && needsSudo && !busy ? (
            <HostSetupPermissionGuide
              user={env.user}
              command={isPreparing ? undefined : prepared?.command}
              preparing={isPreparing}
              error={isPreparing ? "" : prepared?.error ?? ""}
              onPrepare={prepare}
              onCopy={(value, message) => void copyWithFeedback(value, flash, message)}
            />
          ) : null}
          {job?.state === "success" && !busy && !issue ? (
            <Notice
              tone="success"
              text={
                job.options.basePackages
                  ? "主机初始化完成，全部功能已通过加载验证。"
                  : "上次 Shell 配置已完成；可执行完整主机初始化。"
              }
            />
          ) : null}
          {busy || logs.length > 0 ? (
            <div>
              <div className="mb-2 flex items-center justify-between gap-4 text-xs">
                <span className="flex items-center gap-2" role="status">
                  {busy ? (
                    <LoaderCircle
                      className="size-3.5 animate-spin"
                      aria-hidden
                    />
                  ) : null}
                  {busy ? "正在初始化" : "执行日志"}
                </span>
                <Button
                  size="sm"
                  disabled={logs.length === 0}
                  onClick={() => void copyWithFeedback(logs.join("\n"), flash, "日志已复制")}
                >
                  复制日志
                </Button>
              </div>
              <pre
                ref={logRef}
                tabIndex={0}
                aria-label={`${host} 初始化日志`}
                onScroll={(event) => {
                  const el = event.currentTarget;
                  follow.current =
                    el.scrollHeight - el.scrollTop - el.clientHeight < 32;
                }}
                className="max-h-56 min-h-24 overflow-auto whitespace-pre-wrap break-all rounded-control bg-graphite p-4 font-mono text-xs leading-5 text-graphite-text"
              >
                {logs.length ? logs.join("\n") : "正在连接目标主机…"}
              </pre>
            </div>
          ) : null}
        </div>
        <DialogFooter className="flex-wrap">
          {restoreCommand ? (
            <Button
              disabled={busy}
              onClick={() =>
                void copyWithFeedback(
                  restoreCommand, flash,
                  "恢复命令已复制，请在目标主机终端执行",
                )
              }
            >
              复制恢复命令
            </Button>
          ) : null}
          {(issue || needsSudo) && !busy ? (
            <Button
              disabled={environment.isFetching || task.isFetching}
              onClick={() => {
                setup.reset();
                void environment.refetch();
                void task.refetch();
              }}
            >
              重新检测
            </Button>
          ) : null}
          <Button onClick={closeHostSetup}>{busy ? "后台继续" : "关闭"}</Button>
          <Button
            variant="primary"
            disabled={busy || !ready}
            onClick={start}
          >
            {busy
              ? "执行中"
              : completed
                ? "重新执行"
                : "开始初始化"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HostSetupPermissionGuide({
  user,
  command,
  preparing,
  error,
  onPrepare,
  onCopy,
}: {
  user: string;
  command?: string;
  preparing: boolean;
  error: string;
  onPrepare: () => void;
  onCopy: (value: string, message: string) => void;
}) {
  return (
    <div className="space-y-3">
      <Notice
        tone="warning"
        text={`面板无法以 ${user} 自动提权。已有 sudo 权限时，可在远程终端输入密码完成初始化。`}
      />
      <section className="space-y-2 rounded-control border border-line p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">在终端手动初始化</h3>
          {command ? (
            <Button
              size="sm"
              onClick={() => onCopy(command, "命令已复制，请在目标主机终端执行")}
            >
              复制命令
            </Button>
          ) : (
            <Button size="sm" disabled={preparing} onClick={onPrepare}>
              {preparing ? "准备中…" : "准备命令"}
            </Button>
          )}
        </div>
        <p className="text-muted">
          准备命令会上传脚本。用 {user} 登录目标主机，粘贴命令并按提示输入 sudo 密码。账号没有 sudo 权限时，请联系主机管理员。
        </p>
        {command ? (
          <>
            <pre
              tabIndex={0}
              aria-label="手动初始化命令"
              className="max-h-36 overflow-auto whitespace-pre-wrap break-all rounded-control bg-graphite px-3 py-2 font-mono text-xs leading-5 text-graphite-text"
            >
              {command}
            </pre>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-muted">终端显示「完成」后重新登录，即可使用 zsh。</p>
              <Button size="sm" disabled={preparing} onClick={onPrepare}>
                重新准备
              </Button>
            </div>
          </>
        ) : null}
        {error ? <Notice tone="error" text={`准备命令失败：${error}`} /> : null}
      </section>
    </div>
  );
}
