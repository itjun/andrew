export const HIGHLIGHT_MAX_CHARS = 512 * 1024;

/** HTML 转义：纯文本内容只需这三个字符 */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function codeSpan(cls: string, text: string): string {
  return `<span class="${cls}">${escapeHtml(text)}</span>`;
}

/** 主机和软件源配置都按行解析，先分出缩进、空行和整行注释。 */
export function configLineHighlighter(body: (entry: string) => string) {
  return (raw: string) => {
    const entry = raw.trimStart();
    if (!entry) return raw;
    const indent = raw.slice(0, raw.length - entry.length);
    return indent + (entry.startsWith("#") ? codeSpan("hljs-comment", entry) : body(entry));
  };
}

export function plainCodeLine(line: string): string {
  return line.trimStart().startsWith("#") ? codeSpan("raw-comment", line) : escapeHtml(line);
}

/** 行本身是块元素，之间留换行会让 pre 多出空行。 */
export function codeLinesHtml(lines: string[], render?: (line: string) => string): string {
  return lines.map((line) => `<span class="ng-line">${render ? render(line) : line}</span>`).join("");
}
