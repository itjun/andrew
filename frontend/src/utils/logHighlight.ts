import { splitTextLines } from "@/utils/format";
import { codeLinesHtml, codeSpan, escapeHtml, HIGHLIGHT_MAX_CHARS } from "@/utils/plainCode";

/** 日志原文 → 高亮 HTML（.ng-line 行号）。级别、时间、地址、引号、key= 上色。 */

const TOKEN =
  /(\[[0-9]+(?:\.[0-9]+)?\])|(\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\b)|(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)|(\b(?:EMERG|ALERT|CRIT|CRITICAL|FATAL|ERROR|ERR|WARN|WARNING|NOTICE|INFO|DEBUG|TRACE)\b)|(\b(?:\d{1,3}\.){3}\d{1,3}\b)|("[^"\n]*"|'[^'\n]*')|(\b[\w.-]+=)/g;

function levelClass(word: string): string {
  const upper = word.toUpperCase();
  if (
    upper === "EMERG" ||
    upper === "ALERT" ||
    upper === "CRIT" ||
    upper === "CRITICAL" ||
    upper === "FATAL" ||
    upper === "ERROR" ||
    upper === "ERR"
  ) {
    return "hljs-keyword";
  }
  if (upper === "WARN" || upper === "WARNING") return "log-warn";
  if (upper === "DEBUG" || upper === "TRACE") return "hljs-comment";
  return "hljs-type";
}

function highlightLine(raw: string): string {
  TOKEN.lastIndex = 0;
  let out = "";
  let cursor = 0;
  let match = TOKEN.exec(raw);
  while (match) {
    const start = match.index;
    if (start > cursor) out += escapeHtml(raw.slice(cursor, start));
    const piece = match[0];
    if (match[4]) out += codeSpan(levelClass(piece), piece);
    else if (match[6]) out += codeSpan("hljs-string", piece);
    else if (match[7]) out += codeSpan("hljs-attribute", piece);
    else if (match[5]) out += codeSpan("hljs-number", piece);
    else out += codeSpan("hljs-meta", piece);
    cursor = start + piece.length;
    match = TOKEN.exec(raw);
  }
  if (cursor < raw.length) out += escapeHtml(raw.slice(cursor));
  return out;
}

export function logHighlightHtml(text: string): string {
  if (!text) return "";
  const source = text.length > HIGHLIGHT_MAX_CHARS ? text.slice(text.length - HIGHLIGHT_MAX_CHARS) : text;
  return codeLinesHtml(splitTextLines(source), highlightLine);
}
