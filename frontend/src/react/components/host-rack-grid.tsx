import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { useInView } from "motion/react";
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { sshconfig } from "@/api";

export const HOST_GRID_THRESHOLD = 36;

// 每个分组仍使用原来的 CSS 网格，空出的行保留高度。离开视口的小组也不必挂载整组卡片。
export function HostRackGrid({ hosts, columns, viewport, isLarge, layoutKey, dragName, empty, children }: {
  hosts: sshconfig.HostConfig[];
  columns: number;
  viewport: RefObject<HTMLDivElement | null>;
  isLarge: boolean;
  layoutKey: string;
  dragName?: string;
  empty?: ReactNode;
  children: (host: sshconfig.HostConfig, gridRow?: number) => ReactNode;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState("");
  const [size, setSize] = useState({ height: 160, gap: 12, margin: 0 });
  const isNear = useInView(grid, { root: viewport, margin: "340px 0px" });
  const isVisible = !isLarge || isNear || !!dragName || !!focused;
  const isVirtual = hosts.length > HOST_GRID_THRESHOLD && isVisible;
  const count = Math.ceil(hosts.length / columns);
  const virtual = useVirtualizer({
    count, enabled: isVirtual, overscan: 2,
    getScrollElement: () => viewport.current,
    estimateSize: () => size.height,
    gap: size.gap, scrollMargin: size.margin,
    rangeExtractor(range) {
      const rows = defaultRangeExtractor(range);
      // 滚动时保留指针捕获和键盘焦点所在的行。
      for (const name of [dragName, focused]) {
        if (!name) continue;
        const index = Math.floor(hosts.findIndex(host => host.name === name) / columns);
        if (index >= 0 && !rows.includes(index)) rows.push(index);
      }
      return rows.sort((a, b) => a - b);
    },
  });

  useLayoutEffect(() => {
    const node = grid.current;
    const scroll = viewport.current;
    if (!isVirtual || !node || !scroll) return;
    const measure = () => {
      const gap = parseFloat(getComputedStyle(node).rowGap);
      const rect = node.getBoundingClientRect();
      const height = (rect.height - (count - 1) * gap) / count;
      const margin = rect.top - scroll.getBoundingClientRect().top + scroll.scrollTop;
      setSize(prev => prev.height === height && prev.gap === gap && prev.margin === margin
        ? prev : { height, gap, margin });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroll);
    observer.observe(node);
    // 前面的机柜增减行也会改变当前组相对滚动区的起点。
    for (const child of scroll.children) observer.observe(child);
    return () => observer.disconnect();
  }, [isVirtual, count, layoutKey, viewport]);

  return (
    <div ref={grid} className="grid gap-(--gap-card)"
      style={{
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        gridTemplateRows: isLarge && count ? `repeat(${count}, minmax(10rem, auto))` : undefined,
      }}
      onFocusCapture={event => {
        if (isLarge) setFocused(event.target.closest<HTMLElement>("[data-host-sort]")?.dataset.hostSort || "");
      }}
      onBlurCapture={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused("");
      }}>
      {!hosts.length ? empty : !isVisible ? null : isVirtual
        ? virtual.getVirtualItems().flatMap(({ index }) => hosts.slice(index * columns, (index + 1) * columns)
          .map(host => children(host, index + 1)))
        : hosts.map(host => children(host))}
    </div>
  );
}
