import { Dialogs } from "@wailsio/runtime";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type ReactNode } from "react";
import { api, type main } from "@/api";
import { isTimeout } from "@/react/lib/host-connection-error";
import { submitOnce, useIsSubmitting } from "@/react/lib/submit-once";
import type { FlashMessage } from "@/react/lib/use-flash-message";
import { Button, confirmationGuard } from "@/react/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from "@/react/components/ui/dialog";
import { RadioGroup } from "@/react/components/ui/radio-group";
import { Badge } from "@/react/components/ui/badge";
import { useSession } from "@/react/state/session";
import { formatErr } from "@/utils/format";

const BACKUP_FILTERS = [{ DisplayName: "Andrew 备份 (*.zip, *.json)", Pattern: "*.zip;*.json" }];

const hostBackupKeys = ["host-backup"];

export function HostBackupActions({ flash }: { flash: FlashMessage }) {
  const lock = useRef(false);
  const isBusy = useIsSubmitting(hostBackupKeys);
  const [path, setPath] = useState<string | null>(null);

  const pick = (action: "export" | "import") => submitOnce(lock, async () => {
    flash.clear();
    try {
      if (action === "export") {
        const message = await api.pickAndExportBackup();
        if (message) flash.showToast(message);
        return;
      }
      const file = await Dialogs.OpenFile({
        Title: "选择备份文件",
        CanChooseFiles: true,
        CanChooseDirectories: false,
        Filters: BACKUP_FILTERS,
      });
      if (file) setPath(file);
    } catch (error) {
      flash.showError(formatErr(error));
    }
  }, hostBackupKeys);

  return <>
    <Button disabled={isBusy} onClick={pick("export")}>导出…</Button>
    <Button disabled={isBusy} onClick={pick("import")}>导入…</Button>
    {path && <HostBackupRestoreDialog path={path} flash={flash} onClose={() => setPath(null)} />}
  </>;
}

function osLabel(os?: string): string {
  if (os === "darwin") return "macOS";
  if (os === "windows") return "Windows";
  if (os === "linux") return "Linux";
  return "旧版备份";
}

function formatTime(value?: number): string {
  if (!value) return "—";
  return new Date(value * 1000).toLocaleString();
}

function restoreSummary(res: main.ImportResult): string {
  const overwritten = res.overwritten?.length ?? 0;
  const skipped = res.skipped?.length ?? 0;
  const parts = [`新增 ${res.added?.length ?? 0} 台`];
  if (overwritten) parts.push(`覆盖 ${overwritten} 台`);
  if (skipped) parts.push(`跳过 ${skipped} 台`);
  if (res.keys) parts.push(`写入 ${res.keys} 个密钥`);
  if (res.knownHosts) parts.push(`known_hosts 新增 ${res.knownHosts} 条`);
  return `已恢复主机配置：${parts.join("，")}`;
}

/**
 * 恢复预览与确认（§7「数据导入 · 批量确认」）：先读迁移包给出摘要，
 * 用户选择同名主机的处理方式后再提交。
 */
function HostBackupRestoreDialog({
  path,
  onClose,
  flash,
}: {
  path: string;
  onClose: () => void;
  flash: FlashMessage;
}) {
  const session = useSession();
  const queryClient = useQueryClient();
  const [overwriteFor, setOverwriteFor] = useState("");
  const lock = useRef(false);
  const isBusy = useIsSubmitting(hostBackupKeys);
  const preview = useQuery({
    queryKey: ["host-backup-preview", path],
    queryFn: () => api.previewBackup(path),
    networkMode: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
    gcTime: 0,
  });

  const data = preview.isSuccess && !preview.isFetching ? preview.data : undefined;
  const restore = submitOnce(lock, async () => {
    if (!data?.fingerprint) return;
    flash.clear();
    let result: main.ImportResult;
    try {
      result = await api.restoreBackup(path, overwriteFor === data.fingerprint, data.fingerprint);
    } catch (error) {
      const message = formatErr(error);
      flash.showError(message);
      if (isTimeout(message) || message.includes("请重新预览后恢复")) {
        // 指纹或恢复结果不确定时，先重新核对当前的冲突名单。
        setOverwriteFor("");
        await preview.refetch();
      }
      return;
    }
    onClose();
    flash.showToast(restoreSummary(result));
    try {
      await queryClient.invalidateQueries({ predicate: query => query.queryKey[0] !== "host-backup-preview" });
      await session.refresh();
    } catch (error) {
      flash.showError(`主机配置已恢复，刷新失败，${formatErr(error)}`);
    }
  }, hostBackupKeys);

  const newHosts = data?.newHosts ?? [];
  const conflicts = data?.conflicts ?? [];
  const keyWrites = data?.keyWrites ?? [];
  const keyRenames = data?.keyRenames ?? [];
  const droppedOptions = data?.droppedOptions ?? [];
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !lock.current) onClose(); }}>
      <DialogContent aria-describedby={undefined} className="w-[min(560px,calc(100vw-32px))]">
        <DialogTitle>恢复主机配置</DialogTitle>
        <p className="mt-2 truncate font-mono text-xs text-muted" data-tip={path} data-tip-overflow="">
          {path}
        </p>

        {preview.isLoading ? <p className="mt-4 text-sm text-muted">读取备份中…</p> : null}
        {preview.error ? (
          <p className="mt-4 text-sm text-danger">{formatErr(preview.error)}</p>
        ) : null}

        {data ? (
          <div className="mt-4 flex flex-col gap-4 text-sm">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
              <SummaryRow label="来源">
                {osLabel(data.sourceOS)} {formatTime(data.createdAt)}
              </SummaryRow>
              <SummaryRow label="主机">
                <span className="tabular-nums">{data.hosts}</span> 台（新增{" "}
                <span className="tabular-nums">{newHosts.length}</span>，同名{" "}
                <span className="tabular-nums">{conflicts.length}</span>）
                {data.includesPasswords ? (
                  <Badge variant="warn" className="ml-2">
                    含明文密码
                  </Badge>
                ) : null}
              </SummaryRow>
              <SummaryRow label="分组">
                <span className="tabular-nums">{data.groups}</span> 个
              </SummaryRow>
              <SummaryRow label="密钥">
                <span className="tabular-nums">{data.keys}</span> 个文件
                {keyWrites.length ? `，将写入 ${keyWrites.length} 个` : "，本机已存在"}
              </SummaryRow>
              <SummaryRow label="known_hosts">{data.knownHosts ? "合并缺失条目" : "无"}</SummaryRow>
            </dl>

            {conflicts.length ? (
              <section className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink">同名主机</span>
                  <RadioGroup
                    aria-label="同名主机处理方式"
                    value={overwriteFor === data.fingerprint ? "overwrite" : "skip"}
                    onChange={next => setOverwriteFor(next === "overwrite" ? data.fingerprint : "")}
                    disabled={isBusy}
                    options={[
                      { value: "skip", label: "保留本机" },
                      { value: "overwrite", label: "以备份覆盖" },
                    ]}
                  />
                </div>
                <PathList items={conflicts} />
              </section>
            ) : null}

            {keyRenames.length ? (
              <section className="flex flex-col gap-2">
                <span className="font-semibold text-ink">同名密钥内容不同，另存为</span>
                <PathList items={keyRenames} />
              </section>
            ) : null}

            {droppedOptions.length ? (
              <section className="flex flex-col gap-2">
                <span className="font-semibold text-ink">本机系统不支持，将忽略</span>
                <PathList items={droppedOptions} />
              </section>
            ) : null}
          </div>
        ) : null}

        <DialogFooter>
          <Button disabled={isBusy} onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" {...confirmationGuard} disabled={isBusy || !data?.fingerprint} onClick={restore}>
            {isBusy ? "恢复中" : "恢复"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SummaryRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 text-ink">{children}</dd>
    </>
  );
}

function PathList({ items }: { items: string[] }) {
  return (
    <ul className="max-h-24 overflow-auto rounded-control bg-raised px-3 py-2 font-mono text-xs text-muted">
      {items.map((item) => (
        <li key={item} className="truncate" data-tip={item} data-tip-overflow="">
          {item}
        </li>
      ))}
    </ul>
  );
}
