import { useVirtualizer } from "@tanstack/react-virtual";
import { TextCopy } from "@/react/components/text-reader";
import { useEffect, useRef, useState } from "react";
import { HIGHLIGHT_MAX_CHARS, plainCodeLine } from "@/utils/plainCode";
import { codePane } from "./local/code-pane";

const LINE_PX = 14 * 1.55; // 与 .local-code-pre 的 font-size / line-height 对齐
const OVERSCAN = 20;

/**
 * 大文件预览：先挂可视窗口的纯文本行，再异步换高亮行。
 * 避免整文件 highlight + 百万级 DOM 阻塞首屏。
 */
export function VirtualCodePane({
  text,
  lines,
  path,
}: {
  text: string;
  lines: string[];
  path: string;
}) {
  const [highlight, setHighlight] = useState<{ source: string[]; path: string; bodies: string[] }>();
  const bodies = highlight?.source === lines && highlight.path === path ? highlight.bodies : undefined;
  const scrollerRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    setHighlight(undefined);
    if (!text || text.length > HIGHLIGHT_MAX_CHARS) return;
    let isCancelled = false;
    let timer = 0;
    // 先画出首屏，关闭或换文件后无需再解析旧内容。
    const frame = window.requestAnimationFrame(() => {
      timer = window.setTimeout(async () => {
        try {
          const { highlightFileLines } = await import("@/utils/codeHighlight");
          if (isCancelled) return;
          const next = highlightFileLines(text, path);
          if (next) setHighlight({ source: lines, path, bodies: next });
        } catch (error) {
          if (!isCancelled) console.warn("文件高亮失败，保留纯文本", error);
        }
      }, 0);
    });
    return () => {
      isCancelled = true;
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [text, path, lines]);

  const virtualizer = useVirtualizer({
    count: lines.length,
    getScrollElement: () => scrollerRef.current,
    estimateSize: () => LINE_PX,
    initialRect: { width: 0, height: 480 },
    overscan: OVERSCAN,
  });
  const visible = virtualizer.getVirtualItems();
  const topPad = visible[0]?.start ?? 0;
  const bottomPad = Math.max(0, virtualizer.getTotalSize() - (visible[visible.length - 1]?.end ?? 0));

  return (
    <div className={codePane.frame}>
      {text ? <TextCopy text={text} label="复制" variant="code" /> : null}
      {text ? (
        <pre
          ref={scrollerRef}
          className={codePane.pre}
          tabIndex={0}
          aria-label="文件内容"
        >
          <span style={{ display: "block", height: topPad }} aria-hidden="true" />
          {visible.map(({ index }) => {
            const body = bodies?.[index] ?? plainCodeLine(lines[index]);
            // 每行自带 counter-reset，虚拟窗口内行号仍连续正确。
            return (
              <span
                key={index}
                className="ng-line"
                style={{ counterReset: `ng-line ${index}` }}
                dangerouslySetInnerHTML={{ __html: body }}
              />
            );
          })}
          <span style={{ display: "block", height: bottomPad }} aria-hidden="true" />
        </pre>
      ) : (
        <pre className={`${codePane.pre} text-(color:--code-comment)!`} aria-label="文件内容">
          暂无内容
        </pre>
      )}
    </div>
  );
}
