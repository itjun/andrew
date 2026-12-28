import assert from "node:assert/strict";
import { capture } from "./interaction-requests.mjs";

async function replaceConnection(page, host) {
  const previous = await page.evaluate(name => {
    const reads = document.documentElement.dataset.hostReads;
    window.dispatchEvent(new CustomEvent("qa-replace-connection", { detail: name }));
    window._wails.dispatchWailsEvent({ name: "panel-config-imported", data: null });
    return reads;
  }, host);
  await page.waitForFunction(reads => document.documentElement.dataset.hostReads !== reads, previous);
}

async function openRack(page, origin, theme, flags) {
  await page.goto(origin + "/scripts/host-shortcuts-qa.html?theme=" + theme + "&" + flags);
  await page.getByText("全部主机", { exact: true }).first().click();
  await page.locator('[data-drop-group="dev"] [data-group-head]').waitFor();
}

async function checkBusyDialog(page, submit) {
  for (const key of ["Control+Tab", "Meta+o", "Meta+,", "Meta+r", "Enter"]) {
    await page.keyboard.press(key);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert(await submit.isVisible() && await submit.isDisabled(), key + " 不应离开正在提交的确认框");
    assert.equal(await page.locator(".host-open-row").count(), 0);
  }
}

export async function checkLazyForms(page, origin, theme) {
  const loads = [];
  const watch = request => {
    const file = new URL(request.url()).pathname.split("/").pop();
    if (["group-settings-dialog.tsx", "host-rename-dialog.tsx", "agent-fleet-check-dialog.tsx"].includes(file)) loads.push(file);
  };
  page.on("request", watch);
  try {
    await openRack(page, origin, theme, "many");
    assert.deepEqual(loads, [], "打开机柜不需要加载编辑表单或 Agent 批量检查表");
    for (const [selector, action, name] of [
      ['[data-host-sort="dev-build"]', "重命名", "dev-build"],
      ['[data-drop-group="dev"] [data-group-head]', "分组设置", "开发环境"],
    ]) {
      const dialog = page.getByRole("dialog");
      const field = dialog.getByRole("textbox");
      for (let i = 0; i < 2; i++) {
        await page.locator(selector).first().click({ button: "right" });
        await page.getByRole("menuitem", { name: action }).click();
        await field.waitFor();
        await field.and(page.locator(":focus")).waitFor();
        assert.equal(await field.inputValue(), name);
        if (action === "重命名") {
          await page.keyboard.type("new");
          assert.equal(await field.inputValue(), "new", "进入重命名时应选中原名称，直接输入就能替换");
        }
        await field.fill("未保存");
        await field.press("Escape");
        await dialog.waitFor({ state: "detached" });
      }
    }
    const check = page.getByRole("button", { name: "检查 Agent", exact: true });
    const table = page.getByRole("table", { name: "Agent 检查结果" });
    await check.focus();
    await check.hover();
    assert.equal(await page.locator("html").getAttribute("data-fleet-reads"), null, "提前加载表格不能发起主机检查");
    for (let i = 0; i < 2; i++) {
      if (!i) await check.press("Enter");
      else await check.click();
      await table.waitFor();
      await page.getByText(/检查完成：/).waitFor();
      await page.keyboard.press("Escape");
      await table.waitFor({ state: "detached" });
    }
    assert.equal(await page.locator("html").getAttribute("data-fleet-reads"), "60", "每次只检查一次当前的 30 台主机");
    await page.locator('[data-drop-group="dev"] [data-group-head]').click({ button: "right" });
    await page.getByRole("menuitem", { name: "打开列表" }).click();
    await page.getByRole("region", { name: "分组操作" }).getByRole("button", { name: "检查 Agent" }).click();
    await page.getByText(/检查完成：/).waitFor();
    assert.equal(await page.locator("html").getAttribute("data-fleet-reads"), "62", "分组入口只检查当前分组");
    assert.deepEqual(await table.locator('th[scope="row"]').allTextContents(), ["dev-build", "gateway"]);
    await page.keyboard.press("Escape");
    await table.waitFor({ state: "detached" });
    // 已打开的分组会跨页面保存在侧栏。关闭它，让后续拖拽检查从未分组的列表开始。
    const group = page.locator('[data-rail-key="group:dev"]');
    await group.click({ button: "right" });
    await page.getByRole("menuitem", { name: "关闭分组页" }).click();
    await group.waitFor({ state: "detached" });
    assert.deepEqual(loads, ["host-rename-dialog.tsx", "group-settings-dialog.tsx", "agent-fleet-check-dialog.tsx"]);
  } finally {
    page.off("request", watch);
  }
}

export async function checkGroupDeletion(page, origin, theme) {
  const requests = await capture(page, "groupOperation");
  await openRack(page, origin, theme, "deletion");
  const preview = async id => {
    await page.locator(`[data-drop-group="${id}"] [data-group-head]`).click({ button: "right" });
    await page.getByRole("menuitem", { name: /删除分组/ }).click();
  };
  await preview("dev");
  await preview("apps");
  const latest = await requests.at(1);
  assert.deepEqual(requests.calls, [["预览", "dev"], ["预览", "apps"]]);
  latest.resolve();
  const confirm = page.getByRole("button", { name: "删除", exact: true });
  await confirm.waitFor();
  (await requests.at(0)).resolve();
  await confirm.click();
  const deletion = await requests.at(2);
  assert.deepEqual(deletion.args, ["删除", "apps"], "旧预览不能替换已打开的删除目标");
  await page.keyboard.press("Escape");
  assert(await confirm.isDisabled());
  assert.equal(requests.calls.length, 3);
  deletion.resolve();
  await confirm.waitFor({ state: "detached" });
  await page.getByText(/已删除，刷新列表失败.*模拟列表刷新失败/).waitFor();
  await page.keyboard.press("Meta+r");
  await page.locator('[data-drop-group="apps"]').waitFor({ state: "detached" });
  assert.equal(requests.calls.length, 3, "刷新失败时只重读主机列表，不能重复删除");
  await preview("dev");
  (await requests.at(3)).reject(new Error("预览失败"));
  await page.getByText(/预览失败/).first().waitFor();
  assert.equal(await confirm.count(), 0, "预览失败不能继续删除");

  const firstHost = page.locator('[data-host-sort="dev-build"]');
  const secondHost = page.locator('[data-host-sort="gateway"]');
  await firstHost.click();
  await secondHost.click({ modifiers: ["Shift"] });
  await secondHost.click({ button: "right" });
  await page.getByRole("menuitem", { name: "删除", exact: true }).click();
  await confirm.click();
  const firstDelete = await requests.at(4);
  await checkBusyDialog(page, confirm);
  firstDelete.resolve();
  (await requests.at(5)).reject(new Error("第二台删除失败"));
  await page.getByRole("alertdialog").getByText(/第二台删除失败/).waitFor();
  await firstHost.waitFor({ state: "detached" });
  assert(!(await page.getByRole("alertdialog").innerText()).includes("dev-build"));
  await confirm.press("Enter");
  (await requests.at(6)).resolve();
  await secondHost.waitFor({ state: "detached" });
  assert.deepEqual(requests.calls.slice(4), [
    ["删除主机", "dev-build"], ["删除主机", "gateway"], ["删除主机", "gateway"],
  ]);

  await openRack(page, origin, theme, "deletion&fleet");
  await firstHost.click();
  await secondHost.click({ modifiers: ["Shift"] });
  const search = page.getByLabel("筛选主机");
  await search.fill("gateway");
  await firstHost.waitFor({ state: "detached" });
  await secondHost.click({ button: "right" });
  await page.getByRole("menuitem", { name: "删除", exact: true }).click();
  const body = await page.getByRole("alertdialog").innerText();
  assert(body.includes("gateway") && !body.includes("dev-build"), "删除只处理当前筛选结果里的已选主机");
  await confirm.click();
  const filtered = await requests.at(7);
  assert.deepEqual(filtered.args, ["删除主机", "gateway"]);
  filtered.resolve();
  await confirm.waitFor({ state: "detached" });
  await search.fill("");
  await firstHost.waitFor();
  assert.equal(requests.calls.length, 8);
  assert((await firstHost.getAttribute("aria-label")).includes("已选中"), "筛选外的选择也应保留");
  for (const [index, outcome] of ["超时", "回读失败"].entries()) {
    await openRack(page, origin, theme, "deletion");
    await firstHost.click({ button: "right" });
    await page.getByRole("menuitem", { name: "删除", exact: true }).click();
    await confirm.click();
    (await requests.at(8 + index)).resolve(outcome);
    if (outcome === "回读失败") {
      await page.getByRole("alertdialog").getByText(/模拟列表刷新失败/).waitFor();
      await confirm.click();
    }
    await confirm.waitFor({ state: "detached" });
    await firstHost.waitFor({ state: "detached" });
    await page.getByText(/模拟删除超时/).first().waitFor();
    assert.equal(requests.calls.length, 9 + index, "超时后已从列表删除的主机不能再删除一次");
  }

  await page.locator('[data-drop-group="dev"] [data-group-head]').click({ button: "right" });
  await page.getByRole("menuitem", { name: /分组设置/ }).click();
  const group = page.getByRole("dialog", { name: "分组设置" });
  const name = group.getByRole("textbox");
  await name.fill("test-group");
  await name.press("Enter");
  const rename = await requests.at(10);
  await checkBusyDialog(page, group.getByRole("button", { name: "保存中" }));
  assert.equal(requests.calls.length, 11);
  rename.resolve();
  await group.waitFor({ state: "detached" });
  await page.locator('[data-drop-group="test-group"]').waitFor();

  for (const outcome of ["超时", "回读失败", "未保存且回读失败", "其他分组占用", "已保存但刷新失败", "后台已同步"]) {
    await openRack(page, origin, theme, "deletion");
    await page.locator('[data-drop-group="dev"] [data-group-head]').click({ button: "right" });
    await page.getByRole("menuitem", { name: /分组设置/ }).click();
    const index = requests.calls.length;
    await name.fill("new-dev");
    await name.press("Enter");
    const isBackgroundSync = outcome === "后台已同步";
    (await requests.at(index)).resolve(isBackgroundSync ? "已保存但刷新失败" : outcome);
    if (outcome === "已保存但刷新失败" || isBackgroundSync) {
      await group.getByText(/名称已保存，刷新失败/).waitFor();
      await page.keyboard.press("Escape");
      await group.waitFor({ state: "detached" });
      await page.locator('[data-drop-group="dev"] [data-group-head]').click({ button: "right" });
      await page.getByRole("menuitem", { name: /分组设置/ }).click();
      assert.equal(await name.inputValue(), "new-dev");
      assert(!await name.isEditable(), "已保存的名称重开后只能核对");
      await group.getByText(/分组列表尚未同步/).waitFor();
      if (isBackgroundSync) {
        await page.evaluate(() => window._wails.dispatchWailsEvent({ name: "panel-config-imported", data: null }));
        await page.locator('[data-drop-group="new-dev"]').waitFor({ state: "attached" });
        assert(!await name.isEditable(), "后台确认了改名后，旧窗口不能再编辑已经迁移的分组");
      }
      await group.getByRole("button", { name: "保存" }).evaluate(el => { el.click(); el.click(); });
      await group.waitFor({ state: "detached" });
      await page.locator('[data-drop-group="new-dev"] [data-host-sort="dev-build"]').waitFor();
      assert.deepEqual(requests.calls.slice(index), [["修改分组", "new-dev"]], "刷新失败不能按旧 ID 改名或写回旧顺序");
      continue;
    }
    if (outcome.endsWith("回读失败")) {
      await group.getByText(/模拟列表刷新失败/).waitFor();
      assert(!await name.isEditable(), "核对前保留提交时的名称");
      await group.getByRole("button", { name: "保存" }).evaluate(el => { el.click(); el.click(); });
    }
    if (outcome === "未保存且回读失败") {
      const retry = await requests.at(index + 1);
      assert.deepEqual(retry.args, ["修改分组", "new-dev"]);
      retry.resolve();
      await group.waitFor({ state: "detached" });
      await page.locator('[data-drop-group="new-dev"] [data-host-sort="dev-build"]').waitFor();
      assert.equal(requests.calls.length, index + 2, "用户再次保存应先核对原分组，未改名时只补一次写入");
    } else if (outcome === "其他分组占用") {
      await group.getByText(/分组改名回执丢失/).waitFor();
      assert(await group.isVisible(), "原分组仍在时不能认领其他同名分组");
      await name.fill("dev-alt");
      await name.press("Enter");
      (await requests.at(index + 1)).resolve();
      await page.locator('[data-drop-group="dev-alt"]').waitFor();
    } else {
      await group.waitFor({ state: "detached" });
      await page.locator('[data-drop-group="new-dev"] [data-host-sort="dev-build"]').waitFor();
      await page.getByText(/分组改名回执丢失/).waitFor();
      assert.deepEqual(requests.calls.slice(index), [["修改分组", "new-dev"]], "核对已生效后不能再按旧 ID 改名");
    }
  }

  await openRack(page, origin, theme, "deletion");
  await page.locator('[data-drop-group="dev"] [data-group-head]').click({ button: "right" });
  await page.getByRole("menuitem", { name: /分组设置/ }).click();
  const index = requests.calls.length;
  await name.fill("new-dev");
  await name.press("Enter");
  (await requests.at(index)).resolve("回读失败");
  await group.getByText(/模拟列表刷新失败/).waitFor();
  await page.keyboard.press("Escape");
  await group.waitFor({ state: "detached" });
  await page.keyboard.press("Meta+r");
  await page.locator('[data-drop-group="new-dev"] [data-host-sort="dev-build"]').waitFor();
  await page.locator('[data-drop-group="dev"]').waitFor({ state: "detached" });
  assert.deepEqual(await page.locator("[data-drop-group][data-group-sortable]").evaluateAll(items => items.map(item => item.dataset.groupSortable)),
    ["new-dev", "apps"], "关闭弹窗后刷新仍须把改名分组留在原位");
  assert.deepEqual(requests.calls.slice(index), [["修改分组", "new-dev"]]);

  await openRack(page, origin, theme, "deletion");
  const start = requests.calls.length;
  await firstHost.click({ button: "right" });
  await page.getByRole("menuitem", { name: "删除", exact: true }).click();
  await confirm.click();
  const pending = await requests.at(start);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("qa-replace-connection", { detail: "dev-build" })));
  pending.reject(new Error("模拟删除超时"));
  await page.getByText(/主机连接已变化/).first().waitFor();
  await confirm.waitFor({ state: "detached" });
  assert.deepEqual(requests.calls.slice(start), [["删除主机", "dev-build"]], "不能重试到更换后的主机");

  const before = requests.calls.length;
  await preview("apps");
  (await requests.at(before)).resolve();
  await confirm.click();
  const deleteGroup = await requests.at(before + 1);
  await page.evaluate(() => window.dispatchEvent(new Event("qa-change-child")));
  deleteGroup.reject(new Error("模拟删除超时"));
  const check = await requests.at(before + 2);
  check.resolve();
  if (check.args[0] === "排序") (await requests.at(before + 3)).resolve();
  await page.getByText(/分组内容已变化/).waitFor();
  await confirm.waitFor({ state: "detached" });
  assert.deepEqual(requests.calls.slice(before).filter(([op]) => op !== "排序"),
    [["预览", "apps"], ["删除", "apps"], ["预览", "apps"]], "重试先核对子树，不得追加删除新分组");
}

export async function checkHostSwitch(page, origin, theme) {
  const initial = page.viewportSize();
  const url = origin + "/scripts/host-shortcuts-qa.html?theme=" + theme;
  const grid = page.getByRole("listbox", { name: "已打开的主机" });
  const open = async () => {
    await page.mouse.move(1, 1);
    await page.keyboard.down("Control");
    await page.keyboard.press("Tab");
    await grid.waitFor();
  };
  const cancel = async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.up("Control");
    await grid.waitFor({ state: "detached" });
  };
  const check = async index => {
    const selected = grid.getByRole("option", { selected: true });
    await selected.and(page.locator(`[aria-posinset="${index}"]`)).waitFor();
    await page.waitForFunction(node => {
      const item = document.getElementById(node.getAttribute("aria-activedescendant"));
      if (!item || item.getAttribute("aria-selected") !== "true") return false;
      const view = node.getBoundingClientRect(), card = item.getBoundingClientRect();
      return card.top >= view.top - 1 && card.bottom <= view.bottom + 1;
    }, await grid.elementHandle());
    assert.equal(await selected.getAttribute("aria-setsize"), "192");
    assert(await grid.getByRole("option").count() < 48, "长列表只挂载窗口和焦点附近的卡片");
  };
  await page.setViewportSize({ width: 1320, height: 840 });
  await page.goto(url + "&fleet=192&all");
  await page.getByRole("tab", { name: "磁盘", exact: true }).waitFor();
  await open();
  await check(3);
  for (const [width, columns] of [[1320, 3], [580, 2], [385, 1]]) {
    await page.setViewportSize({ width, height: 840 });
    await page.waitForFunction(({ node, columns }) =>
      getComputedStyle(node).gridTemplateColumns.split(" ").length === columns,
      { node: await grid.elementHandle(), columns });
    await page.keyboard.press("End");
    await check(192);
    await page.keyboard.press("ArrowUp");
    await check(192 - columns);
    await page.keyboard.press("Home");
    await check(1);
  }
  await page.keyboard.up("Control");
  await grid.waitFor({ state: "detached" });
  await page.locator('.workspace-sidebar [aria-current="page"]').filter({ hasText: "dev-build" }).waitFor();
  await page.setViewportSize(initial);

  await page.goto(url + "&apps");
  await page.getByText("test-ops", { exact: true }).first().waitFor();
  await open();
  const card = grid.getByRole("option", { name: /^app-main / });
  await card.locator('iframe[srcdoc*="test-ops"]').waitFor({ state: "attached" });
  await cancel();
  await page.locator(".workspace-sidebar").getByText("app-raven", { exact: true }).click();
  await page.locator('.workspace-sidebar [aria-current="page"]').filter({ hasText: "app-raven" }).waitFor();
  await replaceConnection(page, "app-main");
  await open();
  await card.waitFor();
  // 切换足够快时可能已生成新连接的缩略图，只禁止复用旧内容。
  assert.equal(await card.locator('iframe[srcdoc*="test-ops"]').count(), 0, "同名新主机不能显示旧连接的缩略图");
  await cancel();
  await page.locator(".workspace-sidebar").getByText("app-main", { exact: true }).click();
  await page.getByText("new-ops", { exact: true }).first().waitFor();

  const logs = await capture(page, "readServiceLog");
  await page.goto(url + "&apps&appLogs");
  await page.getByText("test-ops", { exact: true }).first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "应用日志" }).click();
  const oldLog = await logs.at(0);
  await replaceConnection(page, "app-main");
  await page.getByText("new-ops", { exact: true }).first().waitFor();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  oldLog.resolve({ content: "OLDHOST", processStart: "old", source: "test-ops.log" });
  assert.equal(logs.calls.length, 1, "换机瞬间不能把原服务的路径送到新主机");
  await page.getByText("new-ops", { exact: true }).first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "应用日志" }).click();
  const newLog = await logs.at(1);
  assert.equal(newLog.args[1].jarPath, "/demo/new-ops.jar");
  newLog.resolve({ content: "NEWHOST", processStart: "new", source: "new-ops.log" });
  await page.getByRole("dialog").getByText(/NEWHOST/).first().waitFor();
  assert.doesNotMatch(await page.getByRole("dialog").innerText(), /OLDHOST/);

  const reads = await capture(page, "readHostTool");
  for (const tool of ["hosts", "logs", "apt", "disk"]) {
    const index = reads.calls.length;
    await page.goto(url + "&readTool=" + tool);
    const before = await reads.at(index);
    const isLate = tool === "logs";
    if (!isLate) {
      before.resolve("OLDHOST");
      await page.waitForFunction(() => document.body.innerText.includes("OLDHOST"));
    }
    await replaceConnection(page, "app-main");
    const after = await reads.at(index + 1);
    assert.equal(after.args[0], "app-main");
    if (isLate) before.resolve("OLDHOST");
    await page.waitForFunction(() => !document.body.innerText.includes("OLDHOST"));
    after.resolve("NEWHOST");
    await page.waitForFunction(() => document.body.innerText.includes("NEWHOST"));
    await open();
    const preview = grid.getByRole("option", { name: /^app-main / });
    await preview.locator('iframe[srcdoc*="NEWHOST"]').waitFor({ state: "attached" });
    assert.equal(await preview.locator('iframe[srcdoc*="OLDHOST"]').count(), 0);
    await cancel();
  }
}

export async function checkHostReplacement(page, origin, theme) {
  const omitHost = async (name) => {
    await page.evaluate(name => {
      document.documentElement.dataset.omitHost = name;
      window._wails.dispatchWailsEvent({ name: "panel-config-imported", data: null });
    }, name);
    await page.locator('[data-host-sort="app-main"]').waitFor({ state: name ? "detached" : "attached" });
  };
  const writes = await capture(page, "hostEditAttempt");
  await openRack(page, origin, theme, "guardEdit");
  await page.locator(".workspace-sidebar").getByText("app-main", { exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "编辑主机" }).click();
  const panel = page.locator('[data-slot="sheet-content"]');
  const password = panel.getByPlaceholder("密码");
  await password.fill("test-only-input");
  await replaceConnection(page, "app-main");
  await panel.getByRole("button", { name: "检查并保存", disabled: true }).waitFor();
  assert.equal(await password.inputValue(), "test-only-input");
  await password.evaluate(el => el.form.requestSubmit());
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(writes.calls.length, 0, "表单提交不能绕过旧目标检查");
  await omitHost("app-main");
  assert(await panel.isVisible(), "导入配置移除主机后应保留禁用的草稿");
  await omitHost("");
  assert.equal(await password.inputValue(), "test-only-input", "同名主机重现不能重建表单");

  const environments = await capture(page, "inspectZsh");
  const prepare = await capture(page, "prepareHostSetupCommand");
  const starts = await capture(page, "startHostSetup");
  const dialog = page.getByRole("dialog");
  const open = async () => {
    const checks = environments.calls.length;
    await page.locator('[data-host-sort="app-main"]').click({ button: "right" });
    const item = page.getByRole("menuitem", { name: "初始化", exact: true });
    await item.waitFor();
    assert.equal(environments.calls.length, checks, "打开菜单时只能预取本地代码");
    await item.click();
    await dialog.waitFor();
  };
  const close = async () => {
    await dialog.getByRole("button", { name: "关闭", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
  };
  await openRack(page, origin, theme, "setupCheck");
  await open();
  const env = { supported: true, privileged: false, user: "demo", manager: "apt-get" };
  (await environments.at(0)).resolve(env);
  await dialog.getByRole("button", { name: "准备命令", exact: true }).click();
  const previous = await prepare.at(0);
  assert.deepEqual(previous.args, ["app-main", "qa-app-main"]);
  await close();
  await replaceConnection(page, "app-main");
  await open();
  const next = await environments.at(1);
  assert.deepEqual(next.args, ["app-main", "next-app-main"]);
  previous.resolve("echo OLD-SETUP-FIXTURE");
  next.resolve({ ...env, privileged: true });
  await dialog.getByRole("button", { name: "开始初始化", disabled: false }).waitFor();
  assert.doesNotMatch(await dialog.innerText(), /OLD-SETUP-FIXTURE/);
  await close();
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await open();
  await dialog.getByText(/当前离线/).waitFor();
  assert(await dialog.getByRole("button", { name: "开始初始化" }).isDisabled());
  assert.equal(starts.calls.length, 0);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  (await environments.at(2)).reject(new Error("环境检查失败"));
  await dialog.getByText(/环境检查失败/).waitFor();
  assert(await dialog.getByRole("button", { name: "开始初始化" }).isDisabled());
  await omitHost("app-main");
  await dialog.waitFor({ state: "detached" });
  await omitHost("");
  assert.equal(await dialog.count(), 0, "被删除的主机重新出现时不能自动打开初始化");
}

export async function checkWriteDialogs(page, origin, theme) {
  const writes = await capture(page, "remoteWrite");
  const path = origin + "/scripts/host-shortcuts-qa.html?dialogs&theme=" + theme;
  const dialog = page.getByRole("dialog");
  const submit = async (label, args) => {
    const index = writes.calls.length;
    const button = dialog.getByRole("button", { name: label, exact: true });
    await button.click();
    const request = await writes.at(index);
    await checkBusyDialog(page, button);
    assert.deepEqual(writes.calls.slice(index), [args]);
    request.resolve();
  };

  await page.goto(path + "&certs");
  await page.getByRole("button", { name: "上传证书" }).click();
  await dialog.getByPlaceholder("证书路径 .crt / .pem").fill("/demo/one.crt");
  await dialog.getByPlaceholder("私钥路径 .key").fill("/demo/one.key");
  await submit("校验配对", ["校验", "/demo/one.crt", "/demo/one.key"]);
  await submit("上传", ["上传", "app-main", "/demo/one.crt", "/demo/one.key", "checked", "qa-app-main"]);
  await dialog.waitFor({ state: "detached" });

  await page.getByRole("button", { name: "上传证书" }).click();
  await dialog.getByPlaceholder("证书路径 .crt / .pem").fill("/demo/two.pem");
  await dialog.getByPlaceholder("私钥路径 .key").clear();
  await submit("校验配对", ["校验", "/demo/two.pem"]);
  await dialog.getByRole("button", { name: "上传", exact: true, disabled: false }).waitFor();
  await replaceConnection(page, "app-main");
  await dialog.waitFor({ state: "detached" });
  await page.getByText(/主机连接已变化/).first().waitFor();
  assert.equal(writes.calls.length, 3, "旧连接的校验结果不能用于新连接");

  await page.goto(path + "&apps");
  await page.getByRole("button", { name: "监视配置", exact: true }).click();
  await submit("下发", ["监视配置", "app-main"]);
  await dialog.waitFor({ state: "detached" });
}

export async function checkAppReads(page, origin, theme) {
  const lists = await capture(page, "readAppRuntime");
  const details = await capture(page, "readAppDetail");
  const watches = await capture(page, "readAppWatch");
  const puts = await capture(page, "writeAppWatch");
  const writes = [];
  await page.exposeFunction("killAppProc", (...args) => { writes.push(args); });
  const proc = { pid: 42, identity: "boot:42:1", user: "demo", args: "demo-worker", entry: "demo.jar", cpu: 1, mem: 1, rss: 1000, elapsed: 60, ports: [] };
  const button = name => page.getByRole("button", { name, exact: true });
  await page.goto(origin + "/scripts/host-shortcuts-qa.html?apps&inspectApp&theme=" + theme);
  const app = page.getByText("test-ops", { exact: true }).first();
  await app.click({ button: "right" });
  await page.getByRole("menuitem", { name: "进程信息" }).click();
  const list = await lists.at(0);
  const detail = await details.at(0);
  assert.deepEqual(list.args, ["app-main", "java", "qa-app-main"]);
  assert.deepEqual(detail.args, ["app-main", 42, "qa-app-main"]);
  detail.reject(new Error("无权读取详情"));
  list.resolve([proc]);
  const dialog = page.getByRole("dialog");
  await dialog.getByText("demo-worker", { exact: true }).waitFor();
  await dialog.getByText(/读取进程详情失败.*无权读取详情/).waitFor();
  await button("结束").click();
  await page.getByRole("alertdialog").getByRole("button", { name: "结束进程" }).click();
  const recheck = await lists.at(1);
  assert.deepEqual(recheck.args, list.args);
  recheck.resolve([{ ...proc, args: "new-worker", elapsed: 2 }]);
  await dialog.waitFor({ state: "detached" });
  await page.getByText(/进程已变化/).waitFor();
  assert.deepEqual(writes, [], "卡片打开后 PID 已复用，不得向新进程发送信号");

  await app.click({ button: "right" });
  await page.getByRole("menuitem", { name: "进程信息" }).click();
  (await lists.at(2)).resolve([{ ...proc, identity: undefined }]);
  (await details.at(1)).resolve({ workDir: "/legacy" });
  await dialog.getByText("demo-worker", { exact: true }).waitFor();
  await dialog.getByText("/legacy", { exact: true }).waitFor();
  assert.equal(await dialog.getByText(/读取进程详情失败/).count(), 0);
  assert(await button("结束").isDisabled());
  await button("结束").hover();
  await page.getByText(/请升级 Agent/).waitFor();
  await dialog.getByRole("button", { name: "关闭", exact: true }).last().click();
  await dialog.waitFor({ state: "detached" });

  const open = button("监视配置");
  await open.evaluate(el => { el.click(); el.click(); });
  const previous = await watches.at(0);
  await page.getByRole("button", { name: "监视配置", disabled: true }).waitFor();
  await page.locator(".workspace-sidebar").getByText("app-raven", { exact: true }).click();
  await open.click();
  const next = await watches.at(1);
  assert.deepEqual(watches.calls, [["app-main", "qa-app-main"], ["app-raven", "qa-app-raven"]]);
  next.resolve({ yaml: "services: []" });
  const field = dialog.getByRole("textbox");
  await field.fill("draft: true");
  previous.resolve({ yaml: "other: true" });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await field.inputValue(), "draft: true", "旧主机返回或窗口聚焦不能覆盖草稿");
  await button("取消").click();
  await open.click();
  (await watches.at(2)).reject(new Error("读取监视配置失败"));
  await page.getByText(/读取监视配置失败/).waitFor();
  await open.click();
  (await watches.at(3)).resolve({ yaml: "updated: true" });
  assert.equal(await field.inputValue(), "updated: true");
  assert.equal(watches.calls.length, 4);

  const submit = button("下发");
  const timeout = async () => {
    const index = puts.calls.length;
    const read = watches.calls.length;
    await submit.evaluate(el => { el.click(); el.click(); });
    const request = await puts.at(index);
    assert.equal(request.args[0], "app-raven");
    request.reject(new Error("模拟下发超时"));
    const verify = await watches.at(read);
    assert.deepEqual(verify.args, ["app-raven", "qa-app-raven"]);
    await checkBusyDialog(page, submit);
    assert.equal(puts.calls.length, index + 1);
    return verify;
  };
  await field.fill("services: []");
  (await timeout()).reject(new Error("网络错误"));
  await page.getByText("无法核对监视配置，请重试读取。").waitFor();
  await submit.click();
  (await watches.at(5)).resolve({ yaml: puts.calls[0][1] });
  await dialog.waitFor({ state: "detached" });
  assert.equal(puts.calls.length, 1, "回读确认已生效后不重发");

  await open.click();
  (await watches.at(6)).resolve({ yaml: "old: 1" });
  await field.fill("new: 2");
  (await timeout()).resolve({ yaml: "other: 3" });
  await page.getByText("远端监视配置已变化，请重新打开后核对。").waitFor();
  await submit.click();
  (await watches.at(8)).resolve({ yaml: "other: 3" });
  await page.getByRole("button", { name: "下发", disabled: false, exact: true }).waitFor();
  assert.equal(puts.calls.length, 2, "远端有第三份配置时不能覆盖");
  assert.match(await field.inputValue(), /new: 2/);
  await button("取消").click();

  await open.click();
  (await watches.at(9)).resolve({ yaml: "old: 1" });
  await field.fill("new: 2");
  (await timeout()).resolve({ yaml: "old: 1" });
  await page.getByText(/模拟下发超时/).waitFor();
  assert.equal(puts.calls.length, 3, "用户未确认前不自动重发");
  await submit.click();
  (await watches.at(11)).resolve({ yaml: "old: 1" });
  (await puts.at(3)).resolve({ isConfirmed: true });
  await dialog.waitFor({ state: "detached" });
  assert.equal(puts.calls.length, 4);

  await open.click();
  (await watches.at(12)).resolve({ yaml: "old: 1" });
  await field.fill("first: 2");
  (await timeout()).reject(new Error("回读失败"));
  await field.fill("second: 3");
  await submit.click();
  const saved = puts.calls[4][1];
  (await watches.at(14)).resolve({ yaml: saved });
  const edited = await puts.at(5);
  assert.match(edited.args[1], /second: 3/);
  edited.reject(new Error("再次超时"));
  (await watches.at(15)).resolve({ yaml: saved });
  await page.getByText(/再次超时|远端监视配置已变化/).waitFor();
  assert.equal(await page.getByText(/远端监视配置已变化/).count(), 0);
  assert.equal(puts.calls.length, 6, "上次已经生效的配置应成为本次核对的依据");
  await submit.click();
  (await watches.at(16)).resolve({ yaml: edited.args[1] });
  await dialog.waitFor({ state: "detached" });
  assert.equal(puts.calls.length, 6, "迟到的成功结果不能引起重复下发");

  await open.click();
  (await watches.at(17)).resolve({ yaml: "services: []" });
  await field.fill("draft: true");
  await replaceConnection(page, "app-raven");
  await dialog.getByText(/可复制原草稿/).waitFor();
  assert.equal(await field.inputValue(), "draft: true");
  assert.equal(await field.evaluate(el => el.readOnly && !el.disabled), true);
  assert(await submit.isDisabled());
  await field.evaluate(el => el.form.requestSubmit());
  await button("取消").click();
  assert.equal(puts.calls.length, 6, "切换连接后旧草稿不能写入");
  await open.click();
  const latest = await watches.at(18);
  assert.deepEqual(latest.args, ["app-raven", "next-app-raven"]);
  latest.resolve({ yaml: "services: []" });
  await field.fill("updated: true");
  await submit.click();
  const pending = await puts.at(6);
  assert.equal(pending.args[2], "next-app-raven");
  pending.resolve({ isConfirmed: false, message: "回执不完整" });
  (await watches.at(19)).resolve({ yaml: pending.args[1] });
  await dialog.waitFor({ state: "detached" });
  assert.equal(puts.calls.length, 7, "回执缺损时只能回读核对，不能重发");

  // 换页后重新打开同一 PID，即使没有换连接也必须独立读取两部分详情。
  for (const isReplaced of [false, true]) {
    await page.goto(origin + "/scripts/host-shortcuts-qa.html?apps&inspectApp&theme=" + theme);
    const inspect = async name => {
      const i = lists.calls.length;
      const j = details.calls.length;
      await page.getByText(name, { exact: true }).first().click({ button: "right" });
      await page.getByRole("menuitem", { name: "进程信息" }).click();
      return [await lists.at(i), await details.at(j)];
    };
    const [oldList, oldInfo] = await inspect("test-ops");
    const jump = host => page.locator(".workspace-sidebar").getByText(host, { exact: true }).click();
    await jump("app-raven");
    await dialog.waitFor({ state: "detached" });
    if (isReplaced) await replaceConnection(page, "app-main");
    await jump("app-main");
    const [newList, newInfo] = await inspect(isReplaced ? "new-ops" : "test-ops");
    const id = isReplaced ? "next-app-main" : "qa-app-main";
    assert.equal(newList.args[2], id);
    assert.equal(newInfo.args[2], id);
    newList.resolve([{ ...proc, args: "new-worker", identity: "next:42:2" }]);
    newInfo.resolve({ workDir: "/second-dir" });
    await dialog.getByText("/second-dir", { exact: true }).waitFor();
    oldList.resolve([proc]);
    oldInfo.resolve({ workDir: "/first-dir" });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.match(await dialog.innerText(), /new-worker/);
    assert.doesNotMatch(await dialog.innerText(), /demo-worker|first-dir/);
  }
}

async function checkChartEvents(page, preview) {
  const table = preview.getByRole("table");
  const widths = () => table.getByRole("columnheader").evaluateAll(cells => cells.map(cell => cell.offsetWidth));
  await table.getByText("事件 1", { exact: true }).waitFor();
  assert(await table.getByRole("row").count() < 48, "长事件表仅挂载可见行和定宽样本");
  const initial = await widths();
  await table.evaluate(el => { el.parentElement.scrollTop = el.parentElement.scrollHeight * 0.38; });
  await table.getByText("事件 77", { exact: true }).waitFor();
  assert.deepEqual(await widths(), initial, "滚动到换行消息时列宽保持稳定");
  await table.evaluate(el => { el.parentElement.scrollTop = el.parentElement.scrollHeight; });
  const last = table.getByRole("row").filter({ hasText: "事件 200" });
  await page.waitForFunction(row => {
    const list = row.closest("[data-table-viewport]");
    return Math.abs(row.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom) <= 3;
  }, await last.elementHandle());
  assert.deepEqual(await widths(), initial);
}

export async function checkProcessDetails(page, origin, theme) {
  const writes = await capture(page, "endProcess");
  for (const isRemote of [true, false]) {
    const start = writes.calls.length;
    if (isRemote) {
      await page.goto(origin + "/scripts/host-shortcuts-qa.html?apps&events=200&wrap&theme=" + theme);
      const app = page.getByText("test-ops", { exact: true }).first();
      const menu = page.getByRole("menu", { name: "test-ops 应用操作" });
      const row = page.getByRole("row").filter({ hasText: "test-ops" }).first();
      await row.press("Shift+F10");
      await menu.locator('[role="menuitem"]:focus').waitFor();
      await page.keyboard.press("Escape");
      await menu.waitFor({ state: "detached" });
      await page.waitForFunction(el => document.activeElement === el, await row.elementHandle());
      await row.press("Shift+F10");
      const charts = menu.getByRole("menuitem", { name: "监控曲线" });
      await charts.focus();
      assert.equal(await page.locator("html").getAttribute("data-chart-reads"), null, "聚焦菜单项不能查询主机");
      await charts.press("Enter");
      const preview = page.getByRole("dialog", { name: /test-ops 对照/ });
      await preview.locator("[_echarts_instance_] canvas").nth(2).waitFor();
      assert.equal(await page.locator("html").getAttribute("data-chart-reads"), "1", "多张图共用一次采样请求");
      await checkChartEvents(page, preview);
      await page.keyboard.press("Escape");
      await preview.waitFor({ state: "detached" });
      await app.click({ button: "right" });
      await menu.evaluate(el => {
        el.style.maxHeight = "65px";
        el.scrollTop = 26;
        el.dispatchEvent(new Event("scroll"));
      });
      assert(await menu.isVisible(), "滚动菜单本身不应让菜单关闭");
      await page.evaluate(() => window.dispatchEvent(new Event("scroll")));
      await menu.waitFor({ state: "detached" });
      await app.click({ button: "right" });
      await menu.waitFor();
      await page.evaluate(() => window.dispatchEvent(new Event("resize")));
      await menu.waitFor({ state: "detached" });
      await app.click({ button: "right" });
      await page.getByRole("menuitem", { name: "进程信息" }).click();
    } else {
      await page.goto(origin + "/scripts/interactions-qa.html?ops=local");
      await page.getByText("demo app", { exact: true }).dblclick();
      await page.getByText("demo-worker", { exact: true }).click();
    }
    const open = page.getByRole("button", { name: isRemote ? "结束" : "结束进程", exact: true }).last();
    await open.click();
    const dialog = page.getByRole("alertdialog", { name: "结束进程" });
    await dialog.waitFor();
    assert.equal(await dialog.evaluate(el => el.offsetWidth), 480);
    assert(await dialog.getByRole("button", { name: "取消" }).evaluate(el => el === document.activeElement));
    await page.keyboard.press("Enter");
    await dialog.waitFor({ state: "detached" });
    assert.equal(writes.calls.length, start);
    await open.click();
    if (!isRemote) await dialog.getByRole("checkbox").click();
    const submit = dialog.getByRole("button", { name: isRemote ? "结束进程" : "结束", exact: true });
    await submit.dblclick();
    await page.keyboard.press("Escape");
    const request = await writes.at(start);
    if (isRemote) await checkBusyDialog(page, submit);
    assert.deepEqual(writes.calls.slice(start), [isRemote ? ["app-main", 42, false, "boot:42:1", "qa-app-main"] : [42, true, "42:101"]]);
    request.reject(new Error("模拟结束失败"));
    await (isRemote ? dialog : page).getByText(/模拟结束失败/).waitFor();
    await submit.press("Enter");
    const retry = await writes.at(start + 1);
    assert.deepEqual(retry.args, request.args);
    retry.resolve();
    await dialog.waitFor({ state: "detached" });
    if (isRemote) {
      await page.getByText("test-ops", { exact: true }).first().click({ button: "right" });
      await page.getByRole("menuitem", { name: "进程信息" }).click();
      await open.click();
      await submit.click();
      (await writes.at(start + 2)).reject(new Error("context deadline exceeded"));
      await dialog.waitFor({ state: "detached" });
      await open.waitFor({ state: "detached" });
      await page.getByText(/deadline exceeded/).first().waitFor();
      assert.equal(writes.calls.length, start + 3, "超时后不能沿用旧 PID 重发信号");
    }
  }
  const shutdown = await capture(page, "shutdownApp");
  await page.goto(origin + "/scripts/host-shortcuts-qa.html?apps&theme=" + theme);
  const openShutdown = page.getByRole("button", { name: "下架", exact: true }).first();
  const confirmShutdown = page.getByRole("button", { name: "确认下架", exact: true });
  await openShutdown.click();
  await confirmShutdown.dblclick();
  const first = await shutdown.at(0);
  assert(await confirmShutdown.isDisabled());
  first.resolve({ ok: false, msg: "模拟下架失败" });
  const failure = page.getByText("模拟下架失败", { exact: true });
  await failure.waitFor();
  await page.waitForTimeout(1800);
  assert(await failure.isVisible(), "后台刷新不能清除下架错误");
  await openShutdown.click();
  await replaceConnection(page, "app-main");
  await page.getByText("new-ops", { exact: true }).first().waitFor();
  await confirmShutdown.press("Enter");
  await page.getByText(/主机连接已变化/).first().waitFor();
  assert.equal(shutdown.calls.length, 1, "旧确认不能下架新主机上同一 PID 的实例");
  assert.equal(first.args[2], "qa-app-main");
  await openShutdown.click();
  await confirmShutdown.click();
  const current = await shutdown.at(1);
  assert.deepEqual(current.args, ["app-main", { service: "new-ops", pid: 42, port: 8123, screen: "demo" }, "next-app-main"]);
  current.resolve({ ok: true });
  await confirmShutdown.waitFor({ state: "detached" });
  assert.equal(shutdown.calls.length, 2);

  const start = writes.calls.length;
  await page.goto(origin + "/scripts/interactions-qa.html?ops=local");
  await page.getByText("demo app", { exact: true }).click();
  await page.getByRole("button", { name: "结束应用" }).click();
  const batch = page.getByRole("alertdialog");
  assert(!(await batch.getByRole("checkbox").isChecked()), "每次打开都默认正常结束");
  await batch.getByRole("button", { name: "结束全部" }).click();
  (await writes.at(start)).resolve();
  (await writes.at(start + 1)).reject(new Error("第二个进程结束失败"));
  await page.getByText(/已结束 1\/2/).waitFor();
  await batch.getByRole("button", { name: "结束", exact: true }).click();
  (await writes.at(start + 2)).resolve();
  await batch.waitFor({ state: "detached" });
  assert.deepEqual(writes.calls.slice(start), [[42, false, "42:101"], [43, false, "43:201"], [43, false, "43:201"]], "只重试失败的进程");
  await checkLocalProcessTarget(page, origin, writes);
}

async function checkLocalProcessTarget(page, origin, writes) {
  const reads = await capture(page, "readLocalApps");
  const url = origin + "/scripts/interactions-qa.html?ops=local&verify";
  const worker = page.getByText("demo-worker", { exact: true });
  const end = page.getByRole("button", { name: "结束进程", exact: true });
  const dialog = page.getByRole("alertdialog");
  const confirm = dialog.getByRole("button", { name: "结束", exact: true });
  const start = writes.calls.length;
  const snapshot = (identity, helper) => ({ apps: [{ key: "demo", name: "demo app", kind: "app",
    procs: [{ pid: 42, identity, exe: "/bin/demo-worker", cmd: "demo-worker" },
      ...(helper ? [{ pid: 43, identity: helper, exe: "/bin/demo-helper", cmd: "demo-helper" }] : [])],
  }] });
  await page.goto(url);
  (await reads.at(0)).resolve(snapshot("42:101"));
  await page.getByText("demo app", { exact: true }).dblclick();
  await worker.click();
  await end.click();
  await confirm.click();
  (await reads.at(1)).resolve(snapshot("42:102"));
  await dialog.waitFor({ state: "detached" });
  await page.getByText(/进程已变化/).waitFor();
  assert.equal(writes.calls.length, start, "同一 PID 已换进程，确认失效");
  await worker.click();
  await end.click();
  await confirm.click();
  (await reads.at(2)).resolve(snapshot("42:102"));
  const request = await writes.at(start);
  assert.deepEqual(request.args, [42, false, "42:102"]);
  request.reject(new Error("操作超时"));
  const pending = await reads.at(3);
  await dialog.waitFor({ state: "detached" });
  assert(await end.isDisabled(), "超时回读期间不能再次提交");
  await worker.click();
  pending.resolve(snapshot("42:102", "43:201"));
  await page.getByText("demo-helper", { exact: true }).waitFor();
  await page.getByText(/操作超时/).waitFor();
  assert(await end.isDisabled(), "超时回读完成后即使标识相同也要重新选择");
  await page.getByText("demo app", { exact: true }).click();
  await page.getByRole("button", { name: "结束应用" }).click();
  await dialog.getByRole("button", { name: "结束全部" }).click();
  (await reads.at(4)).resolve(snapshot("42:102", "43:202"));
  await dialog.waitFor({ state: "detached" });
  await page.getByText(/进程已变化/).waitFor();
  assert.equal(writes.calls.length, start + 1, "第二个 PID 已复用，不能先结束第一个进程");
  await worker.click();
  await end.click();
  await confirm.click();
  (await reads.at(5)).reject(new Error("核对进程列表失败"));
  await dialog.waitFor({ state: "detached" });
  await page.locator("[data-sonner-toast]").getByText(/核对进程列表失败/).waitFor();
  assert.equal(writes.calls.length, start + 1, "核对失败时不能发送信号");
  await page.goto(url);
  (await reads.at(6)).resolve(snapshot(""));
  await page.getByText("demo app", { exact: true }).dblclick();
  await worker.click();
  assert(await end.isDisabled());
  await end.hover();
  await page.getByText(/无法核对进程启动标识/).waitFor();
  const row = page.getByRole("row").filter({ has: worker });
  await row.press("Shift+F10");
  await page.getByRole("menuitem", { name: "查看详情" }).waitFor();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.activeElement?.tagName === "TR");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    document.execCommand = () => false;
  });
  await row.press("Enter");
  await page.getByRole("menuitem", { name: "复制启动命令" }).click();
  await page.locator("[data-sonner-toast]").getByText(/复制失败/).waitFor();
  await worker.click({ button: "right" });
  const item = page.getByRole("menuitem", { name: "结束进程" });
  assert(await item.isDisabled());
  await item.hover();
  await page.getByText(/无法核对进程启动标识/).waitFor();
  await page.getByRole("menuitem", { name: "查看详情" }).click();
  await page.getByRole("dialog", { name: "demo-worker" }).waitFor();
  assert.equal(writes.calls.length, start + 1);
}

export async function checkAlertFocus(page, origin, theme) {
  const reads = await capture(page, "readAlerts");
  await page.goto(origin + "/scripts/host-shortcuts-qa.html?focus&theme=" + theme);
  const open = data => page.evaluate(data => {
    window._wails.dispatchWailsEvent({ name: "alert-open-host", data });
  }, data);
  const list = page.locator('[aria-label$="消息列表"] button[aria-current="true"]');
  const focused = host => list.filter({ hasText: host }).waitFor();
  await page.locator('html[data-history-reads="1"]').waitFor();
  await open({ eventId: "fx1" });
  await focused("app-main");
  assert.equal(reads.calls.length, 0, "新鲜缓存已有目标，不再读取历史");
  await open({ eventId: "later" });
  const pending = await reads.at(0);
  await open({ eventId: "fx2" });
  await focused("app-raven");
  pending.resolve();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert(await list.filter({ hasText: "app-raven" }).isVisible(), "旧定位结果不能覆盖后来的点击");
  await open({ eventId: "later" });
  await focused("cert-node");
  assert.equal(reads.calls.length, 1, "缺失记录只补读一次");
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("1pannel-focus-alert", { detail: { host: "dev-build" } })));
  (await reads.at(1)).resolve();
  await focused("dev-build");
  const notify = () => page.evaluate(() => window.dispatchEvent(new Event("alerts-changed")));
  await notify();
  const old = await reads.at(2);
  await notify();
  const latest = await reads.at(3);
  latest.resolve();
  old.resolve();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await open({ eventId: "latest" });
  await focused("latest-node");
  assert.equal(reads.calls.length, 4, "旧读取不能吞掉后来的通知更新");

  const fixture = variant => page.goto(origin + "/scripts/host-shortcuts-qa.html?focus&theme=" + theme + "&" + variant);
  await fixture("longHistory");
  await page.locator('html[data-history-reads="1"]').waitFor();
  const stack = page.locator('[aria-label$="消息列表"]');
  for (const eventId of ["event-120", "event-120", "event-120-up", "event-121"]) {
    await open({ eventId });
    await focused(eventId.replace("-up", ""));
    assert(await stack.evaluate(node => node.scrollTop > 6000), "同一条告警和恢复消息每次打开都要滚回对应行");
    await stack.evaluate(node => { node.scrollTop = 0; });
    await list.waitFor({ state: "detached" });
  }
  await fixture("hostOnly");
  await page.locator('html[data-history-reads="1"]').waitFor();
  await open({ eventId: "fx1" });
  await focused("app-main");
  await notify();
  const refresh = await reads.at(4);
  await open({ host: "dev-build" });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert(await list.filter({ hasText: "app-main" }).isVisible(), "只有主机名时必须等本轮回读");
  assert.equal(reads.calls.length, 5, "复用同一轮刷新");
  refresh.resolve();
  await list.filter({ hasText: "dev-build" }).filter({ hasText: "证书" }).waitFor();
  (await reads.at(5)).resolve();

  await fixture("hostOnly&interrupt");
  await page.locator('html[data-history-reads="1"]').waitFor();
  await open({ eventId: "fx1" });
  await focused("app-main");
  await notify();
  const first = await reads.at(6);
  await open({ host: "dev-build" });
  await notify();
  const second = await reads.at(7);
  first.resolve();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert(await list.filter({ hasText: "app-main" }).isVisible(), "刷新被接替时不能先跳到同主机的旧消息");
  second.resolve();
  await list.filter({ hasText: "dev-build" }).filter({ hasText: "证书" }).waitFor();
  (await reads.at(8)).resolve();

  await fixture("cancel");
  await page.locator('html[data-history-reads="1"]').waitFor();
  await open({ eventId: "later" });
  const late = await reads.at(9);
  const subs = page.getByRole("button", { name: "主机系统 / 主机订阅" });
  await subs.click();
  await page.getByLabel("按主机分组筛选").waitFor();
  late.resolve();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await subs.getAttribute("aria-current"), "page", "未完成的通知定位不能覆盖手动切换");
  await open({ eventId: "later" });
  await focused("cert-node");
  assert.equal(reads.calls.length, 10, "主动再次打开可复用已读回的事件");

  await page.evaluate(() => sessionStorage.removeItem("1pannel.notify.metricMessages"));
  await fixture("unreadFirst");
  await page.locator('html[data-history-reads="1"]').waitFor();
  await open({ eventId: "fx1" });
  await focused("app-main");
  assert.equal(await page.locator("html").getAttribute("data-marked"), null, "打开明确的消息时，不能先把列表第一条标成已读");
  await open({ host: "dev-build" });
  (await reads.at(10)).reject(new Error("模拟历史读取失败"));
  await page.getByText(/模拟历史读取失败/).first().waitFor();
  await focused("app-main");
  assert.equal(await page.locator("html").getAttribute("data-marked"), null, "不能把旧缓存里同主机的事件标成已读");
  await open({ eventId: "fx0" });
  (await reads.at(11)).reject(new Error("再次读取失败"));
  await focused("dev-build");
  await page.locator('html[data-marked="fx0"]').waitFor();
  (await reads.at(12)).resolve();

  for (const action of ["retry", "select", "leave"]) {
    await page.evaluate(() => sessionStorage.removeItem("1pannel.notify.metricMessages"));
    await fixture("unreadFirst&missing=" + action);
    await page.locator('html[data-history-reads="1"]').waitFor();
    const initial = reads.calls.length;
    await open({ eventId: "later" });
    (await reads.at(initial)).reject(new Error("待定位消息暂不可用"));
    await page.getByText(/待定位消息暂不可用/).first().waitFor();
    assert.equal(await page.locator("html").getAttribute("data-marked"), null);
    await page.getByRole("button", { name: "重试", exact: true }).click();
    const next = await reads.at(initial + 1);
    if (action === "select") await stack.getByRole("button").filter({ hasText: "app-raven" }).click();
    if (action === "leave") await subs.click();
    next.resolve();
    if (action === "retry") {
      await focused("cert-node");
      await page.locator('html[data-marked="later"]').waitFor();
      (await reads.at(initial + 2)).resolve();
    } else {
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      if (action === "select") await focused("app-raven");
      else assert.equal(await subs.getAttribute("aria-current"), "page");
      assert.equal(await page.locator("html").getAttribute("data-marked"), null, "手动操作后不能跳转或已读");
    }
  }
}

export async function checkWebhook(page, origin, theme) {
  const requests = await capture(page, "notifyOperation");
  await page.goto(origin + "/scripts/host-shortcuts-qa.html?webhook&theme=" + theme);
  await page.getByRole("navigation", { name: "切换模块" }).getByRole("button", { name: "通知" }).click();
  const channel = page.getByRole("button", { name: "发送渠道", exact: true });
  const url = page.getByRole("textbox", { name: "通知回调", exact: true });
  const address = "https://fixture.invalid/hook";
  await channel.click();
  await url.fill(address);
  await url.press("Enter");
  const test = await requests.at(0);
  await page.getByRole("button", { name: "消息记录" }).first().click();
  await url.waitFor({ state: "detached" });
  await channel.click();
  await url.waitFor();
  assert(await url.isDisabled(), "切换页面不能绕过正在进行的测试");
  await url.evaluate(el => el.form.requestSubmit());
  test.resolve();
  const save = await requests.at(1);
  assert.deepEqual(requests.calls, [["测试", address], ["保存", address]]);
  assert(await url.isDisabled());
  assert.equal(await page.getByText(/地址已保存/).count(), 0);
  save.reject(new Error("模拟写入失败"));
  await page.getByText(/模拟写入失败/).first().waitFor();
  assert.equal(await page.getByText(/地址已保存/).count(), 0);
  await url.fill(address);
  await url.press("Enter");
  (await requests.at(2)).resolve();
  (await requests.at(3)).resolve();
  await page.getByText(/地址已保存/).waitFor();
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem("ipannel.settings.v1")).wecomWebhook);
  await url.fill("https://fixture.invalid/other");
  await url.press("Enter");
  (await requests.at(4)).reject(new Error("模拟发送失败"));
  await page.getByText(/测试失败，地址没有保存/).waitFor();
  assert.equal(await stored(), address);
  await url.fill("");
  await url.press("Enter");
  const clear = await requests.at(5);
  assert.deepEqual(clear.args, ["保存", ""]);
  clear.reject(new Error("模拟清除失败"));
  await page.getByText(/清除地址失败/).waitFor();
  assert.equal(await stored(), address);
  await url.press("Enter");
  (await requests.at(6)).resolve();
  await page.getByText("已清除通知回调").waitFor();
  assert.equal(await stored(), "");

  await url.fill(address);
  await url.press("Enter");
  (await requests.at(7)).resolve();
  const saving = await requests.at(8);
  await page.getByRole("switch", { name: "桌面通知", exact: true }).click();
  assert.equal(await stored(), "", "地址未确认前不应生效");
  saving.resolve();
  const desktop = await requests.at(9);
  assert.deepEqual(desktop.args, ["保存", address], "排队中的其他设置必须带上已确认的新地址");
  await page.getByText(/地址已保存/).waitFor();
  desktop.reject(new Error("模拟后续写入失败"));
  const warning = page.getByText(/通知设置未能写入/);
  await warning.waitFor();
  const close = page.getByRole("button", { name: "关闭提示" });
  assert.equal(await close.count(), 1, "设置错误与成功提示不能叠加");
  assert.equal(await page.getByText(/地址已保存/).count(), 0);
  await page.getByRole("button", { name: "复制完整地址" }).click();
  await page.getByText("已复制完整地址").waitFor();
  await warning.waitFor({ state: "detached" });
  await page.getByRole("switch", { name: "桌面通知", exact: true }).click();
  (await requests.at(10)).reject(new Error("再次保存失败"));
  await warning.waitFor();
  assert.equal(await close.count(), 1, "相同错误再次发生时仍要显示最新结果");
  await close.click();
  await warning.waitFor({ state: "detached" });
  assert.equal(await stored(), address);
  assert.equal(await url.inputValue(), address);

  for (const isError of [false, true]) {
    await page.goto(origin + "/scripts/host-shortcuts-qa.html?webhook&theme=" + theme + (isError ? "&previewError" : ""));
    await page.getByRole("navigation", { name: "切换模块" }).getByRole("button", { name: "通知" }).click();
    await channel.waitFor();
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await channel.click();
    await page.getByText(isError ? /模拟格式化失败/ : /示例告警/).first().waitFor();
    await page.getByText("正在生成预览…").first().waitFor({ state: "detached" });
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
  }
}

export async function checkLargeRack(page, origin, theme, engine) {
  await openRack(page, origin, theme, "fleet&bands");
  const list = page.getByRole("region", { name: "主机列表" });
  const cards = list.locator("[data-host-sort]");
  const first = list.locator('[data-host-sort="dev-build"]');
  const last = list.locator('[data-host-sort="demo-host-90"]');
  const status = card => card.locator(".host-card-metric").getByText("55%").first();
  await status(list.locator('[data-host-sort="demo-host-1"]')).waitFor();
  await first.click();
  await first.focus();
  assert(await cards.count() < 48, "96 台主机无需挂载整组");
  await list.evaluate(el => el.scrollTop = el.scrollHeight);
  await last.waitFor();
  await status(last).waitFor();
  assert(await first.evaluate(el => el === document.activeElement), "滚屏后保留原焦点");
  await last.click({ modifiers: ["Meta"] });
  const search = page.getByLabel("筛选主机");
  await search.fill("demo-host-90");
  await first.waitFor({ state: "detached" });
  await last.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "主机操作" });
  await menu.waitFor();
  assert(!/已选 2 台/.test(await menu.innerText()));
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  assert.match(await last.getAttribute("aria-label"), /已选中/);
  await search.press("Escape");
  await first.waitFor();
  assert.match(await first.getAttribute("aria-label"), /已选中/);
  await list.locator('[data-host-sort="demo-host-72"]').waitFor({ state: "detached" });
  assert(await cards.count() < 48, "首尾行可供键盘进入，不必保留中间屏外的行");
  await first.click({ button: "right" });
  await menu.getByText("已选 2 台", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  await status(list.locator('[data-host-sort="demo-host-1"]')).waitFor();
  assert.equal(await page.locator("html").getAttribute("data-early-read"), null, "同一台主机五秒内不能重复采集");
  assert(await list.evaluate(el => el.scrollWidth <= el.clientWidth));
  const up = page.getByRole("button", { name: "向上查看更多主机" });
  const down = page.getByRole("button", { name: "向下查看更多主机" });
  const [end, next] = await first.evaluate(el => {
    const items = [...el.parentElement.querySelectorAll("[data-host-sort]")];
    const index = items.findLastIndex(item => item.offsetTop === el.offsetTop);
    return [items[index].dataset.hostSort, items[index + 1].dataset.hostSort];
  });
  const tab = engine.name() === "webkit" ? "Alt+Tab" : "Tab";
  const card = name => list.locator(`[data-host-sort="${name}"]`);
  const scrollAway = async () => {
    await list.evaluate(el => el.scrollTop = el.scrollHeight);
    await status(last).waitFor();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  await card(end).focus();
  await page.getByRole("button", { name: "编辑主机 " + end, exact: true }).focus();
  await scrollAway();
  await page.keyboard.press(tab);
  assert(await card(next).evaluate(el => el.contains(document.activeElement)), "滚动后 Tab 仍进入相邻主机");
  await card(next).focus();
  await scrollAway();
  await page.keyboard.press("Shift+" + tab);
  assert(await card(end).evaluate(el => el.contains(document.activeElement)), "反向 Tab 仍回到上一行末尾");
  await list.evaluate(el => el.scrollTop = 0);
  await up.waitFor({ state: "detached" });
  await page.emulateMedia({ reducedMotion: "reduce" });
  try {
    await down.press("Enter");
    await up.waitFor();
    assert(await list.evaluate(el => el.scrollTop > 0));
    await list.evaluate(el => el.scrollTop = 20);
    await up.press("Enter");
    await up.waitFor({ state: "detached" });
    assert(await list.evaluate(el => el.scrollTop === 0 && document.activeElement === el));
    await list.evaluate(el => el.scrollTop = el.scrollHeight - el.clientHeight - 20);
    await down.press("Enter");
    await down.waitFor({ state: "detached" });
    assert(await list.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop <= 1 && document.activeElement === el));
  } finally {
    await page.emulateMedia({ reducedMotion: "no-preference" });
  }
}

export async function checkSubscriptions(page, origin, theme, engine) {
  const size = page.viewportSize();
  await page.setViewportSize({ width: 900, height: 700 });
  await page.goto(origin + "/scripts/host-shortcuts-qa.html?fleet&subscriptions&theme=" + theme);
  await page.getByRole("navigation", { name: "切换模块" }).getByRole("button", { name: "通知" }).click();
  const rows = page.locator("[data-notify-host]");
  for (const [section, label] of [["应用订阅", "demo-host-85 sapi-agent"], ["主机订阅", "demo-host-52 net"]]) {
    await page.locator(".notify-nav-entry").filter({ hasText: section }).click();
    const input = page.getByRole("checkbox", { name: label, exact: true });
    await page.locator(`[aria-label="${label}"]:focus`).waitFor();
    assert(await rows.count() < 48, "只挂载视口附近的订阅行");
    assert(await input.evaluate(el => {
      const box = el.closest("[data-table-viewport]");
      const target = el.getBoundingClientRect();
      const bounds = box.getBoundingClientRect();
      const fixed = box.querySelector("th.notify-sub-host").getBoundingClientRect();
      return target.top >= fixed.bottom && target.bottom <= bounds.bottom && target.left >= fixed.right && target.right <= bounds.right;
    }), "定位的订阅项应在冻结列和吸顶表头之外");
    if (section === "应用订阅") {
      assert(await page.getByRole("checkbox", { name: "demo-host-85 std" }).isDisabled());
      await page.getByText("订单 ≥ 1").waitFor();
    }
    const isChecked = await input.isChecked();
    await input.press("Space");
    assert.equal(await input.isChecked(), !isChecked);
    await page.getByRole("button", { name: "取消定位" }).click();
    if (section === "应用订阅") {
      await page.locator('[aria-label="按主机分组筛选"]').filter({ hasText: "开发环境" }).waitFor();
      await page.locator('[data-notify-host="demo-host-48"]').waitFor();
      const restored = await rows.first().evaluate(async el => {
        const viewport = el.closest("[data-table-viewport]");
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return [viewport.scrollTop, viewport.scrollLeft];
      });
      assert.deepEqual(restored, [2400, 32], "取消定位后不应因重新测量虚拟行而改变滚动位置");
    } else {
      await page.locator('[data-notify-host="dev-build"]').waitFor();
      const position = await rows.first().evaluate(el => {
        const viewport = el.closest("[data-table-viewport]");
        return [viewport.scrollTop, viewport.scrollLeft];
      });
      assert.deepEqual(position, [0, 0]);
      const filter = page.getByLabel("按主机分组筛选");
      const viewport = page.locator("[data-table-viewport]").last();
      await filter.focus();
      await viewport.evaluate(el => { el.scrollTop = 1950; });
      await page.locator('[data-notify-host="demo-host-40"]').waitFor();
      await page.keyboard.press(engine.name() === "webkit" ? "Alt+Tab" : "Tab");
      const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
      assert.equal(await focused(), "dev-build cpu", "从筛选框进入应落到逻辑首行");
      await viewport.evaluate(el => { el.scrollTop = 2200; });
      await page.locator('[data-notify-host="demo-host-49"]').waitFor();
      assert.equal(await focused(), "dev-build cpu", "滚远后仍保留已聚焦的订阅格");
      assert(await rows.count() < 48);
    }
  }
  const tab = engine.name() === "webkit" ? "Alt+Tab" : "Tab";
  for (const rowCount of [48, 49]) {
    await page.goto(origin + "/scripts/host-shortcuts-qa.html?fleet=" + rowCount + "&theme=" + theme);
    await page.getByRole("navigation", { name: "切换模块" }).getByRole("button", { name: "通知" }).click();
    for (const section of ["主机订阅", "应用订阅"]) {
      await page.locator(".notify-nav-entry").filter({ hasText: section }).click();
      const filter = page.getByLabel("按主机分组筛选");
      await filter.click();
      await page.getByRole("option", { name: "全部分组" }).click();
      await page.locator('[data-notify-host="staging"]').waitFor();
      const viewport = page.locator("[data-table-viewport]").last();
      if (rowCount === 48) assert.equal(await rows.count(), rowCount);
      else assert(await rows.count() < rowCount, "超过 48 行仍须虚拟化");
      await filter.focus();
      await viewport.evaluate(el => { el.scrollTop = 1050; });
      await page.locator('[data-notify-host="demo-host-25"]').waitFor();
      const focusedHost = () => page.evaluate(() => document.activeElement?.closest("tr")?.dataset.notifyHost);
      await page.keyboard.press(tab);
      assert.equal(await focusedHost(), "dev-build", section + " 从表前进入首行");
      await page.waitForFunction(() => !document.querySelector('[data-slot="select-item"]'));
      assert.equal(await focusedHost(), "dev-build", section + " 筛选退场后仍在首行");
      // 在表格后模拟一个焦点起点，反向 Tab 应从最后一台主机进入。
      await viewport.evaluate(el => {
        const end = document.createElement("span");
        end.tabIndex = -1;
        el.after(end);
        end.focus({ preventScroll: true });
      });
      await page.keyboard.press("Shift+" + tab);
      assert.equal(await focusedHost(), "staging", section + " 从表后进入末行");
      await filter.click();
      await page.getByRole("option", { name: "业务服务" }).click();
      await page.locator('[data-notify-host="app-main"]').waitFor();
      assert.equal(await rows.count(), 2, "筛选后清除原焦点行");
      await filter.press(tab);
      assert.equal(await focusedHost(), "app-main");
    }
  }
  for (const variant of ["legacyControl", "javaOnly", "javaCollision", "javaRenamed", "javaRemoved"]) {
    await page.goto(origin + "/scripts/host-shortcuts-qa.html?focus&fleet&subscriptions&theme=" + theme + "&" + variant);
    await page.locator('html[data-history-reads="1"]').waitFor();
    await page.evaluate(() => window._wails.dispatchWailsEvent({ name: "alert-open-host", data: { eventId: "fx0" } }));
    await page.getByRole("button", { name: "调整订阅" }).first().click();
    const host = page.locator('[data-notify-host="demo-host-85"]');
    const service = host.getByRole("checkbox", { name: "demo-host-85 sapi-agent" });
    if (variant === "legacyControl") {
      await service.and(page.locator(":focus")).waitFor();
    } else {
      if (variant === "javaRemoved") {
        await host.waitFor();
        assert.equal(await host.locator("[data-java-key]:focus").count(), 0, "原规则已删除，不能聚焦同名的新规则");
      } else {
        const name = variant === "javaCollision" ? "sapi-agent" : "订单";
        await host.getByText(name + " ≥ 1", { exact: true }).and(page.locator(":focus")).waitFor();
      }
      assert(!(await service.isChecked()), "Java 告警不能切换同名旧服务");
      assert(!(await service.evaluate(el => el === document.activeElement)));
    }
    await page.getByRole("button", { name: "取消定位" }).click();
    await page.getByRole("button", { name: "取消定位" }).waitFor({ state: "detached" });
  }
  await page.setViewportSize(size);
}

export async function checkRackOrder(page, origin, theme) {
  const writes = await capture(page, "saveOrder");
  await openRack(page, origin, theme, "orders");
  const cards = page.locator('[data-drop-group="dev"] [data-host-sort]');
  const groups = page.locator("[data-group-sortable]");
  const drag = async (kind = "host", blurAt = 0) => {
    const isGroup = kind === "group";
    const source = isGroup ? groups.first().locator("[data-group-head]") : cards.first();
    const target = kind === "move" ? page.locator('[data-drop-group="apps"] [data-host-sort]').first()
      : isGroup ? groups.last() : cards.last();
    const from = await source.boundingBox();
    await page.mouse.move(from.x + 80, from.y + 22);
    await page.mouse.down();
    await page.mouse.move(from.x + 80 + (blurAt || 20), from.y + 23, { steps: 4 });
    if (blurAt) {
      await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    }
    const to = await target.boundingBox();
    await page.mouse.move(to.x + to.width * 0.84, to.y + 24, { steps: 8 });
    if (kind === "cancel") await page.keyboard.press("Escape");
    await page.mouse.up();
  };
  const panel = page.locator('[data-slot="sheet-content"]');
  const editGroup = async (isLocked) => {
    await page.locator('[data-drop-group="dev"] [data-group-head]').click({ button: "right" });
    for (const name of [/分组设置/, /删除分组/]) {
      assert.equal(await page.getByRole("menuitem", { name }).isDisabled(), isLocked, "顺序未确认时不能更改分组 ID 或删除分组");
    }
    await page.keyboard.press("Escape");
    await page.getByRole("menu").waitFor({ state: "detached" });
    await page.locator('[data-host-sort="dev-build"]').click({ button: "right" });
    for (const name of ["重命名", "删除"]) {
      assert.equal(await page.getByRole("menuitem", { name, exact: true }).isDisabled(), isLocked, "顺序未确认时不能改动主机名单");
    }
    await page.getByRole("menuitem", { name: "编辑主机", exact: true }).click();
    const group = panel.getByRole("combobox");
    await group.waitFor();
    assert.equal(await group.isDisabled(), isLocked, "表单分组和机柜拖动必须共用保存状态");
    if (isLocked) {
      await panel.getByPlaceholder("别名").fill("renamed-build");
      assert(await panel.getByRole("button", { name: "检查并保存" }).isDisabled(), "编辑入口也不能在排序时改名");
      await panel.getByRole("button", { name: "关闭" }).click();
      await panel.waitFor({ state: "detached" });
    } else {
      await group.click();
      await page.getByRole("option", { name: "业务服务" }).click();
      await panel.getByRole("button", { name: "检查并保存" }).click();
    }
  };
  const order = () => cards.evaluateAll(items => items.map(el => el.dataset.hostSort));
  const old = ["dev-build", "gateway"];
  const next = ["gateway", "dev-build"];
  const list = page.getByRole("region", { name: "主机列表" });
  const idle = () => page.locator('.host-home-scroll:not([aria-busy="true"])').waitFor();
  await page.emulateMedia({ reducedMotion: "reduce" });
  try {
    for (const distance of [1, 18]) {
      await drag("host", distance);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.deepEqual(writes.calls, [], "移动 " + distance + "px 后失焦，不能继续排序");
    }
    await drag("cancel");
    assert.deepEqual(writes.calls, []);
    await drag();
    const first = await writes.at(0);
    assert.deepEqual(first.args, ["dev", next]);
    assert.deepEqual(await order(), next, "保存期间已显示新顺序");
    assert.equal(await list.getAttribute("aria-busy"), "true");
    await drag();
    assert.equal(writes.calls.length, 1);
    await editGroup(true);
    first.reject(new Error("拒绝写入"));
    await idle();
    assert.deepEqual(await order(), old);
    await drag();
    (await writes.at(1)).resolve("已提交");
    await idle();
    await page.getByText(/旧存储同步失败/).first().waitFor();
    assert.deepEqual(await order(), next, "回读确认已提交的顺序不能回滚");
    await drag();
    (await writes.at(2)).resolve("未知");
    await page.getByText(/模拟回读失败/).first().waitFor();
    await editGroup(true);
    await drag();
    assert.equal(writes.calls.length, 3);
    await page.keyboard.press("Meta+r");
    await page.getByText("刷新成功", { exact: true }).waitFor();
    assert.deepEqual(await order(), next);
    await drag("group");
    const move = await writes.at(3);
    assert.deepEqual(move.args, ["分组", ["apps", "dev"]]);
    assert.equal(await groups.first().getAttribute("data-group-sortable"), "apps");
    move.reject(new Error("分组写入失败"));
    await idle();
    assert.equal(await groups.first().getAttribute("data-group-sortable"), "dev");
    const persisted = () => page.evaluate(() => JSON.parse(localStorage.getItem("ipannel.settings.v1")).hostHomeRows.flat());
    assert.deepEqual(await persisted(), ["dev", "apps"]);
    await drag("group");
    const pending = await writes.at(4);
    const reads = await page.locator("html").getAttribute("data-host-reads");
    await page.keyboard.press("Meta+r");
    assert.equal(await page.locator("html").getAttribute("data-host-reads"), reads);
    pending.resolve("已提交");
    await idle();
    await page.waitForFunction(previous => document.documentElement.dataset.hostReads !== previous, reads);
    assert.deepEqual(await persisted(), ["apps", "dev"]);
    assert.equal(await groups.first().getAttribute("data-group-sortable"), "apps");
    assert.equal(writes.calls.length, 5);
    await drag("move");
    const assign = await writes.at(5);
    assert.deepEqual(assign.args, ["移动", ["gateway", "apps", "qa-gateway"]]);
    await drag("move");
    assert.equal(writes.calls.length, 6, "跨组移动也要拦截重复拖动");
    assign.resolve("已提交");
    await idle();
    await page.locator('[data-drop-group="apps"] [data-host-sort="gateway"]').waitFor();
    assert.deepEqual(await order(), ["dev-build"]);
    assert.equal(await page.locator('[data-host-sort="gateway"]').count(), 1);
    await editGroup(false);
    const edit = await writes.at(6);
    assert.deepEqual(edit.args, ["编辑", ["dev-build"]]);
    assert.equal(await list.getAttribute("aria-busy"), "true", "分组保存应在第一个写请求前占用机柜");
    edit.resolve();
    const change = await writes.at(7);
    assert.deepEqual(change.args, ["移动", ["dev-build", "apps", "saved-dev-build"]]);
    change.resolve("已提交");
    await panel.getByText(/旧存储同步失败/).waitFor();
    await panel.getByRole("button", { name: "重新刷新" }).click();
    await panel.waitFor({ state: "detached" });
    await page.locator('[data-drop-group="apps"] [data-host-sort="dev-build"]').waitFor();
    assert.equal(writes.calls.length, 8, "已经移动成功时只刷新列表");

    await openRack(page, origin, theme, "orders");
    await editGroup(false);
    (await writes.at(8)).resolve();
    (await writes.at(9)).resolve("未知");
    await panel.getByText(/模拟回读失败/).waitFor();
    const recheck = panel.getByRole("button", { name: "重新刷新" });
    await recheck.click();
    await panel.getByText(/主机未移至目标分组/).waitFor();
    assert.equal(writes.calls.length, 10, "结果不明时先回读，不能直接重写");
    await panel.getByRole("button", { name: "重新设置分组" }).click();
    const resend = await writes.at(10);
    assert.deepEqual(resend.args, change.args, "只重试未成功的设置分组");
    resend.resolve("已写入但超时");
    await panel.getByText(/模拟回读失败/).waitFor();
    await recheck.click();
    await panel.waitFor({ state: "detached" });
    assert.equal(writes.calls.length, 11, "回读确认已移动时不重复设置分组");
    await page.locator('[data-drop-group="apps"] [data-host-sort="dev-build"]').waitFor();
  } finally {
    await page.emulateMedia({ reducedMotion: "no-preference" });
  }
}

export async function checkAgentProgress(page, origin, theme) {
  const repairs = await capture(page, "repairHosts");
  await openRack(page, origin, theme, "repair");
  await page.locator('[data-host-sort="dev-build"]').click({ button: "right" });
  await page.getByRole("menuitem", { name: "检查 Agent" }).click();
  await page.getByRole("button", { name: "立即处理" }).click();
  const first = await repairs.at(0);
  assert.deepEqual(first.args, [[{ host: "dev-build", action: "upgrade", connectionId: "qa-dev-build" }]]);
  const bar = page.getByRole("progressbar", { name: "dev-build Agent 安装进度" });
  assert.equal(await bar.locator(".border").first().evaluate(el => getComputedStyle(el).borderRadius), "3px");
  assert.equal(await bar.getAttribute("aria-valuemax"), "5");
  assert.equal(await bar.getAttribute("aria-valuenow"), "0");
  await page.keyboard.press("Escape");
  assert(await bar.isVisible(), "处理中不能关掉进度窗口");
  first.resolve([{ host: "dev-build", ok: false, error: "上传失败" }]);
  await page.getByRole("alert").filter({ hasText: "上传失败" }).waitFor();
  assert.equal(await bar.getAttribute("aria-valuenow"), "0");
  await page.getByRole("button", { name: "重试失败主机" }).click();
  const retry = await repairs.at(1);
  assert.deepEqual(retry.args, first.args);
  retry.resolve([{ host: "dev-build", ok: true, version: "1.0.0" }]);
  await bar.and(page.locator('[aria-valuenow="5"]')).waitFor();
  assert.equal(await bar.getAttribute("aria-valuetext"), "安装完成 v1.0.0");
  await page.getByRole("button", { name: "完成", exact: true }).click();
  await bar.waitFor({ state: "detached" });

  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 900, height: 700 });
  const dialog = page.getByRole("dialog");
  const finish = dialog.getByRole("button", { name: "完成", exact: true });
  const bars = dialog.getByRole("progressbar");
  for (const count of [48, 49, 192, 1000]) {
    const index = repairs.calls.length;
    await page.evaluate(n => window.dispatchEvent(new CustomEvent("qa-batch-repair", { detail: n })), count);
    const batch = await repairs.at(index);
    const [targets] = batch.args;
    assert.equal(targets.length, count);
    await bars.first().waitFor();
    if (count === 48) {
      assert.equal(await bars.count(), count, "小批次仍使用普通列表");
      batch.resolve(targets.map(({ host }) => ({ host, ok: true })));
      await finish.click();
      continue;
    }
    assert(await bars.count() < 16, "大批次只挂载可见行和缓冲行");
    const list = dialog.getByRole("list", { name: "Agent 处理进度" });
    if (count === 192) {
      // 避开对话框进场缩放，比较滚动前后同一行的实际像素位置。
      await dialog.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
      await list.evaluate(node => { node.scrollTop = node.scrollHeight / 2; });
      await list.locator('[aria-posinset="96"]').waitFor();
      const position = () => list.evaluate(node => {
        const top = node.getBoundingClientRect().top;
        const row = [...node.querySelectorAll('[role="listitem"]')].find(el => el.getBoundingClientRect().bottom > top);
        return [row.getAttribute("aria-posinset"), Math.round(row.getBoundingClientRect().top - top)];
      });
      const before = await position();
      await page.evaluate(async targets => {
        for (const target of targets) {
          window._wails.dispatchWailsEvent({ name: "agent-install-progress", data: { ...target, step: "done", text: "已完成" } });
          await new Promise(requestAnimationFrame);
        }
      }, targets.slice(0, 12));
      await dialog.getByText("正在处理，已结束 12/192 台").waitFor();
      assert.deepEqual(await position(), before, "屏外更新时保持当前阅读位置");
    }
    const last = targets.at(-1);
    const error = "任务失败，请重试。".repeat(13);
    await page.evaluate(data => window._wails.dispatchWailsEvent({ name: "agent-install-progress", data }),
      { ...last, step: "error", text: error });
    await dialog.getByRole("alert").filter({ hasText: last.host }).filter({ hasText: error }).waitFor();
    const end = list.getByRole("progressbar", { name: last.host + " Agent 安装进度" });
    assert.equal(await end.count(), 0, "屏外失败不应强制挂载最后一行");
    if (count === 1000) {
      // 从中段按一次 End。滚动途中会首次测到多行主机名和末行的长错误。
      await list.evaluate(node => { node.scrollTop = node.scrollHeight / 2; });
      await list.locator('[aria-posinset="500"]').waitFor();
      await list.press("End");
    } else {
      await list.evaluate(node => { node.scrollTop = node.scrollHeight; });
    }
    await end.waitFor();
    assert.equal(await dialog.getByRole("alert").filter({ hasText: error }).count(), 1, "失败行滚入屏幕时不重复播报");
    await page.waitForFunction(n => {
      const box = document.querySelector('[aria-label="Agent 处理进度"]');
      const last = box?.querySelector('[aria-posinset="' + n + '"]');
      return last && Math.abs(last.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom) <= 1;
    }, count);
    assert(await list.evaluate(node => node.scrollWidth === node.clientWidth));
    if (count === 1000) {
      await list.press("Home");
      await list.locator('[aria-posinset="1"]').waitFor();
      assert.equal(await list.evaluate(node => node.scrollTop), 0, "只按一次 Home 回到首行");
    }
    batch.resolve(targets.map(({ host }) => host === last.host ? { host, ok: false, error } : { host, ok: true }));
    await dialog.getByText("处理结束，" + (count - 1) + " 台完成，1 台失败").waitFor();
    await dialog.getByRole("button", { name: "重试失败主机" }).click();
    const again = await repairs.at(index + 1);
    assert.deepEqual(again.args, [[last]]);
    again.resolve([{ host: last.host, ok: true }]);
    await finish.click();
    await dialog.waitFor({ state: "detached" });
  }
  const index = repairs.calls.length;
  await page.evaluate(() => window.dispatchEvent(new Event("qa-batch-uninstall")));
  const uninstall = await repairs.at(index);
  const list = dialog.getByRole("list", { name: "Agent 处理进度" });
  await list.getByRole("listitem").first().waitFor();
  assert.equal(await bars.count(), 0, "卸载时不显示安装步骤");
  await list.focus();
  await page.keyboard.press("End");
  await list.locator('[aria-posinset="60"]').waitFor();
  uninstall.resolve(uninstall.args[0].map(({ host }) => ({ host, ok: true })));
  await dialog.getByText("处理结束，60 台完成").waitFor();
  await finish.click();
  await dialog.waitFor({ state: "detached" });
  await page.setViewportSize(viewport);
}

export async function checkGroupStatus(page, origin, theme) {
  const checks = await capture(page, "readGroupStatus");
  const enter = async flags => {
    await openRack(page, origin, theme, "bands&groupStatus" + flags);
    await page.locator('[data-drop-group="dev"] [data-group-head]').click({ button: "right" });
    await page.getByRole("menuitem", { name: "打开列表" }).click();
  };
  const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const latest = { ok: true, version: "1.0.0" };
  const heading = page.locator(".workbench-group-heading");
  await enter("");
  await checks.at(0);
  await checks.at(1);
  await page.keyboard.press("Meta+r");
  for (const i of [2, 3]) (await checks.at(i)).resolve(latest);
  await heading.getByText(/2 台已装 Agent/).waitFor();
  assert.deepEqual(checks.calls.slice(2).map(args => args[1]), [true, true], "手动刷新必须绕过原生状态缓存");
  for (const i of [0, 1]) (await checks.at(i)).resolve({ ok: true, version: "0.9.0" });
  await frame();
  assert.doesNotMatch(await heading.innerText(), /需处理/, "首轮晚到的旧版本不能覆盖用户刷新后的结果");

  await enter("&fleet=16");
  for (let i = 4; i < 9; i++) await checks.at(i);
  await frame();
  assert.equal(checks.calls.length, 9, "分组同时最多检查五台主机");
  (await checks.at(4)).reject(new Error("模拟状态读取失败"));
  for (let i = 5; i < 16; i++) (await checks.at(i)).resolve(latest);
  await heading.getByText(/11 台已装 Agent/).waitFor();
  await page.getByRole("row").filter({ hasText: checks.calls[4][0] }).getByText("采集异常").waitFor();
  assert.equal(new Set(checks.calls.slice(4).map(([host]) => host)).size, 12);

  await enter("");
  for (const i of [16, 17]) (await checks.at(i)).resolve(latest);
  await heading.getByText(/2 台已装 Agent/).waitFor();
  for (const notInstalled of [false, true]) {
    const index = checks.calls.length;
    await page.keyboard.press("Meta+r");
    (await checks.at(index)).resolve(latest);
    (await checks.at(index + 1)).resolve({ ok: false, notInstalled, error: notInstalled ? "未安装" : "采集失败" });
    await page.getByText(notInstalled ? "刷新成功" : "刷新失败，请重试", { exact: true }).waitFor();
  }

  const start = checks.calls.length;
  await enter("&fleet=16");
  for (let i = 0; i < 5; i++) await checks.at(start + i);
  for (const group of ["apps", "dev", "apps"]) {
    await page.getByText("全部主机", { exact: true }).first().click();
    await page.locator('[data-drop-group="' + group + '"] [data-group-head]').click({ button: "right" });
    await page.getByRole("menuitem", { name: "打开列表" }).click();
    await heading.waitFor();
    await frame();
    assert.equal(checks.calls.length, start + 5, "换组时已发出的原生请求也要占用名额");
  }
  for (let i = 0; i < 7; i++) (await checks.at(start + i)).resolve(latest);
  await heading.getByText(/2 台已装 Agent/).waitFor();
  assert.deepEqual(checks.calls.slice(start + 5).map(args => args[0]).sort(), ["app-main", "app-raven"]);
}

export async function checkHostBands(page, origin, theme) {
  const subscriptions = await capture(page, "saveSubscriptions");
  for (const mode of ["success", "timeout", "timeout&unavailable"]) {
    await openRack(page, origin, theme, "aliasEdit&" + mode);
    await page.locator(".workspace-sidebar").getByText("app-main", { exact: true }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "编辑主机" }).click();
    const panel = page.locator('[data-slot="sheet-content"]');
    await panel.getByPlaceholder("别名").fill("renamed");
    await panel.locator('input[name="port"]').fill("022");
    await panel.getByPlaceholder("密码").fill("test-only");
    await panel.getByRole("button", { name: "检查并保存" }).click();
    const count = subscriptions.calls.length;
    if (mode.includes("unavailable")) {
      await panel.getByText("未能核实主机改名结果，请刷新主机和通知设置后重试。").waitFor();
    } else {
      await panel.waitFor({ state: "detached" });
      await page.locator(".workspace-sidebar").getByText("renamed", { exact: true }).waitFor();
    }
    await page.evaluate(() => window.dispatchEvent(new Event("change-repeat")));
    if (mode.includes("unavailable")) {
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
      assert.equal(subscriptions.calls.length, count, "回读失败时禁止将旧别名覆盖到磁盘");
    } else {
      const save = await subscriptions.at(count);
      assert.deepEqual(save.args[0].hostResourceNotifySubs, { renamed: ["cpu"] });
      assert.equal(save.args[0].alertRepeatMinutes, 15);
      save.resolve();
    }
  }
  await openRack(page, origin, theme, "bands");
  const card = page.locator('[data-host-sort="dev-build"]');
  await card.locator('.host-card-metric[data-tone="danger"]').getByText("CPU").waitFor();
  assert.equal(await card.getByText("%", { exact: true }).first().evaluate(el => getComputedStyle(el).fontSize), "12px");
  assert.equal(await card.getAttribute("data-host-tone"), "danger", "CPU 圆环和卡片要使用同一台主机的告警档位");
  assert.notEqual(await page.locator('[data-host-sort="gateway"]').getAttribute("data-host-tone"), "danger");
  await page.getByRole("button", { name: "主机状态：需关注 1 台" }).waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event("reset-bands")));
  await page.getByRole("button", { name: "主机状态：需关注 0 台" }).waitFor();
  assert.equal(await card.locator('.host-card-metric[data-tone="danger"]').count(), 0);
  assert.notEqual(await card.getAttribute("data-host-tone"), "danger");

  await openRack(page, origin, theme, "bands");
  await page.locator('[data-drop-group="dev"] [data-group-head]').click({ button: "right" });
  await page.getByRole("menuitem", { name: "打开列表" }).click();
  const metric = (host, value) => page.getByRole("row").filter({ hasText: host })
    .locator(`[data-slot=meter][aria-valuenow="${value}"] .meter-cell`).first();
  const cpu = host => metric(host, 55);
  const tone = value => metric("dev-build", value).evaluate(cell => cell.style.backgroundColor);
  await cpu("dev-build").waitFor();
  assert.equal(await cpu("dev-build").evaluate(cell => cell.style.backgroundColor), "var(--meter-danger)");
  assert.equal(await cpu("gateway").evaluate(cell => cell.style.backgroundColor), "var(--meter-ok)");
  assert.equal(await tone(35), "var(--meter-warn)", "内存使用主机警告阈值");
  assert.equal(await tone(50), "var(--meter-danger)", "按 5 分钟负载和核心数分档");
  assert.equal(await tone(20), "var(--meter-danger)", "单挂载点越界时即使物理盘汇总正常也告警");
  await page.getByRole("button", { name: "查看告警 1" }).waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event("reset-bands")));
  await page.getByRole("button", { name: "查看告警 0" }).waitFor();
  assert.equal(await cpu("dev-build").evaluate(cell => cell.style.backgroundColor), "var(--meter-ok)");
  for (const value of [35, 2.5, 20]) assert.equal(await tone(value), "var(--meter-ok)");

  await page.goto(origin + "/scripts/host-shortcuts-qa.html?bands&diskBands&theme=" + theme);
  const diskMeters = page.locator('section [data-slot="meter"][aria-valuenow="55"]');
  await diskMeters.nth(1).waitFor();
  const diskTones = () => diskMeters.evaluateAll(meters => meters.map(el => el.querySelector(".meter-cell").style.backgroundColor));
  assert.deepEqual(await diskTones(), ["var(--meter-danger)", "var(--meter-danger)"]);
  const warning = page.getByText("有分区使用率达到 40%", { exact: true });
  await warning.waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event("reset-bands")));
  await warning.waitFor({ state: "detached" });
  assert.deepEqual(await diskTones(), ["var(--meter-ok)", "var(--meter-ok)"]);
}

export async function checkMenuExit(page, origin, theme, engine) {
  const tab = engine.name() === "webkit" ? "Alt+Tab" : "Tab";
  for (const name of ["新建", "操作"]) {
    const isRack = name === "新建";
    if (isRack) await openRack(page, origin, theme, "many");
    else await page.goto(origin + "/scripts/interactions-qa.html?files");
    const trigger = page.getByRole("button", { name, exact: true }).last();
    for (const key of [tab, "Shift+" + tab]) {
      await trigger.press("ArrowDown");
      await page.getByRole("menuitem").first().focus();
      await page.keyboard.press(key);
      await page.getByRole("menu").waitFor({ state: "detached" });
      const next = await page.evaluate(() => document.activeElement.getAttribute("aria-label") || document.activeElement.placeholder);
      if (key === tab) assert.match(next, isRack ? /^主机状态/ : /用户根目录/);
      else assert.match(next, /筛选/);
    }
  }
}

export async function checkRailDrop(page, origin, theme) {
  await page.goto(origin + "/scripts/host-shortcuts-qa.html?many&all&theme=" + theme);
  const row = name => page.locator(`[data-rail-key="${name}"]`);
  const rows = page.locator("[data-rail-key]");
  await row("demo-host-24").waitFor();
  // 打开过的分组会留在侧栏，初始主机与待选主机可以分别位于分组内外。
  await row("app-main").and(page.locator('[aria-current="page"]')).waitFor();
  const selection = await row("gateway").evaluate(async next => {
    const current = document.querySelector('[data-rail-key="app-main"][aria-current="page"]');
    const colors = el => {
      const style = getComputedStyle(el);
      return [style.backgroundColor, style.color, style.backgroundImage];
    };
    const expected = colors(current);
    next.click();
    await new Promise(requestAnimationFrame);
    return { expected, selected: colors(next), previous: colors(current), active: next.getAttribute("aria-current") };
  });
  assert.equal(selection.active, "page", "切换页面尚未完成时也要在第一帧选中目标行 " + JSON.stringify(selection));
  assert.equal(selection.expected[2], "none");
  assert.notEqual(selection.expected[0], selection.previous[0]);
  assert.deepEqual(selection.selected, selection.expected, "切换后的首帧就要同时更新文字和背景");
  await row("app-main").click({ modifiers: ["Meta"] });
  assert.equal(await page.locator('[data-rail-key][aria-pressed="true"]').count(), 2, "保留侧栏多选");
  const scroll = async offset => rows.first().evaluate((el, top) => {
    el.closest(".overflow-auto").scrollTop = top;
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  }, offset);
  // 目标保持在视口中部，避免边缘自动滚动改变松手时的实际位置。
  for (const [direction, source, target, isBlur] of [
    [1, "docs", "demo-host-3", true], [1, "docs", "demo-host-3", false], [-1, "demo-host-6", "demo-host-3", false],
  ]) {
    const original = await rows.evaluateAll(items => items.map(el => el.dataset.railKey));
    const initial = direction > 0 ? 0 : 132;
    await scroll(initial);
    const start = await row(source).boundingBox();
    await page.mouse.move(start.x + start.width / 2, start.y + 20);
    await page.mouse.down();
    await page.mouse.move(start.x + start.width / 2, start.y + 45, { steps: 4 });
    const end = await row(target).boundingBox();
    const x = end.x + end.width / 2;
    const y = end.y - start.height * direction + end.height * (direction > 0 ? 0.22 : 0.78);
    await page.mouse.move(x, y, { steps: 8 });
    await scroll(initial + start.height * direction);
    await page.mouse.move(x + 1, y);
    const marker = row(target).locator(direction > 0 ? ".absolute.inset-x-0.top-0" : ".absolute.inset-x-0.bottom-0");
    await marker.waitFor();
    const actual = await row(target).boundingBox();
    assert(y >= actual.y && y < actual.y + actual.height);
    assert.equal(y < actual.y + actual.height / 2, direction > 0);
    if (isBlur) await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await page.mouse.up();
    await marker.waitFor({ state: "detached" });
    const order = await rows.evaluateAll(items => items.map(el => el.dataset.railKey));
    if (isBlur) assert.deepEqual(order, original, "失焦后松手不能保存新顺序");
    else assert.equal(order.indexOf(target) - order.indexOf(source), direction);
  }
}

async function openRemoteActions(page, origin, theme) {
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 1780, height: 820 });
  await page.goto(origin + "/scripts/host-shortcuts-qa.html?remoteActions&theme=" + theme);
  await page.getByRole("tab", { name: "磁盘", exact: true }).waitFor();
  return viewport;
}

export async function checkRemoteWrites(page, origin, theme) {
  const containers = await capture(page, "collectDocker");
  const actions = await capture(page, "dockerAction");
  const certs = await capture(page, "collectCerts");
  const removes = await capture(page, "deleteCertificate");
  const viewport = await openRemoteActions(page, origin, theme);
  const tab = name => page.getByRole("tab", { name, exact: true }).click();
  const restart = page.getByRole("button", { name: "重启", exact: true });
  const docker = { available: true, containers: [{ name: "web-demo", id: "test", state: "running", image: "demo:only" }] };
  async function openDocker(index) {
    await tab("进程");
    await page.getByRole("radio", { name: /^docker/i }).click();
    (await containers.at(index)).resolve(docker);
    await restart.waitFor();
  }
  await openDocker(0);
  await restart.click();
  const first = await actions.at(0);
  assert.deepEqual(first.args, ["app-main", "restart", "test", "qa-app-main"], "重启应绑定容器 ID");
  await tab("磁盘");
  await restart.waitFor({ state: "detached" });
  await openDocker(1);
  assert(await restart.isDisabled(), "返回同一主机不能再次重启");
  first.reject(new Error("context deadline exceeded"));
  const read = await containers.at(2);
  assert(await restart.isDisabled(), "重启超时后先核对容器状态");
  read.resolve(docker);
  await page.getByRole("button", { name: "重启", disabled: false, exact: true }).waitFor();
  assert.equal(actions.calls.length, 1);

  await tab("证书");
  const cert = { name: "test-site.crt", hasKey: true, keyName: "test-site.key", revision: "c1", keyRevision: "k1", daysLeft: 134 };
  (await certs.at(0)).resolve({ installed: true, certs: [cert] });
  const item = page.getByText(cert.name, { exact: true });
  await item.click({ button: "right" });
  await page.getByRole("menuitem", { name: "删除" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("button", { name: "删除" }).click();
  const removal = await removes.at(0);
  assert.deepEqual(removal.args, ["app-main", cert, "qa-app-main"]);
  removal.reject(new Error("操作超时"));
  const refresh = await certs.at(1);
  await dialog.waitFor({ state: "detached" });
  refresh.resolve({ installed: true, certs: [{ ...cert, hasKey: false, keyName: "" }] });
  await item.click({ button: "right" });
  await page.getByRole("menuitem", { name: "删除" }).click();
  await dialog.waitFor();
  assert(!(await dialog.innerText()).includes(cert.keyName), "超时后不得沿用旧私钥");
  await page.keyboard.press("Escape");
  assert.equal(removes.calls.length, 1);

  // 暂停中的读取可能还保留上一页的证书列表。恢复联网并核对前，不能沿用旧路径。
  await tab("磁盘");
  await item.waitFor({ state: "detached" });
  await page.context().setOffline(true);
  await tab("证书");
  await item.click({ button: "right" });
  const remove = page.getByRole("menuitem", { name: "删除" });
  await remove.waitFor();
  assert(await remove.isDisabled(), "离线返回时不能用旧证书操作");
  await page.keyboard.press("Escape");
  await page.context().setOffline(false);
  (await certs.at(2)).resolve({ installed: true, certs: [cert] });
  await item.click({ button: "right" });
  await remove.click();
  await dialog.getByRole("button", { name: "删除" }).click();
  (await removes.at(1)).reject(new Error("私钥删除失败"));
  (await certs.at(3)).resolve({ installed: true, certs: [] });
  await dialog.waitFor({ state: "detached" });
  await item.waitFor({ state: "detached" });
  assert.equal(removes.calls.length, 2, "列表已变化，不能再次使用原确认");

  await openRemoteActions(page, origin, theme);
  await tab("证书");
  (await certs.at(4)).resolve({ installed: true, certs: [cert] });
  await item.click({ button: "right" });
  await remove.click();
  await dialog.waitFor();
  await replaceConnection(page, "app-main");
  const fresh = await certs.at(5);
  assert.deepEqual(fresh.args, ["app-main", "next-app-main"]);
  fresh.resolve({ installed: true, certs: [cert, { name: "old.crt", daysLeft: 15 }, { ...cert, name: "shared.crt", isKeyShared: true }] });
  await dialog.waitFor({ state: "detached" });
  await page.getByText(/主机连接已变化/).first().waitFor();
  assert.equal(removes.calls.length, 2, "新主机有同名证书，也必须重新确认");
  await page.getByText("old.crt", { exact: true }).click({ button: "right" });
  await remove.click();
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /当前 Agent 无法核对证书文件，请升级 Agent 后再删除/);
  assert(await dialog.getByRole("button", { name: "删除" }).isDisabled());
  await page.keyboard.press("Escape");
  await page.getByText("shared.crt", { exact: true }).click({ button: "right" });
  await remove.click();
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /私钥 test-site.key 仍由其他证书使用，将保留/);
  await dialog.getByRole("button", { name: "删除" }).click();
  const changed = await removes.at(2);
  assert.equal(changed.args[1].isKeyShared, true);
  changed.reject(new Error("证书或配对信息已变化，请重新确认删除。"));
  const reload = await certs.at(6);
  await dialog.waitFor({ state: "detached" });
  await page.getByText(/证书或配对信息已变化/).first().waitFor();
  reload.resolve({ installed: true, certs: [cert] });
  assert.equal(removes.calls.length, 3, "证书变更后不能重用先前的确认");

  await openRemoteActions(page, origin, theme);
  await openDocker(3);
  assert.deepEqual(containers.calls[3], ["app-main", "qa-app-main"]);
  await replaceConnection(page, "app-main");
  await restart.waitFor({ state: "detached" });
  await page.getByText(/主机连接已变化/).first().waitFor();
  assert.equal(actions.calls.length, 1, "切换连接时不能沿用旧容器");
  await page.setViewportSize(viewport);
}

export async function checkFileRetry(page, origin, theme) {
  const reads = await capture(page, "listSftp");
  const removes = await capture(page, "deleteSftpPaths");
  const previews = await capture(page, "previewSftpDelete");
  const downloads = await capture(page, "downloadSftpPathsAs");
  const uploads = await capture(page, "uploadPathsAs");
  const viewport = await openRemoteActions(page, origin, theme);
  const tab = name => page.getByRole("tab", { name, exact: true }).click();
  const files = ["a.txt", "b.txt"].map(name => ({ path: "/remote/" + name, name, size: 10, mode: "-rw-r--r--", isDir: false, revision: "10:1", modTime: "2025-02-12 00:01" }));
  const row = name => page.locator('[data-path="/remote/' + name + '"]');
  const b = row("b.txt");
  const menu = name => page.getByRole("menuitem", { name, exact: true });
  const dialog = page.getByRole("dialog");
  const button = name => dialog.getByRole("button", { name, exact: true });
  async function openFiles(index) {
    await tab("文件");
    (await reads.at(index)).resolve(files);
    await b.waitFor();
  }
  async function startDelete() {
    await b.click({ button: "right" });
    await menu("删除").click();
    await button("删除").press("Enter");
    await button("确认删除").press("Enter");
  }
  await openFiles(0);
  await row("a.txt").click();
  await b.click({ modifiers: ["Meta"] });
  await startDelete();
  const first = await removes.at(0);
  assert.deepEqual(first.args[1], files);
  first.reject(new Error("b.txt 无权删除"));
  const afterFailure = await reads.at(1);
  await page.keyboard.press("Escape");
  assert(await button("正在删除").isDisabled());
  afterFailure.resolve([files[1]]);
  await dialog.getByText(/无权删除/).waitFor();
  assert(!(await dialog.innerText()).includes("a.txt"));
  await button("删除").press("Enter");
  await button("确认删除").press("Enter");
  const retry = await removes.at(1);
  assert.deepEqual(retry.args[1], [files[1]], "不能重发已经成功的删除");
  retry.reject(new Error("操作超时"));
  (await reads.at(2)).resolve([{ ...files[1], size: 15, revision: "15:2" }]);
  await dialog.waitFor({ state: "detached" });
  assert.equal(removes.calls.length, 2, "同名新文件必须重新选择");

  const send = async () => {
    await b.click({ button: "right" });
    await menu("传到对面").click();
  };
  await send();
  const download = await downloads.at(0);
  await page.getByText(/正在下载/).waitFor();
  await tab("磁盘");
  await b.waitFor({ state: "detached" });
  await openFiles(3);
  await page.getByText(/正在下载/).waitFor();
  await b.click({ button: "right" });
  assert(await menu("传到对面").isDisabled());
  await page.keyboard.press("Escape");
  assert.equal(downloads.calls.length, 1);
  await tab("磁盘");
  await b.waitFor({ state: "detached" });
  download.reject(new Error("切页传输失败"));
  const error = page.getByText(/切页传输失败/);
  await error.waitFor();
  await openFiles(4);
  assert(await error.isVisible(), "返回文件页仍保留失败提示");
  await page.getByRole("button", { name: "关闭提示" }).click();
  await error.waitFor({ state: "hidden" });

  await page.locator('[data-path="/local/upload.txt"]').click({ button: "right" });
  await menu("传到对面").click();
  const upload = await uploads.at(0);
  const [host] = upload.args;
  assert.deepEqual(upload.args.slice(1), [["/local/upload.txt"], "/remote", "overwrite", [], "qa-" + host]);
  const emit = (host, uploaded) => page.evaluate(data => window._wails.dispatchWailsEvent({
    name: "upload:progress", data,
  }), { host, connectionId: "qa-" + host, uploaded, total: 100 });
  await emit(host, 31);
  await page.getByText("正在上传 31%").waitFor();
  await tab("磁盘");
  await b.waitFor({ state: "detached" });
  await emit(host, 65);
  await emit("other-host", 98);
  await openFiles(5);
  await page.getByText("正在上传 65%").waitFor();
  upload.resolve();
  (await reads.at(6)).resolve(files);
  await page.getByText("已上传", { exact: true }).waitFor();
  await emit(host, 99);
  assert.equal(await page.getByText(/正在上传/).count(), 0, "已完成传输不能再接收进度");
  assert.equal(uploads.calls.length, 1);

  await startDelete();
  (await removes.at(2)).reject(new Error("删除超时，结果未知"));
  const afterTimeout = await reads.at(7);
  await dialog.waitFor({ state: "detached" });
  await page.getByText("删除超时，结果未知", { exact: true }).waitFor();
  await b.click();
  afterTimeout.resolve(files);
  const remote = page.locator('section[tabindex="0"][aria-busy="false"]').filter({ has: b });
  await remote.waitFor();
  await remote.press("Delete");
  assert(!(await dialog.isVisible()), "超时后 Delete 不能重新打开旧确认");
  await remote.getByRole("button", { name: "操作", exact: true }).click();
  assert(await menu("删除").isDisabled(), "超时后回读相同文件也必须重新选择");
  await page.keyboard.press("Escape");
  await row("a.txt").click({ modifiers: ["Shift"] });
  await remote.press("Delete");
  await dialog.waitFor();
  assert(!(await dialog.innerText()).includes("b.txt"), "超时后不能沿用选区锚点");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.equal(removes.calls.length, 3);
  await b.click({ button: "right" });
  await menu("删除").click();
  await button("删除").press("Enter");
  await button("确认删除").waitFor();
  await replaceConnection(page, host);
  const changed = await reads.at(8);
  assert.deepEqual(changed.args, [host, "/remote", "next-" + host]);
  const folder = { ...files[0], name: "logs", path: "/remote/logs", isDir: true, mode: "drwxr-xr-x" };
  changed.resolve([...files, folder]);
  await dialog.waitFor({ state: "detached" });
  await page.getByText("主机连接已变化，请重新确认操作。").waitFor();
  await b.waitFor();
  assert.equal(removes.calls.length, 3, "不能把旧选择删到同名新主机上");

  assert.equal(previews.calls.length, 0, "浏览目录和删除普通文件不应遍历目录树");
  const ask = async () => {
    await row("logs").click({ button: "right" });
    await menu("删除").click();
    await button("删除").waitFor();
    assert(await button("删除").isDisabled(), "目录树未确认前不能点击删除");
  };
  await ask();
  const cancelled = await previews.at(0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await ask();
  const reviewed = await previews.at(1);
  assert.deepEqual(reviewed.args, [host, [folder], "next-" + host]);
  cancelled.resolve([{ ...folder, revision: "cancelled" }]);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert(await button("删除").isDisabled());
  const tree = { ...folder, revision: "reviewed-tree" };
  reviewed.resolve([tree]);
  await button("删除").click();
  await button("确认删除").click();
  const deletion = await removes.at(3);
  assert.deepEqual(deletion.args, [host, [tree], "next-" + host]);
  deletion.reject(new Error("目录已变化"));
  (await reads.at(9)).resolve([...files, folder]);
  await dialog.waitFor({ state: "detached" });
  assert.equal(removes.calls.length, 4, "目录树发生变化后不能复用旧确认");

  const homes = await capture(page, "readSftpHome");
  const listIndex = reads.calls.length;
  await page.goto(origin + "/scripts/host-shortcuts-qa.html?remoteActions&directHome&theme=" + theme);
  const direct = await reads.at(listIndex);
  assert.equal(direct.args[1], "/logs/demo");
  const entry = { ...files[0], path: "/logs/demo/a.txt" };
  direct.resolve([entry]);
  await page.locator('[data-path="/logs/demo/a.txt"]').waitFor();
  (await homes.at(0)).reject(new Error("用户目录读取失败"));
  await page.getByText(/用户目录读取失败/).first().waitFor();
  for (const i of [1, 2]) {
    await page.keyboard.press("Meta+r");
    const home = await homes.at(i);
    (await reads.at(listIndex + i)).resolve([entry]);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.getByText("刷新成功", { exact: true }).count(), 0, "主目录尚未返回时不能提示成功");
    if (i === 1) home.reject(new Error("用户目录重试失败"));
    else home.resolve("/home/demo");
    await page.getByText(i === 1 ? "刷新失败，请重试" : "刷新成功", { exact: true }).waitFor();
  }
  assert.equal(homes.calls.length, 3);
  await page.setViewportSize(viewport);
}

export async function checkFleetTable(page, url, engine) {
  const checks = await capture(page, "fleetCheck");
  await page.goto(url + "?fleetCheck");
  await page.getByText(/检查完成：1 台需要处理/).waitFor();
  const table = page.getByRole("table", { name: "Agent 检查结果" });
  const rows = table.locator("tbody tr:not([aria-hidden])");
  assert(await rows.count() < 60, "500 台主机应按视口渲染");
  const box = i => table.getByRole("checkbox", { name: "选择 qa-" + i, exact: true });
  const all = table.getByRole("checkbox", { name: "全选", exact: true });
  assert(await box(2).isChecked(), "需要升级的主机默认选中");
  assert(await box(7).isDisabled());
  await all.click();
  await page.getByText("安装 / 更新（499）", { exact: true }).waitFor();
  await page.getByText("卸载（498）", { exact: true }).waitFor();
  await box(0).click();
  await box(0).focus();
  const tab = engine.name() === "webkit" ? "Alt+Tab" : "Tab";
  for (let i = 1; i <= 36; i++) {
    if (i === 7) continue;
    await page.keyboard.press(tab);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "选择 qa-" + i);
  }
  for (let i = 35; i > 16; i--) {
    await page.keyboard.press("Shift+" + tab);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "选择 qa-" + i);
  }
  const viewport = page.locator("[data-table-viewport]");
  await viewport.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await page.waitForFunction(() => {
    const el = document.querySelector('[aria-label="选择 qa-499"]');
    return el && el.getBoundingClientRect().top < innerHeight;
  });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const last = await box(499).locator("xpath=ancestor::tr").boundingBox();
  const bounds = await viewport.boundingBox();
  assert(last.y + last.height <= bounds.y + bounds.height + 1, "一次滚到底必须完整显示最后一行");
  assert(await box(499).isChecked());
  assert(await rows.count() < 60);
  await box(499).focus();
  await page.keyboard.press(tab);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "重新检查");
  await all.click();
  assert(await box(0).isChecked());
  await all.click();
  await page.getByRole("button", { name: "卸载", disabled: true }).waitFor();
  await page.goto(url + "?fleetCheck&slow");
  for (let i = 0; i < 5; i++) await checks.at(i);
  await page.keyboard.press("Escape");
  await table.waitFor({ state: "detached" });
  for (let i = 0; i < 5; i++) (await checks.at(i)).resolve({ ok: true, binaryState: "installed", items: [] });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(checks.calls.length, 5, "关闭后不再启动队列里的检查");

  await page.goto(url + "?fleetCheck&singleAgent&slow");
  const installed = { ok: true, binaryState: "installed", agentVersion: "0.9", items: [] };
  const retry = page.getByRole("button", { name: "重新检查" });
  const actions = page.getByRole("button", { name: /^(立即处理|卸载)$/ });
  (await checks.at(5)).resolve(installed);
  await actions.last().waitFor();
  assert.equal(await actions.count(), 2);
  await retry.click();
  (await checks.at(6)).reject(new Error("模拟复查失败"));
  await page.getByRole("alert").filter({ hasText: "模拟复查失败" }).waitFor();
  assert.equal(await actions.count(), 0, "复查失败后应隐藏旧报告上的处理与卸载");
  await retry.click();
  (await checks.at(7)).resolve(installed);
  await actions.last().waitFor();
  await page.context().setOffline(true);
  try {
    await retry.click();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(checks.calls.length, 8);
    assert.equal(await actions.count(), 0, "离线暂停的检查也不能保留原操作");
  } finally {
    await page.context().setOffline(false);
  }
  (await checks.at(8)).resolve({ ...installed, agentVersion: "1.0" });
  await page.getByRole("button", { name: "卸载" }).waitFor();
  assert.equal(await actions.count(), 1, "恢复后只能按最新版本提供操作");
  await retry.click();
  const previous = await checks.at(9);
  await page.getByRole("button", { name: "关闭", exact: true }).first().click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await page.getByRole("button", { name: "再次检查" }).click();
  const reopened = await checks.at(10);
  previous.resolve(installed);
  await page.getByText("正在检查 Agent…").waitFor();
  assert.equal(await actions.count(), 0, "关窗前的报告不能启用本次操作");
  await page.locator("#replace-host").evaluate(el => el.click());
  const replaced = await checks.at(11);
  reopened.resolve(installed);
  await page.getByText("正在检查 Agent…").waitFor();
  assert.equal(await actions.count(), 0, "同名主机更换连接后不能使用原连接的报告");
  replaced.resolve({ ...installed, agentVersion: "1.0" });
  await page.getByRole("button", { name: "卸载" }).waitFor();
  assert.equal(await actions.count(), 1);

  const uninstalls = await capture(page, "uninstallTargets");
  const confirm = page.getByRole("alertdialog");
  for (const isFleet of [false, true]) {
    const index = checks.calls.length;
    const writes = uninstalls.calls.length;
    await page.goto(url + "?fleetCheck&singleAgent&slow" + (isFleet ? "&fleetMode" : ""));
    const first = await checks.at(index);
    assert.deepEqual(first.args, ["qa-host", "first"]);
    first.resolve(installed);
    const remove = page.getByRole("button", { name: isFleet ? "卸载（1）" : "卸载", exact: true });
    await remove.click();
    await confirm.waitFor();
    await page.locator("#replace-host").evaluate(el => el.click());
    const fresh = await checks.at(index + 1);
    assert.deepEqual(fresh.args, ["qa-host", "next"]);
    await confirm.waitFor({ state: "detached" });
    await page.getByText("主机连接已变化，请重新确认操作。").waitFor();
    assert.equal(uninstalls.calls.length, writes, "切换连接必须撤销仍在等待的卸载确认");
    fresh.resolve(installed);
    await remove.click();
    await confirm.getByRole("button", { name: "取消" }).click();
    assert.equal(uninstalls.calls.length, writes);
    await remove.click();
    await confirm.getByRole("button", { name: "卸载" }).press("Enter");
    const write = await uninstalls.at(writes);
    assert.deepEqual(write.args, [[{ host: "qa-host", action: "uninstall", connectionId: "next" }], false]);
    write.resolve([{ host: "qa-host", ok: true }]);
    await page.getByRole("dialog").waitFor({ state: "detached" });
    assert.equal(uninstalls.calls.length, writes + 1);
  }
}
