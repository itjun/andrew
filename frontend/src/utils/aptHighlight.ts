import { splitTextLines } from "@/utils/format";
import { codeLinesHtml, codeSpan, configLineHighlighter, escapeHtml } from "@/utils/plainCode";

const highlightLine = configLineHighlighter((rest) => {
  if (/^(deb-src|deb)\b/.test(rest)) {
    return (
      rest.replace(/^(deb-src|deb)|(\[[^\]]*\])|(https?:\/\/\S+)|(\S+)/g, (all, kw, opt, url, word) => {
        if (kw) return codeSpan("hljs-keyword", kw);
        if (opt) return codeSpan("hljs-params", opt);
        if (url) return codeSpan("hljs-string", url);
        if (word) return codeSpan("hljs-number", word);
        return escapeHtml(all);
      })
    );
  }
  const field = rest.match(/^([A-Za-z-]+)(:)(\s*)(.*)$/);
  if (field) {
    const val = field[4];
    const valHtml = /https?:\/\//.test(val)
      ? val.split(/(https?:\/\/\S+)/g).map((part, index) =>
        index % 2 ? codeSpan("hljs-string", part) : escapeHtml(part)).join("")
      : codeSpan("hljs-number", val);
    return (
      codeSpan("hljs-keyword", field[1]) +
      escapeHtml(field[2] + field[3]) +
      valHtml
    );
  }
  return escapeHtml(rest);
});

/** apt sources.list 和 DEB822 共用带行号的预览。 */
export function aptHighlightHtml(text: string): string {
  if (!text) return "";
  return codeLinesHtml(splitTextLines(text), highlightLine);
}
