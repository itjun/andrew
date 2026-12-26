import { expect, test } from "bun:test";
import { constructTable, tableFeatures } from "@tanstack/react-table";
import { storeReactivityBindings } from "@tanstack/table-core/store-reactivity-bindings";
import { fileSorting, fileTableOptions, selectFileRow } from "../src/utils/sftpTable";

const files = ["file10.txt", "folder", "file3.txt", "file1.txt", "file2.txt", "file4.txt"].map((name, i) => ({
  name, path: "/tmp/" + name, isDir: name === "folder", size: i, modTime: "", mode: "", owner: "", group: "",
}));

function fileTable(id = "kind", desc = false) {
  return constructTable({
    ...fileTableOptions,
    features: tableFeatures({ ...fileTableOptions.features, coreReactivityFeature: storeReactivityBindings() }),
    data: files,
    state: { sorting: fileSorting([{ id, desc }]) },
  });
}

test("SFTP 目录置顶，同类按自然文件名排序，大小排序保留路径身份", () => {
  for (const desc of [false, true]) {
    const rows = fileTable("kind", desc).getRowModel().rows;
    expect(rows.map((row) => row.original.name)).toEqual(["folder", "file1.txt", "file2.txt", "file3.txt", "file4.txt", "file10.txt"]);
  }
  const rows = fileTable("size", true).getRowModel().rows;
  expect(rows.map((row) => row.id)).toEqual([1, 5, 4, 3, 2, 0].map((i) => files[i].path));
});

test("SFTP 连续 Shift 缩短和反向选择都从首次点击开始，选择范围跟随屏幕顺序", () => {
  const table = fileTable();
  const { rows } = table.getRowModel();
  const anchor = { current: "" };
  selectFileRow(rows[2], anchor);
  for (const [to, selection] of [[5, [2, 3, 4, 5]], [3, [2, 3]], [0, [0, 1, 2]]] as const) {
    selectFileRow(rows[to], anchor, { shiftKey: true });
    expect(table.getSelectedRowIds()).toEqual(selection.map((index) => rows[index].id));
  }
  selectFileRow(rows[1], anchor, { metaKey: true });
  selectFileRow(rows[4], anchor, { ctrlKey: true });
  expect(table.getSelectedRowIds()).toEqual([rows[0].id, rows[2].id, rows[4].id]);
});
