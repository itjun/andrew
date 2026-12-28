import { TextCopy } from "@/react/components/text-reader";
import { useEffect, useRef } from "react";
import { codePane } from "./code-pane";

/** 可用键盘翻页的只读文本面板 */
export function HighlightPane({
  html,
  text,
  pinBottom = false,
  wrap = false,
  label,
  showCopy = true,
  emptyText,
}: {
  html: string;
  text: string;
  /** 内容更新后滚到最底，日志用 */
  pinBottom?: boolean;
  wrap?: boolean;
  label: string;
  showCopy?: boolean;
  emptyText?: string;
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
          tabIndex={0}
          aria-label={label}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : emptyText ? (
        <p className="p-4 text-sm text-(color:--code-comment)">{emptyText}</p>
      ) : (
        <pre className={`${codePane.pre} text-(color:--code-comment)!`} aria-label={label}>暂无内容</pre>
      )}
    </div>
  );
}
