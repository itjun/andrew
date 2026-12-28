import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { useQueryClient } from "@tanstack/react-query";
import { create } from "zustand";
import { Input } from "@/react/components/ui/input";
import { Events } from "@wailsio/runtime";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { api, type main, type monitor } from "@/api";
import { FilePreviewDrawer, type FilePreviewTarget } from "@/react/components/file-preview-drawer";
import { SftpPane } from "@/react/components/sftp-pane";
import { Button, confirmationGuard } from "@/react/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from "@/react/components/ui/dialog";
import { useHostTarget } from "@/react/state/session";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { isTimeout } from "@/react/lib/host-connection-error";
import { submitOnce, useIsSubmitting } from "@/react/lib/submit-once";
import { formatErr } from "@/utils/format";
import { useRegisterPageRefresh } from "@/react/state/page-refresh";
import { registerFileDrop } from "@/utils/fileDrop";
import { normalizeRemote, useSftpDirectory } from "@/react/lib/use-sftp-directory";

const createSchema = z.object({
  name: z.string().trim().min(1, "名称不能为空").refine(name => !name.includes("/"), "名称里不能包含 /"),
});

// 切换工具只卸载视图。传输与进度订阅一起结束，按连接隔离。
const useTransfers = create<ReadonlyMap<string, string>>(() => new Map());

function updateTransfer(key: string, text: string) {
  const transfers = useTransfers.getState();
  if (transfers.get(key) === text) return;
  const next = new Map(transfers);
  if (text) next.set(key, text);
  else next.delete(key);
  useTransfers.setState(next, true);
}

type ConflictChoice = "overwrite" | "rename" | "cancel";

export function SftpPage({ host }: { host: string }) {
  const target = useHostTarget(host);
  return <SftpWorkspace key={target.connectionId} {...target} />;
}

function SftpWorkspace({ host, connectionId, isCurrent }: ReturnType<typeof useHostTarget>) {
  const client = useQueryClient();
  const transferKey = JSON.stringify(["sftp", host, connectionId]);
  const writeKeys = [transferKey];
  const isWriting = useIsSubmitting(writeKeys);
  const local = useSftpDirectory(host, connectionId, "local");
  const remote = useSftpDirectory(host, connectionId, "remote");
  const dragPaths = useRef<string[]>([]);
  const remoteHoverRef = useRef("");
  const gate = useRef({ check: null as AbortController | null, isPending: false });

  const [dragSide, setDragSide] = useState<"local" | "remote" | null>(null);
  const [checkText, setCheckText] = useState("");
  const xfer = useTransfers(transfers => transfers.get(transferKey)) || checkText;
  const flash = useFlashMessage(transferKey);
  const [pending, setPending] = useState<monitor.FileEntry[] | null>(null);
  const [confirmArmed, setConfirmArmed] = useState(false);
  const [isCheckingDelete, setCheckingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [selectionReset, setSelectionReset] = useState(0);
  const [conflictNames, setConflictNames] = useState<string[] | null>(null);
  const conflictResolve = useRef<((choice: ConflictChoice) => void) | null>(null);
  const [previewFile, setPreviewFile] = useState<FilePreviewTarget | null>(null);
  const [create, setCreate] = useState<{ kind: "dir" | "file"; cwd: string } | null>(null);
  const createForm = useForm({ resolver: zodResolver(createSchema), defaultValues: { name: "" } });
  const { isSubmitting: isCreating, errors } = createForm.formState;
  const createError = errors.name?.message ?? errors.root?.message;

  function blocked() {
    return !connectionId || isWriting || writeLock.current || gate.current.isPending;
  }

  const writeLock = useRef(false);
  const locked = blocked();
  useRegisterPageRefresh(async () => {
    const [localReady, remoteReady] = await Promise.all([local.onRefresh(), remote.onRefresh()]);
    if (!isCurrent()) return;
    if (!localReady || !remoteReady) throw new Error("文件目录刷新失败");
    return true;
  }, locked || local.loading || remote.loading);

  const onFileDrop = useEffectEvent((paths: string[]) => {
    const dir = remoteHoverRef.current || remote.cwd;
    remoteHoverRef.current = "";
    void transfer("upload", paths, dir);
  });

  useEffect(() => registerFileDrop(paths => onFileDrop(paths)), []);

  // 同名检查只对发起时的目录有效。切换目录或退出页面后，不再根据旧检查启动传输。
  useLayoutEffect(() => () => {
    if (!gate.current.check) return;
    if (gate.current.isPending) {
      resetDelete();
      return;
    }
    gate.current.check.abort();
    gate.current.check = null;
    pickConflict("cancel");
    setCheckText("");
  }, [local.cwd, remote.cwd]);

  function onDragBegin(side: "local" | "remote", paths: string[]) {
    dragPaths.current = paths;
    setDragSide(side);
  }

  function onDragEnd() {
    dragPaths.current = [];
    setDragSide(null);
    remoteHoverRef.current = "";
  }

  function takeDragPaths() {
    const paths = dragPaths.current.slice();
    dragPaths.current = [];
    setDragSide(null);
    return paths;
  }

  function askConflict(names: string[]): Promise<ConflictChoice> {
    setConflictNames(names);
    return new Promise((resolve) => {
      conflictResolve.current = resolve;
    });
  }

  function pickConflict(choice: ConflictChoice) {
    const resolve = conflictResolve.current;
    conflictResolve.current = null;
    setConflictNames(null);
    resolve?.(choice);
  }

  async function resolveTransfer(kind: "upload" | "download", paths: string[], dir: string): Promise<{
    mode: "overwrite" | "rename";
    reviewed: main.FileConflict[];
  } | null> {
    const check = new AbortController();
    gate.current.check = check;
    flash.clear();
    setCheckText("正在检查同名文件…");
    try {
      const task = kind === "upload" ? api.sftpConflicts(host, dir, paths, connectionId) : api.localConflicts(dir, paths);
      const hits = await task.cancelOn(check.signal);
      if (check.signal.aborted) return null;
      setCheckText("");
      if (!hits?.length) return { mode: "overwrite", reviewed: [] };
      const choice = await askConflict(hits.map(item => item.name));
      if (choice === "cancel" || check.signal.aborted) return null;
      return { mode: choice, reviewed: choice === "overwrite" ? hits : [] };
    } catch (err) {
      if (!check.signal.aborted) flash.showError(formatErr(err));
      return null;
    } finally {
      if (gate.current.check === check) {
        gate.current.check = null;
        setCheckText("");
      }
    }
  }

  async function refreshDirectory(side: "local" | "remote") {
    const queryKey = ["sftp-directory", host, connectionId, side];
    await client.cancelQueries({ queryKey });
    await client.invalidateQueries({ queryKey });
  }

  function transfer(kind: "upload" | "download", paths: string[], dir: string) {
    const isUpload = kind === "upload";
    if (!remote.isReady || (!isUpload && !local.isReady) || !paths.length || !dir || blocked()) return;
    return submitOnce(writeLock, async () => {
      const plan = await resolveTransfer(kind, paths, dir);
      if (!plan || !isCurrent()) return;
      const label = isUpload ? "上传" : "下载";
      updateTransfer(transferKey, `正在${label}${paths.length > 1 ? ` ${paths.length} 项` : ""}…`);
      let offProgress: (() => void) | undefined;
      try {
        if (isUpload) {
          offProgress = Events.On("upload:progress", ({ data }) => {
            if (data?.host !== host || data.connectionId !== connectionId || data.done || !data.total) return;
            const pct = Math.min(100, Math.round((data.uploaded || 0) / data.total * 100));
            updateTransfer(transferKey, `正在上传 ${pct}%`);
          });
          await api.uploadPathsAs(host, paths, dir, plan.mode, plan.reviewed, connectionId);
        } else {
          await api.downloadSftpPathsAs(host, paths, dir, plan.mode, plan.reviewed, connectionId);
        }
        if (isCurrent()) flash.showToast(`已${label}`);
      } catch (error) {
        if (isCurrent()) flash.showError(formatErr(error));
      } finally {
        offProgress?.();
        updateTransfer(transferKey, "");
        await refreshDirectory(isUpload ? "remote" : "local");
      }
    }, writeKeys)();
  }

  async function askDelete(items: monitor.FileEntry[]) {
    if (!remote.isReady || !items.length || blocked()) return;
    flash.clear();
    gate.current.isPending = true;
    setConfirmArmed(false);
    setDeleteError("");
    setPending(items);
    if (!items.some(item => item.isDir)) return;
    const check = new AbortController();
    gate.current.check = check;
    setCheckingDelete(true);
    try {
      const reviewed = await api.previewSftpDelete(host, items, connectionId).cancelOn(check.signal);
      if (check.signal.aborted || !isCurrent()) return;
      if (!reviewed || reviewed.length !== items.length || reviewed.some((entry, index) =>
        entry.path !== items[index].path || !entry.revision)) throw new Error("文件信息不完整，请刷新后重试");
      setPending(reviewed);
    } catch (error) {
      if (check.signal.aborted || !isCurrent()) return;
      discardDelete();
      flash.showError(formatErr(error));
    } finally {
      if (gate.current.check === check) {
        gate.current.check = null;
        setCheckingDelete(false);
      }
    }
  }

  function resetDelete() {
    gate.current.check?.abort();
    gate.current.check = null;
    setCheckingDelete(false);
    gate.current.isPending = false;
    setPending(null);
    setConfirmArmed(false);
  }

  function discardDelete() {
    setSelectionReset(value => value + 1);
    resetDelete();
  }

  function closeDelete() {
    if (!writeLock.current) resetDelete();
  }

  const confirmDelete = submitOnce(writeLock, async () => {
    if (!isCurrent() || !remote.isReady || !pending || gate.current.check) return;
    if (!confirmArmed) {
      setConfirmArmed(true);
      return;
    }
    setDeleting(true);
    setDeleteError("");
    try {
      await api.deleteSftpPaths(host, pending, connectionId);
      discardDelete();
      await refreshDirectory("remote");
      if (isCurrent()) flash.showToast("已删除");
    } catch (error) {
      if (!isCurrent()) return;
      const message = formatErr(error);
      if (isTimeout(message) || pending.some(item => item.isDir)) {
        // 普通目录列表没有子树版本。超时或目录删除失败后必须重新预览。
        discardDelete();
        flash.showError(message);
        await remote.refetch();
        return;
      }
      // 后端逐项删除。只允许继续核对仍在原目录且属性未变的文件。
      const result = await remote.refetch();
      if (!isCurrent()) return;
      const entries = new Map(result.isSuccess && result.data.cwd === remote.cwd
        ? result.data.entries.map(item => [item.path, item.revision]) : []);
      const remaining = pending.filter(item => item.revision && entries.get(item.path) === item.revision);
      if (!remaining.length) {
        discardDelete();
        flash.showError(message);
      } else {
        if (remaining.length !== pending.length) setConfirmArmed(false);
        setPending(remaining);
        setDeleteError(message);
      }
    } finally {
      setDeleting(false);
    }
  }, writeKeys);

  useLayoutEffect(() => () => { gate.current.isPending = false; }, []);

  function openCreate(kind: "dir" | "file") {
    if (!remote.isReady || blocked()) return;
    flash.clear();
    gate.current.isPending = true;
    createForm.reset({ name: kind === "dir" ? "新建文件夹" : "新建文件.txt" });
    setCreate({ kind, cwd: remote.cwd });
  }

  function closeCreate() {
    if (writeLock.current) return;
    gate.current.isPending = false;
    setCreate(null);
  }

  const submitCreate = submitOnce(writeLock, createForm.handleSubmit(async ({ name }) => {
    if (!isCurrent() || !create || create.cwd !== remote.cwd) return;
    const target = normalizeRemote(`${create.cwd}/${name}`);
    const checkTarget = (entries: monitor.FileEntry[]) => {
      if (entries.some(item => item.path === target)) throw new Error(`「${name}」已存在，请核对远程目录`);
    };
    const verify = async () => {
      const result = await remote.refetch({ throwOnError: true });
      if (!result.isSuccess || result.data.cwd !== create.cwd) throw new Error("请重新核对远程目录");
      checkTarget(result.data.entries);
    };
    try {
      if (remote.isReady) checkTarget(remote.entries);
      else await verify();
      if (!gate.current.isPending) return;
      try {
        if (create.kind === "dir") await api.sftpMkdir(host, target, connectionId);
        else await api.sftpCreateFile(host, target, connectionId);
      } catch (error) {
        // 回执丢失时同名项不一定由本次操作创建。回读失败则下次提交先核对。
        await verify();
        throw error;
      }
      setCreate(null);
      await refreshDirectory("remote");
      gate.current.isPending = false;
      if (isCurrent()) flash.showToast("已创建");
    } catch (err) {
      createForm.setError("root", { message: formatErr(err) });
    }
  }), writeKeys);

  const lead = confirmArmed ? "再次确认：删除" : "确定删除";
  let confirmTitle = `${lead}这个文件？`;
  if ((pending?.length || 0) > 1) confirmTitle = `${lead}这 ${pending?.length} 项？`;
  else if (pending?.[0]?.isDir) confirmTitle = `${lead}这个文件夹？`;
  let confirmNote = "删除后无法恢复。";
  if (confirmArmed) confirmNote = "请再次确认：删除后无法恢复。";
  else if (pending?.some((item) => item.isDir)) confirmNote = "文件夹里的内容会一起删除，且无法恢复。";
  const preview = (pending || []).slice(0, 6);
  const more = Math.max(0, (pending?.length || 0) - 6);
  const conflictPreview = (conflictNames || []).slice(0, 6);
  const conflictMore = Math.max(0, (conflictNames?.length || 0) - 6);

  return (
    <div className="@container/file-workspace flex h-full bg-surface min-h-0 flex-col">
      <div className="content-float gap-card relative grid min-h-0 min-w-0 flex-1 grid-cols-2 grid-rows-1 @max-[1101px]/file-workspace:grid-cols-1 @max-[1101px]/file-workspace:grid-rows-[repeat(2,minmax(260px,1fr))] @max-[1101px]/file-workspace:overflow-auto p-[var(--gap-card)]">
      <div className="surface-float h-full min-h-0 overflow-hidden">
        <SftpPane
          side="local"
          title="本机"
          {...local}
          isTransferReady={remote.isReady}
          acceptDrop={dragSide === "remote"}
          locked={locked || !local.isReady}
          canRemove={false}
          canCreate={false}
          dropHint="松手即可下载"
          onSend={(paths) => void transfer("upload", paths, remote.cwd)}
          onReceive={(dir) => void transfer("download", takeDragPaths(), dir || local.cwd)}
          onDragBegin={(paths) => onDragBegin("local", paths)}
          onDragEnd={onDragEnd}
          onOpenFile={(entry, pane) => setPreviewFile({ pane, path: entry.path, name: entry.name, source: "local" })}
        />
      </div>
      <div className="surface-float h-full min-h-0 overflow-hidden">
        <SftpPane
          side="remote"
          selectionReset={selectionReset}
          title={host}
          {...remote}
          isTransferReady={local.isReady}
          acceptDrop={dragSide === "local"}
          locked={locked || !remote.isReady}
          canRemove
          canCreate
          dropHint="松手即可上传"
          onSend={(paths) => void transfer("download", paths, local.cwd)}
          onReceive={(dir) => void transfer("upload", takeDragPaths(), dir || remote.cwd)}
          onDragBegin={(paths) => onDragBegin("remote", paths)}
          onDragEnd={onDragEnd}
          onRemove={askDelete}
          onCreate={openCreate}
          onHoverTarget={(dir) => { remoteHoverRef.current = dir; }}
          onOpenFile={(entry, pane) => setPreviewFile({ pane, path: entry.path, name: entry.name, source: "remote" })}
        />
      </div>

      <FilePreviewDrawer
        connectionId={connectionId}
        host={host}
        target={previewFile}
        onClose={() => setPreviewFile(null)}
      />

      {xfer ? (
        <div className="absolute bottom-4 left-1/2 z-[6] -translate-x-1/2 rounded-panel border border-line bg-surface px-3.5 py-2 text-sm font-semibold text-ink">
          {xfer}
        </div>
      ) : null}

      {pending ? (
        <Modal title={confirmTitle} isBusy={deleting} onClose={closeDelete}>
          {preview.map((item) => (
            <p key={item.path} className="mb-1.5 text-sm">{item.name}</p>
          ))}
          {more ? <p className="mb-1.5 text-xs text-muted">还有 {more} 项</p> : null}
          <p className="mb-1.5 text-xs text-muted">{confirmNote}</p>
          {deleteError && <p role="alert" className="text-xs text-danger">{deleteError}</p>}
          <DialogFooter>
            {confirmArmed ? (
              <Button disabled={deleting} onClick={() => { setConfirmArmed(false); setDeleteError(""); }}>取消</Button>
            ) : null}
            <Button
              variant="danger"
              disabled={deleting || isCheckingDelete}
              {...confirmationGuard}
              onClick={confirmDelete}
            >
              {deleting ? "正在删除" : confirmArmed ? "确认删除" : "删除"}
            </Button>
          </DialogFooter>
        </Modal>
      ) : null}

      {conflictNames ? (
        <Modal title="目标里已有同名文件" onClose={() => pickConflict("cancel")}>
          {conflictPreview.map((name) => (
            <p key={name} className="mb-1.5 text-sm">{name}</p>
          ))}
          {conflictMore ? <p className="mb-1.5 text-xs text-muted">还有 {conflictMore} 项</p> : null}
          <p className="mb-1.5 text-xs text-muted">
            覆盖会替换这些文件或文件夹。保留副本会在名字后面加序号，例如 {numberedName(conflictNames[0] || "文件.pdf", 1)}，这个名字也被占用就继续用 2、3、4。
          </p>
          <DialogFooter>
            <Button onClick={() => pickConflict("cancel")}>取消</Button>
            <Button variant="primary" onClick={() => pickConflict("rename")}>保留副本</Button>
            <Button variant="danger" onClick={() => pickConflict("overwrite")}>
              覆盖
            </Button>
          </DialogFooter>
        </Modal>
      ) : null}

      {create ? (
        <Modal title={create.kind === "dir" ? "创建目录" : "创建文件"} isBusy={isCreating} onClose={closeCreate}>
          <form onSubmit={submitCreate} noValidate>
            <label className="block text-sm text-muted">
              {create.kind === "dir" ? "目录名称" : "文件名称（创建为空文件）"}
              <Input autoFocus {...createForm.register("name")} disabled={isCreating}
                className="mt-2 block h-8 w-full rounded-control px-2 text-sm text-ink" />
            </label>
            {createError ? <p role="alert" className="mt-2 text-xs text-danger">{createError}</p> : null}
            <DialogFooter>
              <Button disabled={isCreating} onClick={closeCreate}>取消</Button>
              <Button type="submit" variant="primary" disabled={isCreating}>{isCreating ? "创建中" : "创建"}</Button>
            </DialogFooter>
          </form>
        </Modal>
      ) : null}
      </div>
    </div>
  );
}

function Modal({ title, isBusy, onClose, children }: { title: string; isBusy?: boolean; onClose: () => void; children: ReactNode }) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent aria-busy={isBusy || undefined} aria-describedby={undefined}>
        <DialogTitle>{title}</DialogTitle>
        <div className="mt-3">{children}</div>
      </DialogContent>
    </Dialog>
  );
}

function numberedName(name: string, n: number) {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return `${name} ${n}`;
  return `${name.slice(0, dot)} ${n}${name.slice(dot)}`;
}
