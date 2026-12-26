import { TextCopy } from "@/react/components/text-reader";
import { useEffect, useRef } from "react";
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
  const preRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    if (!pinBottom || !preRef.current) return;
    preRef.current.scrollTop = preRef.current.scrollHeight;
  }, [html, pinBottom]);

  return (
    <div className={codePane.frame}>
      {text && showCopy ? <TextCopy text={text} label="复制" variant="code" /> : null}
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
