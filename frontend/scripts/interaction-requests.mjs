import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";

// 在页面加载前替代原生接口，记录入参，允许模拟慢请求、失败和乱序返回。
export async function capture(page, name) {
  const calls = [];
  const events = new EventEmitter();
  await page.exposeFunction(name, (...args) => new Promise((resolve, reject) => {
    calls.push({ args, resolve, reject });
    events.emit("call");
  }));
  return {
    get calls() { return calls.map(request => request.args); },
    async at(index) {
      if (!calls[index]) await once(events, "call", { signal: AbortSignal.timeout(8000) });
      assert(calls[index], name + " 缺少第 " + (index + 1) + " 次调用");
      return calls[index];
    },
  };
}
