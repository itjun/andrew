import hljs from "highlight.js/lib/core";
import { normalizeLineEndings } from "@/utils/format";

/** 按行切开 hljs 输出：跨行 span 行首重开、行尾补闭，每行自身标签平衡、可单独渲染 */
export function highlightSyntaxLines(text: string, language: string): string[] {
  const html = hljs.highlight(normalizeLineEndings(text), { language, ignoreIllegals: true }).value;
  const tagRe = /<span class="([^"]+)">|<\/span>/g;
  const open: string[] = [];
  return html.split("\n").map((line) => {
    const reopen = open.map((cls) => `<span class="${cls}">`).join("");
    let m: RegExpExecArray | null;
    tagRe.lastIndex = 0;
    while ((m = tagRe.exec(line))) {
      if (m[1]) open.push(m[1]);
      else open.pop();
    }
    const close = "</span>".repeat(open.length);
    return `${reopen}${line}${close}`;
  });
}
