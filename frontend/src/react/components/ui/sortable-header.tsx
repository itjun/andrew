import type { Column_RowSorting, RowData, TableFeatures } from "@tanstack/react-table";
import { Button } from "./button";
import { TableHead } from "./table";

export function SortableHeader({
  label,
  column,
  className,
  align = "left",
}: {
  label: string;
  column: Pick<Column_RowSorting<TableFeatures, RowData>, "getIsSorted" | "getToggleSortingHandler"> | undefined;
  className: string;
  align?: "left" | "right";
}) {
  const direction = column?.getIsSorted();
  const arrow = direction ? (direction === "asc" ? "↑" : "↓") : "↕";
  return (
    <TableHead
      aria-sort={direction ? (direction === "asc" ? "ascending" : "descending") : "none"}
      className={className}
    >
      <Button
        variant="row"
        className={`gap-1 focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent ${align === "right" ? "justify-end text-right" : "justify-start"} ${direction ? "text-ink" : "text-muted"}`}
        onClick={column?.getToggleSortingHandler()}
        data-tip={`${label}：点击排序，再次点击切换升降序`}
      >
        <span>{label}</span>
        <span aria-hidden="true" className="text-xs text-muted">
          {arrow}
        </span>
      </Button>
    </TableHead>
  );
}
