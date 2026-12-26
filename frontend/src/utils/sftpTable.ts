import { sortFn_basic, type ColumnDef, type Row, type SortingState } from "@tanstack/react-table";
import type { monitor } from "@/api";
import { selectableTableFeatures } from "./tableFeatures";

const fileNameCollator = new Intl.Collator("zh", { numeric: true, sensitivity: "base" });

export function kindOf(entry: monitor.FileEntry) {
  if (entry.isDir) return "文件夹";
  const index = entry.name.lastIndexOf(".");
  if (index <= 0 || index === entry.name.length - 1) return "文件";
  return entry.name.slice(index + 1).toLowerCase();
}

const fileColumns: ColumnDef<typeof selectableTableFeatures, monitor.FileEntry>[] = [
  { id: "directory", accessorFn: (entry) => !entry.isDir, sortFn: sortFn_basic },
  { id: "name", header: "名称", accessorFn: (entry) => entry.name, sortFn: (a, b) => a.original.name.localeCompare(b.original.name, "zh") },
  { id: "time", header: "修改时间", accessorFn: (entry) => entry.modTime, sortFn: (a, b) => a.original.modTime.localeCompare(b.original.modTime) },
  { id: "size", header: "大小", accessorFn: (entry) => entry.size, sortFn: sortFn_basic },
  { id: "kind", header: "类型", accessorFn: kindOf, sortFn: (a, b, id) => a.getValue<string>(id).localeCompare(b.getValue(id)) },
  { id: "naturalName", accessorFn: (entry) => entry.name, sortFn: (a, b) => fileNameCollator.compare(a.original.name, b.original.name) },
];

export const fileTableOptions = {
  features: selectableTableFeatures,
  columns: fileColumns,
  getRowId: (entry: monitor.FileEntry) => entry.path,
  enableMultiSort: false,
  enableSortingRemoval: false,
  sortDescFirst: false,
};

// 无论升降序都先列目录。按类型排列时，同类文件按自然名称排列。
export function fileSorting(sorting: SortingState) {
  const order = [{ id: "directory", desc: false }, ...sorting];
  if (sorting[0]?.id === "kind") order.push({ id: "naturalName", desc: false });
  return order;
}

export function selectFileRow(
  row: Row<typeof selectableTableFeatures, monitor.FileEntry>,
  anchor: { current: string },
  event?: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean },
) {
  const table = row.table;
  const start = table.getRowModel().rowsById[anchor.current];
  if (event?.shiftKey && start) {
    // 连续按 Shift 时沿用初始落点，范围只包含当前排序和筛选后的文件。
    start.getToggleSelectedHandler()({ target: { checked: true } });
    // resetRowSelection 也会清掉刚设置的范围起点。
    table.setRowSelection({});
    row.getToggleSelectedHandler()({ shiftKey: true, target: { checked: true } });
    return;
  }
  if (event?.metaKey || event?.ctrlKey) row.toggleSelected();
  else table.setRowSelection({ [row.id]: true });
  anchor.current = row.id;
}
