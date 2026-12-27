import { createExpandedRowModel, rowExpandingFeature, createSortedRowModel, rowSelectionFeature, rowSortingFeature, tableFeatures } from "@tanstack/react-table";

export const expandedTableFeatures = tableFeatures({ rowExpandingFeature, expandedRowModel: createExpandedRowModel() });
export const sortedTableFeatures = tableFeatures({ rowSortingFeature, sortedRowModel: createSortedRowModel() });
export const selectableTableFeatures = tableFeatures({ ...sortedTableFeatures, rowSelectionFeature });
