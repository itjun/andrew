import { defaultRangeExtractor, type Range } from "@tanstack/react-virtual";

export const VIRTUAL_LIST_THRESHOLD = 48;

// 保留键盘进入列表的首尾行，以及焦点两侧的 Tab 目标，确保滚动后仍按原顺序移动。
export function focusableRange(range: Range, focus: number, focusableRows?: "all" | number[], keepMounted?: number[]) {
  const indices = new Set(defaultRangeExtractor(range));
  const include = (index: number) => {
    if (index >= 0 && index < range.count) indices.add(index);
  };
  keepMounted?.forEach(include);
  if (focusableRows === "all") {
    include(0);
    include(range.count - 1);
    if (focus >= 0) [focus - 1, focus, focus + 1].forEach(include);
  } else if (focusableRows?.length) {
    include(focusableRows[0]);
    include(focusableRows[focusableRows.length - 1]);
    const pos = focusableRows.indexOf(focus);
    if (pos >= 0) focusableRows.slice(Math.max(0, pos - 1), pos + 2).forEach(include);
  }
  return [...indices].sort((a, b) => a - b);
}

// cmdk 在方向键切换时更新关联。初次打开或受控筛选改变选中项时，沿用它生成的选项 ID。
export function syncActiveOption(input: HTMLInputElement | null, menu: HTMLDivElement | null, index: number) {
  if (!menu || !input) return;
  const id = menu.querySelector<HTMLElement>(`[aria-posinset="${index + 1}"]`)?.id;
  for (const node of [input, menu]) {
    if (node.getAttribute("aria-activedescendant") === (id || null)) continue;
    if (id) node.setAttribute("aria-activedescendant", id);
    else node.removeAttribute("aria-activedescendant");
  }
}

// 原生表格只按已挂载的内容定宽。每列保留最宽的样本，普通文本按长度比较，混排内容可传实际字宽。
export function sizingRows<T>(rows: T[], cells: (row: T, index: number) => (string | number)[]) {
  if (rows.length <= VIRTUAL_LIST_THRESHOLD) return;
  const widths: number[] = [];
  const indices: number[] = [];
  rows.forEach((row, index) => {
    cells(row, index).forEach((cell, column) => {
      const width = typeof cell === "number" ? cell : cell.length;
      if (width >= (widths[column] ?? 0)) {
        widths[column] = width;
        indices[column] = index;
      }
    });
  });
  return indices;
}
