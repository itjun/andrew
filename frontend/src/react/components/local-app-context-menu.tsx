import { Separator } from "@/react/components/ui/separator";
import { ActionMenu, MenuItem } from "./ui/action-menu";
import type { localapps } from "@/api";
import { copyText } from "@/utils/clipboard";
import { formatBytes, formatDurationLong, formatErr } from "@/utils/format";
import { localLangLabel } from "@/utils/localLang";

export type LocalAppMenuTarget = {
  x: number;
  y: number;
  appName: string;
  runtime: string;
  proc: localapps.ProcNode;
};

export function LocalAppContextMenu({
  menu,
  onClose,
  onDetail,
  onKill,
}: {
  menu: LocalAppMenuTarget | null;
  onClose: () => void;
  onDetail: (proc: localapps.ProcNode) => void;
  onKill: (proc: localapps.ProcNode) => void;
}) {
  if (!menu) return null;
  const current = menu;
  const proc = current.proc;
  const startCmd = (proc.cmd || "").trim();
  const cwd = (proc.cwd || "").trim();
  const cdAndCmd =
    cwd && startCmd ? `cd ${shellQuote(cwd)} && ${startCmd}` : "";
  const isSelf = proc.extra?.self === "1";
  const canKill = !!proc.pid && !isSelf;

  async function copyAll() {
    const appName = current.appName;
    const runtime = current.runtime;
    onClose();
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
    try {
      await copyText(lines.join("\n"));
    } catch (error) {
      console.error(`复制失败: ${formatErr(error)}`);
    }
  }

  async function copyStart() {
    onClose();
    if (!startCmd) return;
    try {
      await copyText(startCmd);
    } catch (error) {
      console.error(`复制失败: ${formatErr(error)}`);
    }
  }

  async function copyCd() {
    onClose();
    if (!cdAndCmd) return;
    try {
      await copyText(cdAndCmd);
    } catch (error) {
      console.error(`复制失败: ${formatErr(error)}`);
    }
  }

  return (
    <ActionMenu x={menu.x} y={menu.y} onClose={onClose} className="[&_button]:h-9 [&_button:disabled]:opacity-40">
      <MenuItem
        label="查看详情"
        onClick={() => {
          onDetail(proc);
          onClose();
        }}
      />
      <Separator className="my-1" />
      <MenuItem label="复制全部信息" onClick={() => void copyAll()} />
      <MenuItem
        label="复制启动命令"
        disabled={!startCmd}
        onClick={() => void copyStart()}
      />
      <MenuItem
        label="复制 cd && cmd"
        disabled={!cdAndCmd}
        onClick={() => void copyCd()}
      />
      {canKill ? (
        <>
          <Separator className="my-1" />
          <MenuItem
            label="结束进程"
            danger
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
