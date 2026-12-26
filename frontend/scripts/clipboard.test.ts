import { expect, mock, test } from "bun:test";

const writes: string[] = [];
mock.module("@wailsio/runtime", () => ({
  Clipboard: { SetText: async (text: string) => { writes.push(text); } },
}));
const { copyText } = await import("../src/utils/clipboard");

test("复制主机信息期间再复制 IP，最后一次点击的内容留在剪贴板", async () => {
  const host = Promise.withResolvers<string>();
  const first = copyText(() => host.promise);
  const next = copyText("192.0.2.1");
  await Promise.resolve();
  expect(writes).toEqual([]);
  host.resolve("主机信息");
  await Promise.all([first, next]);
  expect(writes).toEqual(["主机信息", "192.0.2.1"]);
});

test("生成主机信息失败后仍可复制下一项", async () => {
  writes.length = 0;
  const first = copyText(async () => { throw new Error("无法读取主机"); });
  const next = copyText("192.0.2.2");
  await expect(first).rejects.toThrow("无法读取主机");
  await next;
  expect(writes).toEqual(["192.0.2.2"]);
});
