import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { Fragment, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { focusableRange, VIRTUAL_LIST_THRESHOLD } from "@/react/lib/virtual-range";
import { cn } from "@/react/lib/utils";

// Andrew 的滚动视口属于工作台，原生 table 必须直接留在该视口内，供吸顶、拖列与虚拟行测量。
export function Table({ className, ...props }: ComponentProps<"table">) {
  return (
    <table
      data-slot="table"
      className={cn("w-full border-collapse text-left text-sm", className)}
      {...props}
    />
  );
}

export function TableHeader(props: ComponentProps<"thead">) {
  return <thead data-slot="table-header" {...props} />;
}

export function TableBody(props: ComponentProps<"tbody">) {
  return <tbody data-slot="table-body" {...props} />;
}

type RowHeightToken = "--spacing-table-row" | "--spacing-matrix-row" | "--spacing-detail-row";

// 每个视口只在挂载时读取一次，实际高度由虚拟列表按行测量。
export function tableRowHeight(property: RowHeightToken = "--spacing-table-row") {
  const token = typeof document === "undefined" ? "" :
    getComputedStyle(document.documentElement).getPropertyValue(property);
  return Number.parseFloat(token) || 40;
}

export type VirtualRowProps = { ref?: (el: HTMLTableRowElement | null) => void; "data-index"?: number };

/** 保留原生表格布局和吸顶表头。每个表体的起点都相对实际滚动区计算，允许多个表共用一个滚动区。 */
export function VirtualTableBody<T>({ rows, colSpan, children, empty, enabled = true, target, rowHeightToken, keepMounted, anchorTo, getItemKey, focusableRows }: {
  rows: T[];
  enabled?: boolean;
  rowHeightToken?: RowHeightToken;
  keepMounted?: number[];
  focusableRows?: "all" | number[];
  /** 展开或筛选时让已测量的高度跟随原行。 */
  getItemKey?: (index: number) => string | number;
  anchorTo?: "start" | "end";
  target?: { index: number; onMount: (row: HTMLTableRowElement) => void };
  colSpan: number;
  children: (row: T, index: number, measure: VirtualRowProps) => ReactNode;
  empty?: ReactNode;
}) {
  const body = useRef<HTMLTableSectionElement>(null);
  const [rowHeight] = useState(() => tableRowHeight(rowHeightToken));
  const [margin, setMargin] = useState(0);
  const isVirtual = enabled && rows.length > VIRTUAL_LIST_THRESHOLD;
  // 连续 Tab 可能比滚动事件更快。保留首尾和当前焦点相邻的可操作行，仍由浏览器负责切换。
  const [focus, setFocus] = useState(-1);
  const isTrackingFocus = isVirtual && !!focusableRows?.length;
  const getScrollElement = () => body.current?.closest<HTMLDivElement>("[data-table-viewport]") ?? null;
  const virtual = useVirtualizer<HTMLDivElement, HTMLTableRowElement>({
    enabled: isVirtual,
    count: rows.length,
    getItemKey,
    getScrollElement,
    estimateSize: () => rowHeight,
    // 勾选会改变行高。末尾锚定的表格保留小数精度，并在下一帧提交测量结果。
    anchorTo,
    useAnimationFrameWithResizeObserver: anchorTo === "end",
    scrollEndThreshold: anchorTo === "end" ? rowHeight / 2 : undefined,
    measureElement: anchorTo === "end" ? (row, entry) =>
      entry?.borderBoxSize?.[0]?.blockSize ?? row.getBoundingClientRect().height : undefined,
    scrollMargin: margin,
    overscan: 6,
    rangeExtractor: keepMounted?.length || isTrackingFocus
      ? range => focusableRange(range, focus, focusableRows, keepMounted)
      : defaultRangeExtractor,
  });

  useLayoutEffect(() => {
    const viewport = getScrollElement();
    const el = body.current;
    if (!isVirtual || !viewport || !el) return;
    const measure = () => setMargin(el.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    // 只有表头和前面的内容会改变表体起点。监听自身行高变化会让虚拟列表反复测量。
    for (const child of viewport.children) {
      if (child.contains(el)) break;
      observer.observe(child);
    }
    const header = el.closest("table")?.tHead;
    if (header) observer.observe(header);
    return () => observer.disconnect();
  }, [isVirtual, rows.length]);

  const items = virtual.getVirtualItems();
  const handled = useRef<typeof target>(undefined);
  useLayoutEffect(() => {
    if (!target || target.index < 0 || target.index >= rows.length) {
      handled.current = undefined;
      return;
    }
    if (!body.current || target === handled.current) return;
    const row = isVirtual
      ? body.current.querySelector<HTMLTableRowElement>(`tr[data-index="${target.index}"]`)
      : body.current.rows[target.index];
    if (!row) {
      virtual.scrollToIndex(target.index, { align: "center" });
      return;
    }
    // 同一目标只定位一次，用户随后滚动或切换焦点时不抢回。
    handled.current = target;
    target.onMount(row);
  }, [target, rows.length, isVirtual, items, virtual]);

  const bottom = virtual.getTotalSize() - ((items[items.length - 1]?.end ?? margin) - margin);
  function spacer(height: number) {
    // 保留与普通行相同的折叠边框，避免 WebKit 把紧邻占位行的常驻内容上移半个像素。
    return height > 0 ? (
      <tr aria-hidden="true" className={isTrackingFocus ? "border-b border-transparent" : undefined}>
        <td colSpan={colSpan} style={{ height, padding: 0 }} />
      </tr>
    ) : null;
  }
  return (
    <TableBody ref={body}
      onFocusCapture={isTrackingFocus ? event => {
        const index = event.target.closest<HTMLTableRowElement>("tr[data-index]")?.dataset.index;
        if (index !== undefined) setFocus(Number(index));
      } : undefined}
      onBlurCapture={isTrackingFocus ? event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocus(-1);
      } : undefined}>
      {!rows.length ? empty : !isVirtual ? rows.map((row, i) => children(row, i, {})) : (
        <>
          {items.map(({ index, start, key }, i) => (
            <Fragment key={key}>
              {spacer(start - (items[i - 1]?.end ?? margin))}
              {children(rows[index], index, { ref: virtual.measureElement, "data-index": index })}
            </Fragment>
          ))}
          {spacer(bottom)}
        </>
      )}
    </TableBody>
  );
}

export function TableRow(props: ComponentProps<"tr">) {
  return <tr data-slot="table-row" {...props} />;
}

export function TableHead(props: ComponentProps<"th">) {
  return <th data-slot="table-head" {...props} />;
}

export function TableCell(props: ComponentProps<"td">) {
  return <td data-slot="table-cell" {...props} />;
}
