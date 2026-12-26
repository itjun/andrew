import { storeReactivityBindings } from "@tanstack/table-core/store-reactivity-bindings";
import { constructTable, tableFeatures, type RowData } from "@tanstack/react-table";
import { groupSortColumn, groupTableFeatures, type GroupSortValue } from "../src/utils/groupTableState";

// 复用页面的列定义，直接检查 TanStack 生成的行模型。
export function sortRowsByGroupValue<T extends RowData>(
  rows: readonly T[],
  valueOf: (row: T) => GroupSortValue,
  order: "ascending" | "descending"
): T[] {
  const features = tableFeatures({ ...groupTableFeatures, coreReactivityFeature: storeReactivityBindings() });
  const table = constructTable({
    features,
    columns: [{ id: "value", ...groupSortColumn(valueOf) }],
    data: [...rows],
    state: { sorting: [{ id: "value", desc: order === "descending" }] },
  });
  return table.getRowModel().rows.map((row) => row.original);
}
