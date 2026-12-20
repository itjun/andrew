import { Button } from "@/react/components/ui/button";
import { useEffect, useMemo, useRef, useState } from "react";
import { copyText } from "@/utils/clipboard";
import {
  firstPaintLineCount,
  highlightLineBodies,
  plainLineBodies,
} from "@/utils/codeLineBodies";
import { splitTextLines } from "@/utils/format";
import { codePane } from "./local/code-pane";

const LINE_PX = 14 * 1.55; // 与 .local-code-pre 的 font-size / line-height 对齐
const OVERSCAN = 20;

/**
 * 大文件预览：先挂可视窗口的纯文本行，再异步换高亮行。
 * 避免整文件 highlight + 百万级 DOM 阻塞首屏。
 */
export function VirtualCodePane({
  text,
  path,
  label,
  showCopy = true,
}: {
  text: string;
  path: string;
  label?: string;
  showCopy?: boolean;
}) {
  const lines = useMemo(() => splitTextLines(text), [text]);
  // 同步 plain 保证首帧可读；高亮等下一帧再跑，避免 setTimeout(0) 抢在 paint 前把主线程卡住。
  const plain = useMemo(() => plainLineBodies(text), [text]);
  const [bodies, setBodies] = useState(plain);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(480);
  const [copied, setCopied] = useState(false);
  const scrollerRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    setBodies(plain);
    let cancelled = false;
    let timer = 0;
    const frame = window.requestAnimationFrame(() => {
      timer = window.setTimeout(() => {
        const next = highlightLineBodies(text, path);
        if (!cancelled) setBodies(next);
      }, 0);
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [text, path, plain]);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const sync = () => setViewportH(el.clientHeight || 480);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);

  const total = Math.max(lines.length, bodies.length, 1);
  const visible = firstPaintLineCount(viewportH, LINE_PX, OVERSCAN);
  const start = Math.max(0, Math.min(total - 1, Math.floor(scrollTop / LINE_PX) - OVERSCAN));
  const end = Math.min(total, start + visible);
  const topPad = start * LINE_PX;
  const bottomPad = Math.max(0, (total - end) * LINE_PX);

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
          data-tip={copied ? "已复制" : "复制"}
          aria-label={copied ? "已复制" : "复制"}
        >
          {copied ? "✓" : "⧉"}
        </Button>
      ) : null}
      {text ? (
        <pre
          ref={scrollerRef}
          className={codePane.pre}
          tabIndex={label ? 0 : -1}
          aria-label={label}
          onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        >
          <span style={{ display: "block", height: topPad }} aria-hidden="true" />
          {Array.from({ length: end - start }, (_, offset) => {
            const index = start + offset;
            const body = bodies[index] ?? escapePlain(lines[index] ?? "");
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
        <pre className={`${codePane.pre} text-(color:--code-comment)!`} tabIndex={label ? 0 : undefined} aria-label={label}>
          暂无内容
        </pre>
      )}
    </div>
  );
}

function escapePlain(line: string): string {
  return line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
