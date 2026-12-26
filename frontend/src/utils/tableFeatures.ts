import { createSortedRowModel, rowSelectionFeature, rowSortingFeature, tableFeatures } from "@tanstack/react-table";

export const sortedTableFeatures = tableFeatures({ rowSortingFeature, sortedRowModel: createSortedRowModel() });
export const selectableTableFeatures = tableFeatures({ ...sortedTableFeatures, rowSelectionFeature });
