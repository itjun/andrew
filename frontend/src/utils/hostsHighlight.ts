import { splitTextLines } from "@/utils/format";
import { codeLinesHtml, codeSpan, configLineHighlighter, escapeHtml } from "@/utils/plainCode";

/** 单行：注释 / IP / 主机名，行内 # 注释。hosts 按行解析，不跨行。 */
export const highlightHostsLine = configLineHighlighter((rest) => {
  let body = rest;
  let comment = "";
  const hashIdx = rest.search(/(?<=^|\s)#/);
  if (hashIdx >= 0) {
    body = rest.slice(0, hashIdx);
    comment = rest.slice(hashIdx);
  }

  const m = body.match(/^(\S+)([\s\S]*)$/);
  if (!m) return escapeHtml(rest);

  const ipHtml = codeSpan("hljs-number", m[1]);
  const namesHtml = m[2].replace(/(\s+)|(\S+)/g, (chunk, ws: string | undefined) =>
    ws ? escapeHtml(chunk) : codeSpan("hljs-string", chunk)
  );
  const commentHtml = comment ? codeSpan("hljs-comment", comment) : "";
  return ipHtml + namesHtml + commentHtml;
});

/**
 * /etc/hosts 原文 → 高亮 HTML（每行包 .ng-line 供行号）。
 * 注释 hljs-comment、IP hljs-number、主机名 hljs-string，复用 CodePane Monokai。
 */
export function hostsHighlightHtml(text: string): string {
  if (!text) return "";
  return codeLinesHtml(splitTextLines(text), highlightHostsLine);
}
