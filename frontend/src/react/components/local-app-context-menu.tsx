import { Separator } from "@/react/components/ui/separator";
import { ActionMenu, MenuItem, type MenuPosition } from "./ui/action-menu";
import type { localapps } from "@/api";
import { copyWithFeedback } from "@/react/lib/use-copy-feedback";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { formatBytes, formatDurationLong } from "@/utils/format";
import { localLangLabel } from "@/utils/localLang";

export const missingIdentityTip = "无法核对进程启动标识，请刷新后重新选择";

export type LocalAppMenuTarget = MenuPosition & {
  appName: string;
  runtime: string;
  proc: localapps.ProcNode;
};

export function LocalAppContextMenu({
  menu,
  onClose,
  onDetail,
  onKill,
  isKillDisabled,
}: {
  isKillDisabled: boolean;
  menu: LocalAppMenuTarget | null;
  onClose: () => void;
  onDetail: (proc: localapps.ProcNode) => void;
  onKill: (proc: localapps.ProcNode) => void;
}) {
  const flash = useFlashMessage();
  if (!menu) return null;
  const current = menu;
  const proc = current.proc;
  const startCmd = (proc.cmd || "").trim();
  const cwd = (proc.cwd || "").trim();
  const cdAndCmd =
    cwd && startCmd ? `cd ${shellQuote(cwd)} && ${startCmd}` : "";
  const isSelf = proc.extra?.self === "1";
  const canKill = !!proc.pid && !isSelf;

  function copy(value: string) {
    onClose();
    void copyWithFeedback(value, flash);
  }

  function copyAll() {
    const appName = current.appName;
    const runtime = current.runtime;
    const lines = [
      `### 进程 ${appName || proc.pid}`,
      `- PID / PPID: ${proc.pid ?? "—"} / ${proc.ppid ?? "—"}`,
      `- 用户: ${proc.user || "—"}`,
      `- 运行时: ${localLangLabel(runtime || "")}`,
      `- CPU: ${Number(proc.cpu || 0).toFixed(2)}%`,
      `- 内存 RSS: ${formatBytes(proc.rss || 0)}`,
      `- 线程数: ${proc.threadCount ?? "—"}`,
      `- 已运行: ${proc.elapsed != null ? formatDurationLong(proc.elapsed) : "—"}`,
      `- 可执行: ${proc.exe || "—"}`,
      `- 工作目录: ${proc.cwd || "—"}`,
      `- 端口: ${(proc.ports || []).join("、") || "—"}`,
      `- 命令: ${proc.cmd || "—"}`,
    ];
    if (proc.extra) {
      for (const [key, value] of Object.entries(proc.extra)) {
        if (value != null && String(value).length > 0) {
          lines.push(`- ${key}: ${value}`);
        }
      }
    }
    copy(lines.join("\n"));
  }

  return (
    <ActionMenu x={menu.x} y={menu.y} anchor={menu.anchor} onClose={onClose} className="[&_button]:h-9 [&_button:disabled]:opacity-40">
      <MenuItem
        label="查看详情"
        onClick={() => {
          onDetail(proc);
          onClose();
        }}
      />
      <Separator className="my-1" />
      <MenuItem label="复制全部信息" onClick={copyAll} />
      <MenuItem
        label="复制启动命令"
        disabled={!startCmd}
        onClick={() => copy(startCmd)}
      />
      <MenuItem
        label="复制 cd && cmd"
        disabled={!cdAndCmd}
        onClick={() => copy(cdAndCmd)}
      />
      {canKill ? (
        <>
          <Separator className="my-1" />
          <MenuItem
            label="结束进程"
            danger
            disabled={isKillDisabled || !proc.identity}
            tip={proc.identity ? undefined : missingIdentityTip}
            className="disabled:data-tip:pointer-events-auto"
            onClick={() => {
              onKill(proc);
              onClose();
            }}
          />
        </>
      ) : null}
    </ActionMenu>
  );
}

function shellQuote(path: string) {
  if (/^[A-Za-z0-9_./:@%+=,-]+$/.test(path)) return path;
  return `'${path.replace(/'/g, `'\\''`)}'`;
}
