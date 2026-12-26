/**
 * 可靠复制文本到剪贴板（优先 Wails 原生 API，兼容浏览器）
 */
import { Clipboard } from "@wailsio/runtime";

// 系统剪贴板只有一份，已交给原生端的写入无法撤回。仅在有未完成的写入时排队。
let pending: Promise<void> | undefined;

// 主机信息等异步内容在点击时就占好位置，避免数据返回较晚时写回旧内容。
export type CopySource = string | (() => Promise<string>);

export async function copyText(text: CopySource, signal?: AbortSignal): Promise<void> {
  function writeNext() {
    // 离开页面只撤销反馈和浏览器兜底。队列中的最后一次原生复制仍要执行。
    if (signal?.aborted && pending !== task) throw signal.reason;
    return writeClipboard(text, signal);
  }
  const task: Promise<void> = pending ? pending.then(writeNext, writeNext) : writeClipboard(text, signal);
  pending = task;
  try {
    await task;
  } finally {
    if (pending === task) pending = undefined;
  }
}

async function writeClipboard(source: CopySource, signal?: AbortSignal) {
  const t = typeof source === "function" ? await source() : source;
  if (!t) {
    throw new Error("内容为空");
  }

  // 1) Wails 桌面运行时
  try {
    await Clipboard.SetText(t);
    return;
  } catch (error) {
    if (signal?.aborted) throw error;
  }

  // 新复制已开始时，旧请求不能再通过浏览器兜底写回旧内容。
  // 2) 标准 Clipboard API
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(t);
      return;
    }
  } catch (error) {
    if (signal?.aborted) throw error;
  }

  // 3) 旧式 execCommand 兜底
  const ta = document.createElement("textarea");
  ta.value = t;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.left = "-9999px";
  ta.style.top = "0";
  document.body.appendChild(ta);
  try {
    ta.select();
    ta.setSelectionRange(0, t.length);
    if (!document.execCommand("copy")) throw new Error("复制失败");
  } finally {
    ta.remove();
  }
}
