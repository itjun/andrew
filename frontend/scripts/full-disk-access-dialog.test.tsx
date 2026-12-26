import { expect, mock, test } from "bun:test";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DiskAccessState } from "../src/react/components/local/disk-access-flow";
import * as dialogUI from "../src/react/components/ui/dialog";

// 服务端渲染不挂载 Portal，保留实际的标题、说明和按钮，捕获交给 Radix 的外部点击处理。
type ContentProps = ComponentProps<typeof dialogUI.DialogContent>;
let onOutside: ContentProps["onPointerDownOutside"];
mock.module("../src/react/components/ui/dialog", () => ({
  ...dialogUI,
  DialogContent: (props: ContentProps) => {
    onOutside = props.onPointerDownOutside;
    return props.children;
  },
}));
mock.module("../src/react/components/page", () => ({ Notice: () => null }));
const { FullDiskAccessDialog } = await import("../src/react/components/local/full-disk-access-dialog");

function render(dialog: DiskAccessState) {
  const check = mock(async (_source: "focus" | "manual" | "timer") => {});
  const scan = {
    dialog, flow: { check }, trigger: { current: null },
    statusQuery: { data: { appBundlePath: "/Applications/Andrew.app" } },
  } as unknown as ComponentProps<typeof FullDiskAccessDialog>["scan"];
  const html = renderToStaticMarkup(<FullDiskAccessDialog scan={scan} />);
  const outside = new CustomEvent("dismissableLayer.pointerDownOutside", {
    cancelable: true,
    detail: { originalEvent: new Event("pointerdown") as PointerEvent },
  });
  onOutside?.(outside);
  return { html, check, outside };
}

test("点回 Andrew 空白处保留授权跟进，首次说明仍可取消", () => {
  for (const phase of ["waiting", "unchanged", "paused"] as const) {
    const { check, outside, html } = render({ phase, intent: "scan" });
    expect(outside.defaultPrevented).toBe(true);
    expect(check.mock.calls).toEqual([["focus"]]);
    expect(html).toContain("仅扫描可访问目录");
  }
  const intro = render({ phase: "intro", intent: "scan" });
  expect(intro.outside.defaultPrevented).toBe(false);
  expect(intro.check).not.toHaveBeenCalled();
});

test("重启后手动复查会更新提示，仍不重复建议重启", () => {
  const request = { isRestored: true, intent: "settings" } as const;
  const paused = render({ ...request, phase: "paused" });
  expect(paused.html).toContain("重新打开后仍未确认权限");
  const checked = render({ ...request, phase: "unchanged" });
  expect(checked.html).toContain("仍未检测到权限，正在继续检查");
  expect(checked.html).not.toContain("重启 Andrew…");
  expect(checked.html).not.toContain("仅扫描可访问目录");
});
