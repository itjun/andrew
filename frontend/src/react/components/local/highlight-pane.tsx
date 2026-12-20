import { Button } from "@/react/components/ui/button";
import { useEffect, useRef, useState } from "react";
import { copyText } from "@/utils/clipboard";
import { codePane } from "./code-pane";

/** 语法高亮只读面板（nginx / hosts / 日志），对齐 Vue CodePane 的展示 */
export function HighlightPane({
  html,
  text,
  pinBottom = false,
  wrap = false,
  label,
  showCopy = true,
}: {
  html: string;
  text: string;
  /** 内容更新后滚到最底，日志用 */
  pinBottom?: boolean;
  wrap?: boolean;
  label?: string;
  showCopy?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const preRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    if (!pinBottom || !preRef.current) return;
    preRef.current.scrollTop = preRef.current.scrollHeight;
  }, [html, pinBottom]);

  async function onCopy() {
    if (!text) return;
    try {
      await copyText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* ignore */
    }
  }

  return (
    <div className={codePane.frame}>
      {text && showCopy ? (
        <Button variant="plain"
          className={codePane.copy} data-copied={copied || undefined}
          onClick={() => void onCopy()}
          data-tip={copied ? "已复制" : "复制"} aria-label={copied ? "已复制" : "复制"}
        >
          {copied ? "✓" : "⧉"}
        </Button>
      ) : null}
      {html ? (
        <pre
          ref={preRef}
          className={wrap ? `${codePane.pre} is-wrap whitespace-pre-wrap! break-all` : codePane.pre}
          tabIndex={label ? 0 : -1}
          aria-label={label}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <pre className={`${codePane.pre} text-(color:--code-comment)!`} tabIndex={label ? 0 : undefined} aria-label={label}>暂无内容</pre>
      )}
    </div>
  );
}
