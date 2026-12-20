import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AppearancePreviews, ThemePreviews } from "../src/react/components/settings-appearance";
import { NotifyPreviewNavigation } from "../src/react/components/notify/preview-navigation";
import { defaultParams, LOCAL_ID } from "../src/react/components/speedtest/format";
import { ParamsForm } from "../src/react/components/speedtest/params-form";
import { TransferPath } from "../src/react/components/speedtest/transfer-path";

test("外观预览的主题和明暗模式是两个独立的原生单选组", () => {
  const html = renderToStaticMarkup(<>
    <ThemePreviews value="malt" onChange={() => {}} />
    <AppearancePreviews os="mac" colorTheme="malt" value="system" onChange={() => {}} />
  </>);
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

test("测速参数按协议和测速模式展示，运行中锁定数值", () => {
  const tcp = renderToStaticMarkup(<ParamsForm value={defaultParams()} onChange={() => {}} />);
  expect(tcp).toContain("方向");
  expect(tcp).not.toContain("目标带宽");
  expect(tcp).toMatch(/aria-expanded="false"/);
  const udp = renderToStaticMarkup(
    <ParamsForm value={{ ...defaultParams(), protocol: "udp" }} fixedDirection="forward" disabled onChange={() => {}} />,
  );
  expect(udp).toContain("目标带宽");
  expect(udp).not.toContain("方向");
  const inputs = udp.match(/<input\b[^>]*role="spinbutton"[^>]*>/g) ?? [];
  expect(inputs).toHaveLength(3);
  expect(inputs.every((element) => element.includes("disabled="))).toBe(true);
});

test("双向测速保留两个方向，收到完成事件才显示 100% 进度", () => {
  const props = { a: LOCAL_ID, b: "host-b", direction: "bidir", duration: 10 };
  const idle = renderToStaticMarkup(<TransferPath {...props} />);
  expect(idle).toContain("A → B");
  expect(idle).toContain("B → A");
  expect(idle).not.toContain("测速进度");
  const running = renderToStaticMarkup(<TransferPath {...props} phase="running" elapsed={12} />);
  const done = renderToStaticMarkup(<TransferPath {...props} phase="done" elapsed={12} />);
  expect(running).toMatch(/<progress[^>]*value="99"/);
  expect(done).toMatch(/<progress[^>]*value="100"/);
  expect(done).toContain("已用 10 / 10 秒");
});
