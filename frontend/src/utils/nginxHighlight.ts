import hljs from "highlight.js/lib/core";
import nginx from "highlight.js/lib/languages/nginx";
import { highlightSyntaxLines } from "@/utils/highlightSyntax";
import { codeLinesHtml, escapeHtml, HIGHLIGHT_MAX_CHARS } from "@/utils/plainCode";

// 按需注册：只带 nginx 一门语言，禁止全量 import "highlight.js"（会打包全部 190 种语言）
hljs.registerLanguage("nginx", nginx);

/**
 * nginx 配置文本 → 高亮 HTML（每行包 .ng-line 供 CSS counter 行号使用）。
 * 结果只含 hljs 官方输出的 span 与 .ng-line 包装，可安全 v-html。
 * 超大文件降级为转义后的纯文本。
 */
export function nginxHighlightHtml(text: string): string {
  if (!text) return "";
  if (text.length > HIGHLIGHT_MAX_CHARS) return escapeHtml(text);
  return codeLinesHtml(highlightSyntaxLines(text, "nginx"));
}
