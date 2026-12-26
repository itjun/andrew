import { expect, test } from "bun:test";

const saved = new Map([
  ["1pannel.notify.metricMessages", '{"unreadOnly":true,"scrollTop":877}'],
  ["1pannel.notify.appSubs", '{"groupFilter":"dev"}'],
  ["1pannel.notify.rules-app", "invalid"],
]);
Object.assign(globalThis, {
  sessionStorage: {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem(key: string, value: string) {
      if (key.endsWith("certMessages")) throw new Error("quota");
      saved.set(key, value);
    },
  },
});
const { messageViews, subscriptionViews, ruleViews } = await import("../src/react/components/notify/view-state");

test("沿用旧的窗口筛选、滚动位置和存储格式，按来源隔离", () => {
  expect(messageViews.metricMessages.getState()).toMatchObject({
    unreadOnly: true, scrollTop: 877, statusFilter: "all",
  });
  messageViews.metricMessages.setState({ scrollTop: 250 });
  expect(JSON.parse(saved.get("1pannel.notify.metricMessages")!)).toMatchObject({ scrollTop: 250, unreadOnly: true });
  expect(messageViews.appMessages.getState().scrollTop).toBe(0);
  expect(subscriptionViews.appSubs.getState().groupFilter).toBe("dev");
  expect(subscriptionViews.metricSubs.getState().groupFilter).toBe("all");
});

test("存储损坏或不可写时，仍在窗口内记住视图", () => {
  expect(ruleViews.app.getState().scrollTop).toBe(0);
  messageViews.certMessages.setState({ selectedId: "cert-42" });
  expect(messageViews.certMessages.getState().selectedId).toBe("cert-42");
});
