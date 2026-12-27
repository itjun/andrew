import { DndContext, PointerSensor, pointerWithin, useSensor, useSensors, type CollisionDetection, type DragMoveEvent } from "@dnd-kit/core";
import { SortableContext, useSortable, horizontalListSortingStrategy } from "@dnd-kit/sortable";
import { useTable, type RowData } from "@tanstack/react-table";
import { Table, TableHeader, TableRow, TableHead, VirtualTableBody, TableCell } from "@/react/components/ui/table";
import { VIRTUAL_LIST_THRESHOLD } from "@/react/lib/virtual-range";
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { cn } from "@/react/lib/utils";
import { rowMenu, type MenuPosition } from "@/react/components/ui/action-menu";
import { Button } from "@/react/components/ui/button";
import { CancelDragOnBlur } from "@/react/components/ui/cancel-drag-on-blur";
import { fitColumnWidths, groupSortColumn, groupTableFeatures, moveColumn, type GroupSortValue } from "@/utils/groupTableState";

/* 表格行高 40 / 表头 36：与 globals.css 同源（--spacing-table-row / --spacing-table-head），
   只通过 h-table-row / h-table-head 使用，不要在这里写死像素。 */

/** 吸顶表头的底线画在 th::after 上：collapse 表格的边框会随内容滚走；手写吸顶表格（如通知页）复用同一串 */
export const TH_STICKY_LINE =
  "after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-line";

type SimpleRowHeader = {
  key: string;
  label: string;
  tip?: string;
  align?: "left" | "right";
  mono?: boolean;
};

export function SimpleRows({
  headers,
  rows,
  indexed = false,
  headNoWrap = false,
  onRowClick,
  onRowContextMenu,
  selectedId,
}: {
  headers: SimpleRowHeader[];
  rows: { id: string; cells: ReactNode[]; className?: string; isFocusable?: boolean }[];
  indexed?: boolean;
  headNoWrap?: boolean;
  onRowClick?: (id: string) => void;
  onRowContextMenu?: (id: string, position: MenuPosition) => void;
  selectedId?: string | null;
}) {
  const colCount = Math.max(1, headers.length + (indexed ? 1 : 0));
  const interactive = Boolean(onRowClick || onRowContextMenu);
  // 原生表格只会按已挂载的行定宽。保留每列最长的文本样本，避免滚动时列宽跳动。
  const { widthSamples, focusableRows } = useMemo(() => {
    const samples: string[] = [];
    const focusable: number[] = [];
    if (indexed && rows.length > VIRTUAL_LIST_THRESHOLD) {
      for (const [index, row] of rows.entries()) {
        if (row.isFocusable) focusable.push(index);
        row.cells.forEach((cell, i) => {
          if (typeof cell !== "string" && typeof cell !== "number") return;
          const text = String(cell);
          if (text.length > (samples[i]?.length ?? 0)) samples[i] = text;
        });
      }
    }
    return { widthSamples: samples, focusableRows: focusable };
  }, [indexed, rows]);
  return (
    <div data-table-viewport={indexed ? "" : undefined} className={indexed ? "surface-float min-h-48 flex-1 overflow-auto" : "surface-float overflow-auto"}>
      <Table>
        <TableHeader className="sticky top-0 z-[1] bg-surface text-xs font-semibold text-muted">
          <TableRow className="h-table-head border-b border-line">
            {indexed && <TableHead className="w-12 px-2 text-center font-semibold">序</TableHead>}
            {headers.map((header, i) => (
              <TableHead
                key={header.key}
                className={cn("px-3 font-semibold", headNoWrap && "whitespace-nowrap", header.align === "right" && "text-right")}
              >
                {widthSamples[i] && (
                  <span aria-hidden="true" data-sample={widthSamples[i]}
                    className="invisible block h-0 max-w-[336px] truncate text-sm font-normal before:content-[attr(data-sample)]" />
                )}
                {header.tip ? (
                  <span data-tip={header.tip} className="cursor-help underline decoration-dotted underline-offset-4">
                    {header.label}
                  </span>
                ) : (
                  header.label
                )}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <VirtualTableBody rows={rows} colSpan={colCount} enabled={indexed} focusableRows={interactive ? "all" : focusableRows}
          empty={
            <TableRow className="h-table-row">
              <TableCell className="px-3 text-muted" colSpan={colCount}>
                暂无数据
              </TableCell>
            </TableRow>
          }>
          {(row, rowIndex, measure) => (
            <TableRow
              {...measure}
              key={row.id}
              className={
                row.className ??
                (interactive
                  ? row.id === selectedId
                    ? "h-table-row cursor-pointer border-b border-line bg-item-selected font-semibold text-item-selected-text"
                    : "h-table-row cursor-pointer border-b border-line hover:bg-item-hover"
                  : "h-table-row border-b border-line")
              }
              onClick={onRowClick ? () => onRowClick(row.id) : undefined}
              {...(onRowContextMenu && rowMenu(position => onRowContextMenu(row.id, position), onRowClick ? "action" : "row"))}
            >
              {indexed && (
                <TableCell className="px-2 text-center font-mono text-xs tabular-nums text-muted">
                  {rowIndex + 1}
                </TableCell>
              )}
              {row.cells.map((cell, index) => {
                const header = headers[index];
                return (
                  <TableCell
                    key={index}
                    className={cn(
                      "max-w-[360px] truncate px-3",
                      !indexed && "align-middle",
                      header?.align === "right" && "text-right tabular-nums",
                      header?.mono && "font-mono",
                    )}
                  >
                    {onRowClick && index === 0 ? (
                      <Button variant="unstyled" className="block max-w-full truncate text-left focus-visible:outline-2 focus-visible:outline-accent">
                        {cell}
                      </Button>
                    ) : cell}
                  </TableCell>
                );
              })}
            </TableRow>
          )}
        </VirtualTableBody>
      </Table>
    </div>
  );
}

export type InteractiveColumn<T> = {
  key: string;
  label: string;
  /** 未提供 measure 时作为自然宽度 */
  width: number;
  /** 自适应压缩下限 */
  minWidth?: number;
  sortable?: boolean;
  sortValue?: (row: T) => GroupSortValue;
  align?: "left" | "center" | "right";
  /** 单元格里有进度条时不要用单行截断，避免把条裁掉。 */
  wrap?: boolean;
  /** 单元格显示的文字，用于测量自然宽度 */
  measure?: (row: T) => string;
  /** measure 文字的字体：表格正文 / 等宽正文 / 等宽小号（Meter 数字） */
  font?: "sans" | "mono" | "mono-xs";
  /** 文字之外固定占用的宽度（图标按钮、Meter 轨道等） */
  extra?: number;
  /** 有富余空间时的分配权重，0 / 不填为定宽 */
  flex?: number;
  /** 空间不够时允许压到 minWidth（文字截断） */
  shrink?: boolean;
  /** Keep this identity column visible while scrolling horizontally. */
  pinned?: boolean;
  render: (row: T, index: number) => ReactNode;
};

export type InteractiveSortOrder = "ascending" | "descending" | null;

/** 单元格左右内边距（px-3 × 2）+ 取整余量 */
const CELL_PAD = 26;
/** 表头排序箭头占位 */
const SORT_MARK_W = 16;
const DRAG_THRESHOLD = 4;

type TableFonts = { sans: string; mono: string; monoXs: string; head: string };

let measureCtx: CanvasRenderingContext2D | null = null;
export function textWidth(text: string, font: string): number {
  if (!text) return 0;
  measureCtx ??= document.createElement("canvas").getContext("2d");
  if (!measureCtx) return text.length * 8;
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
}

function readFonts(table: HTMLTableElement, head: HTMLElement): TableFonts {
  const cell = getComputedStyle(table);
  const th = getComputedStyle(head);
  const monoFamily =
    getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim() ||
    "monospace";
  return {
    sans: `${cell.fontWeight} ${cell.fontSize} ${cell.fontFamily}`,
    mono: `${cell.fontWeight} ${cell.fontSize} ${monoFamily}`,
    monoXs: `${cell.fontWeight} ${th.fontSize} ${monoFamily}`,
    head: `${th.fontWeight} ${th.fontSize} ${th.fontFamily}`,
  };
}

type ColumnDrag = { key: string; target: { key: string; after: boolean } | null };

function SortableHead({ id, ...props }: ComponentProps<typeof TableHead> & { id: string }) {
  const { setNodeRef, listeners } = useSortable({ id });
  return <TableHead ref={setNodeRef} {...listeners} {...props} />;
}

export function InteractiveDataTable<T extends RowData>({
  columns,
  data,
  columnOrder,
  sortKey,
  sortOrder,
  empty = "暂无数据",
  onColumnOrderChange,
  onSortChange,
  onRowDoubleClick,
  getRowId,
}: {
  columns: InteractiveColumn<T>[];
  data: T[];
  columnOrder: string[];
  sortKey: string | null;
  sortOrder: InteractiveSortOrder;
  empty?: string;
  onColumnOrderChange: (order: string[]) => void;
  onSortChange: (key: string | null, order: InteractiveSortOrder) => void;
  onRowDoubleClick?: (row: T) => void;
  getRowId?: (row: T, index: number) => string;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: DRAG_THRESHOLD } }));
  const definitions = useMemo(() => columns.map((column) => ({
    id: column.key,
    ...groupSortColumn<T>(column.sortValue ?? column.measure ?? (() => null)),
    enableSorting: column.sortable !== false,
    meta: column,
  })), [columns]);
  const sorting = sortKey && sortOrder ? [{ id: sortKey, desc: sortOrder === "descending" }] : [];
  const table = useTable({
    features: groupTableFeatures, columns: definitions, data, getRowId, enableMultiSort: false,
    state: { columnOrder, sorting },
    onSortingChange: (update) => {
      const [next] = typeof update === "function" ? update(sorting) : update;
      if (!next) onSortChange(null, null);
      else onSortChange(next.id, next.desc ? "descending" : "ascending");
    },
    onColumnOrderChange: (update) => onColumnOrderChange(typeof update === "function" ? update(columnOrder) : update),
  });
  const leaves = table.getAllLeafColumns();
  const ordered = useMemo(() => leaves.map((column) => column.columnDef.meta as InteractiveColumn<T>), [leaves]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const headRef = useRef<HTMLTableSectionElement>(null);

  const [available, setAvailable] = useState(0);
  const [contentHeight, setContentHeight] = useState<number>();
  const [fonts, setFonts] = useState<TableFonts | null>(null);
  const [colDrag, setColDrag] = useState<ColumnDrag | null>(null);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => {
      setAvailable(el.clientWidth);
      // Include the native horizontal scrollbar when columns change. WebKit's
      // intrinsic flex height can otherwise clip the last row by its thickness.
      if (tableRef.current) setContentHeight(tableRef.current.offsetHeight + el.offsetHeight - el.clientHeight);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    if (tableRef.current) observer.observe(tableRef.current);
    return () => observer.disconnect();
  }, []);

  // 用户可在设置里换字体 / 字号，数据刷新时顺带重读（字符串相同不会触发重渲染）
  useLayoutEffect(() => {
    if (!tableRef.current || !headRef.current) return;
    const next = readFonts(tableRef.current, headRef.current);
    setFonts((prev) =>
      prev &&
      prev.sans === next.sans &&
      prev.mono === next.mono &&
      prev.monoXs === next.monoXs &&
      prev.head === next.head
        ? prev
        : next,
    );
  }, [data]);

  const naturals = useMemo(() => {
    const out: Record<string, number> = {};
    for (const column of ordered) {
      if (!column.measure || !fonts) {
        out[column.key] = column.width;
        continue;
      }
      const font =
        column.font === "mono" ? fonts.mono : column.font === "mono-xs" ? fonts.monoXs : fonts.sans;
      let cell = 0;
      for (const row of data) cell = Math.max(cell, textWidth(column.measure(row), font));
      const head = textWidth(column.label, fonts.head) + (column.sortable !== false ? SORT_MARK_W : 0);
      out[column.key] = Math.ceil(Math.max(head, cell + (column.extra ?? 0))) + CELL_PAD;
    }
    return out;
  }, [data, fonts, ordered]);

  const widths = useMemo(() => {
    return fitColumnWidths(
      ordered.map((column) => ({
        key: column.key,
        natural: naturals[column.key],
        // 不可截断的列（Meter、Tag 等）压缩下限就是内容宽度
        min: column.shrink
          ? (column.minWidth ?? 48)
          : Math.max(column.minWidth ?? 48, naturals[column.key]),
        flex: column.flex,
        shrink: column.shrink,
      })),
      available,
    );
  }, [available, naturals, ordered]);

  const tableWidth = ordered.reduce((sum, column) => sum + widths[column.key], 0);

  /** 每列右边界相对表格左侧的 x */
  const rightEdges = useMemo(() => {
    const out: Record<string, number> = {};
    let x = 0;
    for (const column of ordered) {
      x += widths[column.key];
      out[column.key] = x;
    }
    return out;
  }, [ordered, widths]);

  // 表体内也允许拖列。保留上下 24px 容差，把指针投到表头，按实际横坐标决定插入哪一侧。
  const columnCollision: CollisionDetection = (args) => {
    const bounds = scrollRef.current?.getBoundingClientRect();
    const head = args.droppableRects.get(args.active.id);
    const point = args.pointerCoordinates;
    if (!bounds || !head || !point || point.x < bounds.left || point.x > bounds.right ||
        point.y < bounds.top - 24 || point.y > bounds.bottom + 24) return [];
    const hits = pointerWithin({ ...args, pointerCoordinates: { x: point.x, y: head.top + head.height / 2 } });
    return hits.map(hit => ({ ...hit, data: { ...hit.data, x: point.x } }));
  };

  function columnTarget({ active, over, collisions }: DragMoveEvent): ColumnDrag["target"] {
    const x = collisions?.[0]?.data?.x;
    if (!over || over.id === active.id || typeof x !== "number") return null;
    const after = x > over.rect.left + over.rect.width / 2;
    const key = String(over.id);
    const next = moveColumn(columnOrder, String(active.id), key, after);
    if (next.every((id, index) => columnOrder[index] === id)) return null;
    return { key, after };
  }

  // 线条不得越出表格右缘，否则会撑出 1–2px 横向滚动
  const clampLine = (x: number, half: number) => Math.min(Math.max(x, half), tableWidth - half);
  let insertX: number | null = null;
  if (colDrag?.target) {
    const { key, after } = colDrag.target;
    insertX = clampLine(after ? rightEdges[key] : rightEdges[key] - widths[key], 1.5);
  }

  return (
    <DndContext sensors={sensors} collisionDetection={columnCollision}
      onDragMove={(event) => setColDrag({ key: String(event.active.id), target: columnTarget(event) })}
      onDragOver={(event) => setColDrag({ key: String(event.active.id), target: columnTarget(event) })}
      onDragCancel={() => setColDrag(null)}
      onDragEnd={(event) => {
        setColDrag(null);
        const target = columnTarget(event);
        if (target) table.setColumnOrder(moveColumn(columnOrder, String(event.active.id), target.key, target.after));
      }}>
      <CancelDragOnBlur />
      <SortableContext items={columnOrder} strategy={horizontalListSortingStrategy}>
    <div ref={scrollRef} data-table-viewport="" className="surface-float min-h-0 overflow-auto" style={{ flex: "0 1 auto", height: contentHeight }} tabIndex={0} role="region" aria-label="主机列表，可横向滚动">
      <div className="relative" style={{ width: tableWidth }}>
        <Table
          ref={tableRef}
          style={{ tableLayout: "fixed", width: tableWidth }}
        >
          {/* 吸顶表头用 surface 底遮住滚动内容；底线画在 th::after 上，collapse 模式下的边框吸顶时会滚走 */}
          <TableHeader ref={headRef} className="sticky top-0 z-[1] bg-surface text-xs font-semibold text-muted">
            <TableRow className="h-table-head">
              {ordered.map((column) => {
                const sorted = sortKey === column.key ? sortOrder : null;
                return (
                  <SortableHead
                    id={column.key}
                    key={column.key}
                    data-col-key={column.key}
                    aria-sort={sorted || undefined}
                    className={cn(
                      "relative select-none truncate px-3 font-semibold",
                      TH_STICKY_LINE,
                      column.pinned && "bg-surface",
                      column.align === "center" && "text-center",
                      column.align === "right" && "text-right",
                      colDrag?.key === column.key ? "cursor-grabbing opacity-50" : "cursor-pointer",
                    )}
                    style={{ width: widths[column.key], ...(column.pinned ? { position: "sticky", left: 0, zIndex: 3, boxShadow: "1px 0 var(--color-line)" } : {}) }}
                    onClick={table.getColumn(column.key)?.getToggleSortingHandler()}
                  >
                    <span className="inline-flex items-center gap-1">
                      {column.label}
                      {sorted === "ascending" ? " ↑" : null}
                      {sorted === "descending" ? " ↓" : null}
                    </span>
                  </SortableHead>
                );
              })}
            </TableRow>
          </TableHeader>
          <VirtualTableBody rows={table.getRowModel().rows} colSpan={ordered.length || 1}
            empty={
              <TableRow className="h-table-row">
                <TableCell colSpan={ordered.length || 1} className="px-3 text-muted">
                  {empty}
                </TableCell>
              </TableRow>
            }>
            {({ original: row, id }, index, measure) => (
              <TableRow
                {...measure}
                key={id}
                className={cn("h-table-row border-b border-line bg-surface", onRowDoubleClick && "hover:bg-item-hover")}
                onDoubleClick={() => onRowDoubleClick?.(row)}
              >
                {ordered.map((column) => (
                  <TableCell
                    key={column.key}
                    className={cn(
                      "px-3 text-ink",
                      column.wrap ? "whitespace-normal align-middle" : "truncate",
                      column.align === "center" && "text-center",
                      column.align === "right" && "text-right",
                      colDrag?.key === column.key && "opacity-50",
                    )}
                    style={{ width: widths[column.key], ...(column.pinned ? { position: "sticky", left: 0, zIndex: 1, background: "inherit", boxShadow: "1px 0 var(--color-line)" } : {}) }}
                  >
                    {column.render(row, index)}
                  </TableCell>
                ))}
              </TableRow>
            )}
          </VirtualTableBody>
        </Table>
        {insertX != null ? <div className="table-col-insert absolute top-0 bottom-0 z-2 w-[3px] -ml-[1.5px] bg-accent [box-shadow:0_0_0_2px_var(--color-accent-soft)] pointer-events-none" style={{ left: insertX }} /> : null}
      </div>
    </div>
      </SortableContext>
    </DndContext>
  );
}
