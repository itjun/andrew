import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { VirtualCodePane } from "../src/react/components/virtual-code-pane";
import { aptHighlightHtml } from "../src/utils/aptHighlight";
import { highlightFileHtml } from "../src/utils/codeHighlight";
import { splitTextLines } from "../src/utils/format";
import { hostsHighlightHtml } from "../src/utils/hostsHighlight";
import { logHighlightHtml } from "../src/utils/logHighlight";
import { nginxHighlightHtml } from "../src/utils/nginxHighlight";

function firstPaint(text: string) {
  const props = { text, lines: splitTextLines(text), path: "bench.ts" };
  return renderToStaticMarkup(createElement(VirtualCodePane, props));
}

test("文件预览首屏只挂载可见行和缓冲行，保留注释并转义内容", () => {
  const html = firstPaint("# <tag>&\n" + "const x = 1;\n".repeat(5000) + "末行");
  const count = html.match(/class="ng-line"/g)?.length || 0;
  expect(count).toBeGreaterThan(1);
  expect(count).toBeLessThan(100);
  expect(html).toContain('class="raw-comment"># &lt;tag&gt;&amp;');
  expect(html).not.toContain("末行");
  expect(html).not.toContain("hljs-");
});

test("预览首屏和高亮的行号一致，保留空行和最后的换行", () => {
  const text = "alpha\rbeta\r\ngamma\n\n";
  for (const render of [firstPaint, (s: string) => highlightFileHtml(s, "x.ts"),
    (s: string) => highlightFileHtml(s, "x.txt"), aptHighlightHtml, hostsHighlightHtml, logHighlightHtml, nginxHighlightHtml]) {
    const html = render(text);
    expect(html.match(/class="ng-line"/g)).toHaveLength(5);
    expect(html).not.toContain("\r");
    expect(html.match(/gamma/g)).toHaveLength(1);
  }
});

test("Windows 盘符和共享目录按文件名高亮，POSIX 文件名保留反斜杠", () => {
  const record = "127.0.0.1 localhost";
  expect(highlightFileHtml(record, "C:\\cfg\\hosts")).toBe(hostsHighlightHtml(record));
  expect(highlightFileHtml("FROM scratch", "\\\\demo\\share\\Dockerfile")).toContain("hljs-keyword");
  expect(highlightFileHtml(record, "/etc/prefix\\hosts")).not.toContain("hljs-");
});

test("跨行语法每行都能单独展示，超长内容降级为转义文本", () => {
  const html = highlightFileHtml("/* <script>\r\n */\n", "main.ts");
  expect(html).toContain('class="hljs-comment">/* &lt;script&gt;</span></span>');
  expect(html).toContain('class="hljs-comment"> */</span></span>');
  const big = "<x>" + "a".repeat(512 * 1024);
  expect(highlightFileHtml(big, "x.ts")).toBe(`<span class="ng-line">&lt;x&gt;${big.slice(3)}</span>`);
  expect(nginxHighlightHtml(big)).toBe(`&lt;x&gt;${big.slice(3)}`);
});

test("软件源地址旁的文本、缩进和注释只作为原文显示", () => {
  const html = aptHighlightHtml("  URIs: <源> https://mirror.test/?a&b <说明>\n  # <注释>");
  expect(html).toContain("&lt;源&gt; ");
  expect(html).toContain('class="hljs-string">https://mirror.test/?a&amp;b</span> &lt;说明&gt;');
  for (const render of [aptHighlightHtml, hostsHighlightHtml]) {
    expect(render("  # <注释>")).toContain('  <span class="hljs-comment"># &lt;注释&gt;</span>');
    expect(render("  ")).toContain('class="ng-line">  </span>');
  }
});
