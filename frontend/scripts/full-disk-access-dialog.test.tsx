import { expect, mock, test } from "bun:test";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ConfirmDialog } from "../src/react/components/ui/confirm-dialog";

type Props = ComponentProps<typeof ConfirmDialog>;
mock.module("../src/react/components/ui/confirm-dialog", () => ({
  ConfirmDialog: ({ open, title, body, cancelText, confirmText, isBusy }: Props) => open
    ? <div aria-busy={isBusy}>{title}{body}{cancelText}{confirmText}</div> : null,
}));
const { FullDiskAccessDialog } = await import("../src/react/components/local/full-disk-access-dialog");

function render(phase: string) {
  const scan = { dialog: { phase }, flow: {} } as unknown as ComponentProps<typeof FullDiskAccessDialog>["scan"];
  return renderToStaticMarkup(<FullDiskAccessDialog scan={scan} />);
}

test("缺少权限只提供两个选择，离开弹窗后静默检查", () => {
  const html = render("prompt");
  expect(html).toContain("完全磁盘访问权限");
  expect(html).toContain("暂不授权");
  expect(html).toContain("打开系统设置");
  expect(html).not.toMatch(/验证文件夹|重新检查|访达|重启|抽查/);
  expect(render("opening")).toContain('aria-busy="true"');
  for (const phase of ["closed", "checking", "waiting", "returning"]) expect(render(phase)).toBe("");
});
