import assert from "node:assert/strict";
import { capture } from "./interaction-requests.mjs";

export async function checkDiskTree(page, url) {
  const trees = await capture(page, "readDiskTree");
  const dir = (name, size, children = []) => ({ name, path: "/" + name, size, isDir: true, children });
  const root = { name: "/", path: "", size: 7000, isDir: true, children: [dir("data", 5000), dir("logs", 2000)] };
  const row = name => page.locator(".ds-row .ds-data").filter({ hasText: name });
  const back = page.locator(".ds-bar").getByRole("button", { name: "返回上一级" });
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.goto(url + "?localTree");
  (await trees.at(0)).resolve(root);
  await row("data").click();
  const first = await trees.at(1);
  await back.click();
  await row("data").click();
  await back.waitFor();
  await settle();
  assert.deepEqual(trees.calls, [["", 4], ["/data", 4]], "回到同一路径时复用未完成的目录查询");
  first.resolve(dir("data", 5000, [dir("data/child", 5000)]));
  await row("data/child").waitFor();
  await back.click();
  await row("data").click();
  await row("data/child").waitFor();
  assert.equal(trees.calls.length, 2, "短目录已补齐，不反复查询");
  await back.click();
  await row("logs").click();
  (await trees.at(2)).reject(new Error("目录暂不可读"));
  const error = page.getByText(/目录暂不可读/).first();
  await error.waitFor();
  await back.click();
  await error.waitFor({ state: "hidden" });
  await row("logs").click();
  const late = await trees.at(3);
  await page.getByRole("button", { name: "重新扫描" }).click();
  (await trees.at(4)).resolve(root);
  await row("logs").click();
  (await trees.at(5)).resolve(dir("logs", 2000, [dir("logs/current", 2000)]));
  await row("logs/current").waitFor();
  late.resolve(dir("logs", 2000, [dir("logs/stale", 2000)]));
  await settle();
  assert.equal(await row("logs/stale").count(), 0, "完成时间相同的两次扫描也不能混用结果");
  assert.deepEqual(trees.calls.slice(2), [["/logs", 4], ["/logs", 4], ["", 4], ["/logs", 4]]);

  await page.goto(url + "?localTree&stop");
  (await trees.at(6)).resolve(root);
  await row("data").waitFor();
  await page.getByRole("button", { name: "重新扫描" }).click();
  const interrupted = await trees.at(7);
  await page.getByRole("button", { name: "停止扫描" }).click();
  await row("data").click();
  const resumed = await trees.at(8);
  assert.deepEqual(resumed.args, ["/data", 4], "停止扫描后仍能下钻上次完整结果");
  resumed.resolve(dir("data", 5000, [dir("data/saved", 5000)]));
  interrupted.resolve({ ...root, children: [dir("aborted", 7000)] });
  await row("data/saved").waitFor();
  assert.equal(await row("aborted").count(), 0);
}

export async function checkDiskMotion(page, url, theme) {
  const read = () => page.locator(".ds-canvas [data-node]").evaluateAll(nodes => nodes.map(node => ({
    id: node.getAttribute("data-node"),
    alpha: getComputedStyle(node.tagName === "path" ? node.parentElement : node).opacity,
    geometry: node.getAttribute("d") ?? node.getAttribute("style"),
  })));
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  try {
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme, reducedMotion: "no-preference" });
      await page.goto(url + "?scan");
      for (const mode of ["扇形", "方格"]) {
        await page.emulateMedia({ reducedMotion: "no-preference" });
        await page.getByRole("radio", { name: mode, exact: true }).click();
        await page.locator('.ds-canvas [data-node="/etc"]').waitFor();
        await page.emulateMedia({ reducedMotion: "reduce" });
        await settle();
        const snapshot = await read();
        assert(snapshot.some(node => node.id === "/tmp"), mode + "扫描中显示各分支");
        assert(snapshot.every(node => node.alpha === "1"), mode + "运行中开启减弱动效应立即完成生长");
        await settle();
        assert.deepEqual(await read(), snapshot);
        assert(await page.getByRole("button", { name: "停止扫描" }).isVisible());
        const group = page.locator('.ds-canvas [data-node^="group:"]').first();
        await group.hover();
        await settle();
        const tip = page.getByRole("tooltip").filter({ hasText: "其余" });
        assert(await tip.isVisible(), mode + "合并项也要立即显示提示");
        assert.deepEqual(await tip.evaluate(el => {
          const css = getComputedStyle(el);
          return [css.borderRadius, css.boxShadow, css.animationName];
        }), ["6px", "none", "none"]);
        const points = await group.evaluate(el => {
          const box = el.getBoundingClientRect();
          const hits = [];
          for (let y = Math.ceil(box.top); y < box.bottom; y += 2) {
            for (let x = Math.ceil(box.left); x < box.right; x += 2) {
              if (document.elementFromPoint(x, y)?.closest("[data-node]") === el) hits.push([x, y]);
            }
          }
          return [hits[4], hits.at(-5)];
        });
        let previous;
        for (const point of points) {
          await page.mouse.move(...point);
          await settle();
          await tip.waitFor();
          const current = await tip.boundingBox();
          if (previous) assert.notDeepEqual(current, previous, mode + "同一合并项内移动时提示必须跟随指针");
          previous = current;
        }
        await page.mouse.move(2, 2);
      }
    }
  } finally {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "no-preference" });
  }
}

export async function checkDiskOverlays(page, url) {
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 940, height: 610 });
  for (const [platform, key] of [["MacIntel", "Meta"], ["Linux", "Alt"]]) {
    await page.goto(url + "?mounts&copy&platform=" + platform);
    const back = page.getByRole("button", { name: "返回上一级", exact: true }).first();
    await back.waitFor();
    const fan = page.getByRole("radio", { name: "扇形" });
    await fan.click();
    await fan.press(key + "+ArrowUp");
    await back.waitFor({ state: "detached" });
    assert.equal(await fan.getAttribute("aria-checked"), "true", key + "+↑ 只返回上级");
  }
  await page.goto(url + "?mounts&copy");
  const canvas = page.locator(".ds-canvas");
  const tip = page.getByText(/占本层/).last();
  const menu = page.getByRole("menu");
  const style = el => {
    const css = getComputedStyle(el);
    return { radius: css.borderTopLeftRadius, shadow: css.boxShadow, animation: css.animationName, opacity: css.opacity };
  };
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  for (const mode of ["扇形", "方格"]) {
    await page.getByRole("radio", { name: mode }).click();
    await canvas.locator("[data-node]").first().waitFor();
    await canvas.evaluate(el => Promise.all(el.getAnimations({ subtree: true }).map(a => a.finished)));
    const points = await canvas.evaluate(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      const hits = [];
      for (let j = y + 8; j < y + height; j += 10) {
        for (let i = x + 8; i < x + width; i += 10) {
          if (document.elementFromPoint(i, j)?.closest(".ds-canvas [data-node]")) hits.push([i, j]);
        }
      }
      return [hits[Math.floor(hits.length / 3)], hits.at(-1)];
    });
    let last;
    for (const [x, y] of points) {
      await page.mouse.move(x, y);
      await settle();
      assert(await tip.isVisible(), mode + "提示应立即显示");
      const box = await tip.boundingBox();
      assert.deepEqual(await tip.evaluate(style), { radius: "6px", shadow: "none", animation: "none", opacity: "1" });
      assert(box.x >= 0 && box.y >= 0 && box.x + box.width <= 940 && box.y + box.height <= 610, "提示不得超出窗口");
      assert(y < box.y || y > box.y + box.height, "提示避开鼠标");
      if (last) assert.notDeepEqual(box, last, "在同一区域内移动时提示也要跟随");
      last = box;
    }
    await page.mouse.click(...points[1], { button: "right" });
    await menu.waitFor();
    const appearance = await menu.evaluate(style);
    assert.equal(appearance.radius, "6px");
    assert.equal(appearance.shadow, "none");
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
    await page.mouse.move(4, 4);
    await tip.waitFor({ state: "hidden" });
    await page.emulateMedia({ reducedMotion: "reduce" });
  }
  await page.getByRole("radio", { name: "扇形" }).click();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize(viewport);
}

export async function checkDiskHits(page, url) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(url + "?mounts&focus=/&copy");
  const canvas = page.locator(".ds-canvas");
  const tip = page.getByRole("tooltip").filter({ hasText: "占本层" });
  for (const mode of ["扇形", "方格"]) {
    await page.getByRole("radio", { name: mode }).click();
    await canvas.locator('[data-node="/etc/test"]').waitFor();
    // 命中由浏览器按实际 SVG 路径和方格叠放顺序决定。
    for (const key of ["/etc", "/etc/test"]) {
      const target = await canvas.evaluate((el, key) => {
        const box = el.getBoundingClientRect();
        for (let y = box.y + 8; y < box.bottom; y += 10) {
          for (let x = box.x + 8; x < box.right; x += 10) {
            const hit = document.elementFromPoint(x, y)?.closest("[data-node]");
            if (hit?.dataset.node === key) return { x, y };
          }
        }
      }, key);
      assert(target, mode + "有可点击的" + key);
      await page.mouse.move(target.x, target.y);
      await tip.waitFor();
      assert.equal(await tip.locator("b").textContent(), key);
      await page.locator(".ds-list .ds-hot").getByText("etc", { exact: true }).waitFor();
    }
    const row = page.locator(".ds-list .ds-row").first();
    await row.hover();
    await tip.waitFor({ state: "hidden" });
    await canvas.locator('[data-node="/etc"].ds-highlight').waitFor();
  }
  await page.getByRole("radio", { name: "扇形" }).click();
  await page.emulateMedia({ reducedMotion: "no-preference" });
}

export async function checkLargeFiles(page, url) {
  const scans = await capture(page, "scanLarge");
  const cancels = await capture(page, "stopLarge");
  await page.goto(url + "?largest");
  const partition = name => page.getByRole("row").filter({ hasText: "disk-" + name }).first();
  const root = partition("/");
  const srv = partition("/srv");
  const start = row => row.getByRole("button", { name: /扫描大文件|重新扫描|重试扫描/ });
  const cancel = row => row.getByRole("button", { name: "取消扫描" });
  await start(root).waitFor();
  assert.equal(scans.calls.length, 0);
  await start(root).evaluate(el => { el.click(); el.click(); });
  const first = await scans.at(0);
  assert.deepEqual(scans.calls, [["first", "/", 10]]);
  await cancel(root).waitFor();
  assert(await start(srv).isDisabled());
  await srv.getByRole("button", { name: "/srv" }).click();
  await page.getByText(/可切回该分区查看或取消/).waitFor();
  const sample = name => ({ files: [{ name, path: "/data/" + name, dir: "/data", size: 80 }], elapsedMs: 1234 });
  first.resolve(sample("first.log"));
  await start(srv).click();
  const second = await scans.at(1);
  assert.deepEqual(second.args, ["first", "/srv", 10]);
  second.reject(new Error("没有权限"));
  await srv.getByText("扫描失败").waitFor();
  await root.getByRole("button", { name: /根目录/ }).click();
  await page.getByText("/data/first.log", { exact: true }).waitFor();
  await start(srv).click();
  const third = await scans.at(2);
  await cancel(srv).evaluate(el => { el.click(); el.click(); });
  (await cancels.at(0)).resolve();
  await srv.getByText("扫描已取消").waitFor();
  await start(srv).click();
  const pending = await scans.at(3);
  third.resolve(sample("obsolete.log"));
  await cancel(srv).waitFor();
  await page.getByRole("button", { name: "切换主机" }).click();
  (await cancels.at(1)).resolve();
  pending.resolve(sample("another-host.log"));
  await start(root).waitFor();
  await page.evaluate(() => { window.dispatchEvent(new Event("focus")); window.dispatchEvent(new Event("online")); });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(scans.calls.length, 4, "换主机、恢复焦点和联网不会自动扫描");
  assert.deepEqual(cancels.calls, [["first", "/srv"], ["first", "/srv"]]);
  assert.equal(await page.getByText(/obsolete.log|another-host.log|first.log/).count(), 0);
}
