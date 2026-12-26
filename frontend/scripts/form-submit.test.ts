import { expect, test } from "bun:test";
import { groupNameSchema } from "../src/react/lib/group-name";
import { submitOnce } from "../src/react/lib/submit-once";

test("按回车和点击按钮共用提交锁，异步校验和保存期间只能进入一次", async () => {
  const lock = { current: false };
  const calls: string[] = [];
  let resolve!: () => void;
  const pending = new Promise<void>((done) => { resolve = done; });
  const save = submitOnce(lock, async () => {
    calls.push("validate");
    await Promise.resolve();
    calls.push("save");
    await pending;
  });
  const remove = submitOnce(lock, async () => { calls.push("remove"); });

  const first = save();
  await save();
  await remove();
  expect(calls).toEqual(["validate", "save"]);
  resolve();
  await first;
  await remove();
  expect(calls).toEqual(["validate", "save", "remove"]);
});

test("提交异常交给调用方处理，失败后可以重试", async () => {
  const lock = { current: false };
  let attempts = 0;
  const save = submitOnce(lock, async () => {
    if (++attempts === 1) throw new Error("保存失败");
  });
  await expect(save()).rejects.toThrow("保存失败");
  await save();
  expect(attempts).toBe(2);
  expect(lock.current).toBe(false);
});

test("切页重建后仍拦截相同目标和重叠批次，独立操作可执行，失败后释放", async () => {
  const calls: string[] = [];
  let reject!: (error: Error) => void;
  const pending = new Promise<void>((_, fail) => { reject = fail; });
  const first = submitOnce({ current: false }, () => pending, ["a", "b"])();
  const submit = (name: string, ...keys: string[]) =>
    submitOnce({ current: false }, async () => { calls.push(name); }, keys)();
  await submit("相同", "a");
  await submit("重叠", "b", "c");
  await submit("独立", "c");
  reject(new Error("失败"));
  await expect(first).rejects.toThrow("失败");
  await submit("重试", "a", "b");
  expect(calls).toEqual(["独立", "重试"]);
});

test("新建与重命名分组共用同一套名称规则", () => {
  expect(groupNameSchema.parse("  01-App-server  ")).toBe("01-App-server");
  for (const name of ["", "  ", "-demo", "demo-", "a--b", "app 1", "demo/x"]) {
    expect(groupNameSchema.safeParse(name).success).toBe(false);
  }
});
