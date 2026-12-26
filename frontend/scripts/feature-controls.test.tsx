import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AppearancePreviews, ThemePreviews } from "../src/react/components/settings-appearance";
import { NotifyPreviewNavigation } from "../src/react/components/notify/preview-navigation";

test("外观预览的主题和明暗模式是两个独立的单选组，保留表单值", () => {
  const html = renderToStaticMarkup(<>
    <ThemePreviews value="malt" onChange={() => {}} />
    <AppearancePreviews os="mac" colorTheme="malt" value="system" onChange={() => {}} />
  </>);
  expect(html.match(/role="radiogroup"/g)).toHaveLength(2);
  expect(html.match(/role="radio"/g)).toHaveLength(5);
  expect(html.match(/aria-checked="true"/g)).toHaveLength(2);
  const radios = html.match(/<input\b[^>]*type="radio"[^>]*>/g) ?? [];
  const names = radios.map((element) => element.match(/name="([^"]+)"/)?.[1]);
  expect(radios).toHaveLength(5);
  expect(names.every(Boolean)).toBe(true);
  expect(new Set(names.slice(0, 2)).size).toBe(1);
  expect(new Set(names.slice(2)).size).toBe(1);
  expect(names[0]).not.toBe(names[2]);
  const selected = radios.filter((element) => element.includes("checked="));
  expect(selected).toHaveLength(2);
  expect(selected[0]).toContain('value="malt"');
  expect(selected[1]).toContain('value="system"');
});

test("发送渠道的预览保留当前消息状态和消息类型", () => {
  const html = renderToStaticMarkup(
    <NotifyPreviewNavigation state="up" category="app" onStateChange={() => {}} onCategoryChange={() => {}} />,
  );
  expect(html).toContain('aria-label="消息状态"');
  expect(html).toMatch(/<button[^>]*aria-checked="true"[^>]*>恢复</);
  expect(html).toContain('aria-label="消息类型"');
  expect(html).toContain("应用探活");
});
