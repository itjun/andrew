import { expect, test } from "bun:test";
import { renderToStaticMarkup as render } from "react-dom/server";
import { InteractiveDataTable } from "../src/react/components/data-table";
import { moveColumn } from "../src/utils/groupTableState";

test("分组表格按保存的列序显示，排序标记跟随对应列", () => {
  const columns = ["host", "cpu", "disk"].map((key) => ({
    key, label: key, width: 120, render: (row: Record<string, string>) => row[key],
  }));
  const html = render(<InteractiveDataTable columns={columns}
    data={[{ host: "demo", cpu: "12%", disk: "55%" }]}
    columnOrder={["host", "disk", "cpu"]}
    sortKey="cpu" sortOrder="descending"
    onColumnOrderChange={() => {}} onSortChange={() => {}} />);
  expect(html).toMatch(/data-col-key="cpu"[^>]*aria-sort="descending"/);
  expect(html.indexOf("55%")).toBeGreaterThan(html.indexOf("demo"));
  expect(html.indexOf("12%")).toBeGreaterThan(html.indexOf("55%"));
});

test("向前和向后移列都区分落点前后，拖回原位或无效目标保留原顺序", () => {
  const order = ["a", "b", "c"];
  expect(moveColumn(order, "a", "c", false)).toEqual(["b", "a", "c"]);
  expect(moveColumn(order, "a", "c", true)).toEqual(["b", "c", "a"]);
  expect(moveColumn(order, "c", "a", true)).toEqual(["a", "c", "b"]);
  expect(moveColumn(order, "c", "b", true)).toEqual(order);
  expect(moveColumn(order, "a", "missing", true)).toEqual(order);
  expect(order).toEqual(["a", "b", "c"]);
});

test("指标双向排序都把空值留在末尾，并保持相同数值的原始顺序", () => {
  const data = [
    { name: "missing", value: null },
    { name: "first", value: 10 },
    { name: "second", value: 10 },
    { name: "small", value: 2 },
  ];
  for (const order of ["ascending", "descending"] as const) {
    const html = render(<InteractiveDataTable data={data}
      columns={[{ key: "cpu", label: "CPU", width: 120, sortValue: row => row.value, render: row => row.name }]}
      columnOrder={["cpu"]} sortKey="cpu" sortOrder={order}
      onColumnOrderChange={() => {}} onSortChange={() => {}} />);
    const names = [...html.matchAll(/<td[^>]*>([^<]+)<\/td>/g)].map(match => match[1]);
    expect(names).toEqual(order === "ascending"
      ? ["small", "first", "second", "missing"]
      : ["first", "second", "small", "missing"]);
  }
});
