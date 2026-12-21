import { beforeEach, expect, test } from "bun:test";

const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  },
});

const {
  savePendingFdaFollowUp,
  readPendingFdaFollowUp,
  consumePendingFdaFollowUp,
  clearPendingFdaFollowUp,
} = await import("../src/react/components/local/fda-followup");

beforeEach(() => {
  store.clear();
});

test("persists and consumes follow-up intent for matching page", () => {
  const t0 = 1_700_000_000_000;
  savePendingFdaFollowUp("sunburst", true, t0);
  expect(readPendingFdaFollowUp(t0 + 10_000)).toEqual({
    page: "sunburst",
    autoScan: true,
    createdAt: t0,
  });
  expect(consumePendingFdaFollowUp("storage", t0 + 10_000)).toBeNull();
  expect(consumePendingFdaFollowUp("sunburst", t0 + 10_000)).toEqual({
    page: "sunburst",
    autoScan: true,
    createdAt: t0,
  });
  expect(readPendingFdaFollowUp(t0 + 10_000)).toBeNull();
});

test("expires stale follow-up intent after TTL", () => {
  const t0 = 1_700_000_000_000;
  savePendingFdaFollowUp("storage", true, t0);
  expect(readPendingFdaFollowUp(t0 + 16 * 60 * 1000)).toBeNull();
  expect(store.size).toBe(0);
});

test("clearPendingFdaFollowUp removes pending record", () => {
  const t0 = 1_700_000_000_000;
  savePendingFdaFollowUp("sunburst", false, t0);
  clearPendingFdaFollowUp();
  expect(readPendingFdaFollowUp(t0)).toBeNull();
});

test("rejects damaged, invalid and future follow-up records", () => {
  savePendingFdaFollowUp("storage", false);
  const key = [...store.keys()][0];
  const pending = { page: "storage", createdAt: Date.now(), autoScan: true };
  for (const raw of [
    "{", "null", "false", "{}",
    JSON.stringify({ ...pending, page: "untrusted" }),
    JSON.stringify({ ...pending, autoScan: "true" }),
    JSON.stringify({ ...pending, createdAt: "123" }),
    JSON.stringify({ ...pending, createdAt: Date.now() + 90_000 }),
  ]) {
    store.set(key, raw);
    expect(readPendingFdaFollowUp()).toBeNull();
    expect(store.size).toBe(0);
  }
});
