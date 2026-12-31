// 首次使用先运行 bun run playwright install --only-shell chromium webkit。
import assert from "node:assert/strict";
import { checkLargeFiles, checkDiskHits, checkDiskMotion, checkDiskOverlays, checkDiskTree, checkStorageAccess, checkStorageTables } from "./test-disk.mjs";
import { capture } from "./interaction-requests.mjs";
import { checkHostSetup, checkRunLog, checkAlertBatch, checkBackupPreview, checkBackupRows, checkCopyFeedback, checkHostMigration, checkNginxExport, checkSyncSSH } from "./test-data-actions.mjs";
import { checkHistory, checkLocalSampling } from "./test-monitoring.mjs";
import { checkAgentProgress, checkFleetTable, checkRemoteWrites, checkFileRetry, checkAlertFocus, checkAppReads, checkGroupDeletion, checkGroupStatus, checkHostReplacement, checkHostBands, checkHostSwitch, checkLargeRack, checkLazyForms, checkMenuExit, checkProcessDetails, checkRackOrder, checkRailDrop, checkSubscriptions, checkWebhook, checkWriteDialogs } from "./test-workspace.mjs";
import { chromium, webkit } from "playwright";
import { createServer } from "vite";

async function checkFilePreview(page, url) {
  const reads = await capture(page, "readPreview");
  const conversions = await capture(page, "normalizePreview");
  const local = await capture(page, "previewLocalList");
  await page.goto(url + "?files");
  const dialog = page.getByRole("dialog");
  const button = name => dialog.getByRole("button", { name, exact: true });
  const row = path => page.locator('[data-path="' + path + '"]');
  const file = (name, needsNormalize, content = "text " + name) => ({
    name, path: "/demo/" + name, content, encoding: "UTF-8", lineEnding: needsNormalize ? "CRLF" : "LF",
    needsNormalize, size: content.length, revision: "reviewed-" + content,
  });
  const open = async (name, needsNormalize = true) => {
    const next = reads.calls.length;
    await row("/demo/" + name).dblclick();
    const request = await reads.at(next);
    assert.deepEqual(request.args, ["demo.invalid", "/demo/" + name, "qa-files"]);
    request.resolve(file(name, needsNormalize));
    await dialog.getByText("text " + name, { exact: true }).waitFor();
  };
  const close = async () => {
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
  };

  await open("demo.txt");
  await dialog.getByText("UTF-8", { exact: true }).first().waitFor();
  await dialog.getByText("CRLF", { exact: true }).first().waitFor();
  await button("转换为 UTF-8 / LF").focus();
  await page.keyboard.down("Enter");
  await button("转换并保存").waitFor();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  (await local.at(0)).resolve([{ name: "local.png", path: "/local/local.png", isDir: false, size: 10, mode: "-rw-r--r--" }]);
  await row("/local/local.png").waitFor();
  assert.equal(reads.calls.length, 1, "另一侧目录加载完成不应刷新预览或取消确认");
  assert.deepEqual(conversions.calls, [], "按住回车不能跳过文件转换确认");
  await button("转换并保存").dblclick();
  const first = await conversions.at(0);
  assert.deepEqual(conversions.calls, [["demo.invalid", "/demo/demo.txt", "qa-files", "reviewed-text demo.txt"]]);
  await close();
  await open("one.csv", false);
  first.resolve(file("demo.txt", false, "converted demo"));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.match(await dialog.innerText(), /text one\.csv/, "前一个文件的转换结果不能覆盖当前预览");
  await close();

  await open("demo.txt");
  await button("转换为 UTF-8 / LF").click();
  await button("转换并保存").press("Enter");
  const second = await conversions.at(1);
  await close();
  await open("demo.txt");
  assert(await button("转换中").isDisabled(), "重开同一文件不能再次转换");
  assert(await button("刷新").isDisabled());
  second.reject(new Error("模拟转换超时"));
  const verify = await reads.at(4);
  assert.deepEqual(verify.args, first.args.slice(0, 3));
  verify.resolve(file("demo.txt", false, "already converted"));
  await dialog.getByText("already converted").waitFor();
  assert.equal(await button("转换为 UTF-8 / LF").count(), 0);
  assert.equal(conversions.calls.length, 2, "结果不明时只回读文件");
  await button("刷新").click();
  (await reads.at(5)).reject(new Error("模拟读取失败"));
  await dialog.getByText("读取失败: 模拟读取失败", { exact: true }).waitFor();
  assert.doesNotMatch(await dialog.innerText(), /already converted/);
  await button("刷新").click();
  (await reads.at(6)).resolve(file("demo.txt", true, "refreshed"));
  await dialog.getByText("refreshed").waitFor();
  await button("转换为 UTF-8 / LF").click();
  await button("转换并保存").click();
  (await conversions.at(2)).reject(new Error("备份失败"));
  await dialog.getByText("转换失败: 备份失败", { exact: true }).waitFor();
  await button("转换并保存").click();
  (await conversions.at(3)).resolve(file("demo.txt", false, "converted"));
  await dialog.getByText("converted", { exact: true }).waitFor();
  assert.equal(await button("转换并保存").count(), 0);
  await close();
  await row("/local/local.png").dblclick();
  await dialog.getByText("2 × 3", { exact: true }).waitFor();
  await close();

  await open("demo.txt");
  await button("转换为 UTF-8 / LF").click();
  await button("转换并保存").click();
  (await conversions.at(4)).reject(new Error("文件已变化，请重新预览"));
  await dialog.getByText(/请重新预览/).waitFor();
  assert(await button("转换为 UTF-8 / LF").isDisabled(), "源内容变化后需先刷新，不能再次提交过期版本");
  await button("刷新").click();
  (await reads.at(8)).resolve(file("demo.txt", true, "new contents"));
  await dialog.getByText("new contents", { exact: true }).waitFor();
  await button("转换为 UTF-8 / LF").click();
  assert.equal(conversions.calls.length, 5, "新内容必须重新确认");
  await button("转换并保存").click();
  const saved = await conversions.at(5);
  assert.equal(saved.args.at(-1), "reviewed-new contents");
  saved.resolve(file("demo.txt", false, "done"));
  await dialog.getByText("done", { exact: true }).waitFor();
  await close();

  const text = Array.from({ length: 5000 }, (_, i) => "line " + i + ["\r", "\r\n", "\n"][i % 3]).join("");
  await row("/demo/demo.txt").dblclick();
  (await reads.at(9)).resolve(file("demo.txt", false, text));
  await dialog.getByText("line 0", { exact: true }).waitFor();
  const lines = dialog.locator("pre .ng-line");
  assert(await lines.count() < 100, "长文件首屏只挂载可见行和缓冲行");
  assert.deepEqual(await lines.evaluateAll(rows => rows.slice(0, 4).map(row => row.textContent)), ["line 0", "line 1", "line 2", "line 3"]);
  const content = dialog.locator('pre[aria-label="文件内容"]:focus');
  for (let i = 0; i < 10 && !await content.count(); i++) await page.keyboard.press("Tab");
  assert.equal(await content.count(), 1, "键盘可进入虚拟文本预览");
  await page.keyboard.press("PageDown");
  await page.waitForFunction(() => document.activeElement?.scrollTop > 100);
  await content.press("Control+End");
  await content.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await dialog.getByText("line 4999", { exact: true }).waitFor();
  assert.equal(await lines.last().textContent(), "", "保留末尾空行");
  for (const needsNormalize of [true, false]) {
    const next = reads.calls.length;
    await button("刷新").click();
    (await reads.at(next)).resolve({ ...file("demo.txt", needsNormalize), isTruncated: true, revision: "" });
    await dialog.getByText("文件超过 512 KiB，仅预览前 512 KiB，不能转换。").waitFor();
    assert(await button("转换为 UTF-8 / LF").isDisabled(), "截断的文件禁止转换");
    assert.equal(conversions.calls.length, 6);
  }
  await close();
  await page.waitForFunction(() => document.activeElement?.closest('section[tabindex="0"]')?.querySelector('[data-path="/demo/demo.txt"]'));
}

async function checkDirectories(page, url) {
  const reads = await capture(page, "readDirectory");
  await page.goto(url + "?files&folders");
  const folder = (name, base = "/demo") => ({ name, path: base + "/" + name, isDir: true, mode: "drwxr-xr-x", size: 0 });
  const file = { name: "original.txt", path: "/demo/original.txt", isDir: false, mode: "-rw-r--r--", size: 20 };
  const row = page.locator('[data-path="/demo/original.txt"]');
  const segment = name => page.getByRole("button", { name, exact: true }).last();
  const menu = name => page.getByRole("menuitem", { name, exact: true });
  const root = await reads.at(0);
  assert.deepEqual(root.args, ["demo.invalid", "/demo", "qa-files"]);
  root.resolve([folder("locked"), file]);
  await row.getByText("-rw-r--r--", { exact: true }).waitFor();
  await page.locator('[data-path="/demo/locked"]').getByText("drwxr-xr-x", { exact: true }).waitFor();
  await page.locator('[data-path="/demo/locked"]').dblclick();
  const failed = await reads.at(1);
  assert.deepEqual(failed.args, ["demo.invalid", "/demo/locked", "qa-files"]);
  failed.reject(new Error("目录无权访问"));
  await page.getByText("目录无权访问").waitFor();
  assert.equal(await row.count(), 0, "读取失败时不能继续操作原目录的旧行");
  await segment("操作").click();
  for (const name of ["创建文件", "删除", "传到对面"]) assert(await menu(name).isDisabled());
  await menu("刷新").click();
  const retry = await reads.at(2);
  assert.deepEqual(retry.args, failed.args);
  retry.resolve([folder("child", "/demo/locked")]);
  await page.locator('[data-path="/demo/locked/child"]').waitFor();
  await segment("后退").click();
  const back = await reads.at(3);
  assert.deepEqual(back.args, root.args);
  back.reject(new Error("connection lost"));
  const reconnect = await reads.at(4);
  assert.deepEqual(reconnect.args, root.args);
  reconnect.resolve([file]);
  await row.waitFor();
  await segment("前进").click();
  const previous = await reads.at(5);
  assert.deepEqual(previous.args, failed.args);
  await segment("locked").waitFor();
  assert.equal(await row.count(), 0, "换目录尚未完成时不显示旧行");
  await segment("根目录").click();
  const last = await reads.at(6);
  assert.deepEqual(last.args, ["demo.invalid", "/", "qa-files"]);
  last.resolve([folder("latest", "")]);
  await page.locator('[data-path="/latest"]').waitFor();
  previous.resolve([folder("late", "/demo/locked")]);
  await page.waitForTimeout(80);
  assert.equal(await page.locator('[data-path="/demo/locked/late"]').count(), 0);
  const latest = page.locator('[data-path="/latest"]');
  assert.equal(await latest.count(), 1);
  await latest.dblclick();
  const denied = await reads.at(7);
  assert.deepEqual(denied.args, ["demo.invalid", "/latest", "qa-files"]);
  denied.reject(new Error("无法打开 latest"));
  await page.getByText("无法打开 latest").waitFor();
  await segment("根目录").click();
  (await reads.at(8)).resolve([folder("latest", "")]);
  await latest.waitFor();
  await segment("后退").click();
  const original = await reads.at(9);
  assert.deepEqual(original.args, root.args, "读取失败后点面包屑返回，后退仍可回到上个有效目录");
  original.resolve([file]);
  await row.waitFor();

  await page.goto(url + "?files&folders");
  (await reads.at(10)).resolve([file]);
  await row.waitFor();
  await segment("操作").click();
  await menu("刷新").click();
  const reload = await reads.at(11);
  assert.deepEqual(reload.args, root.args, "首次打开后刷新，应重读当前目录，不再次解析用户根目录");
  reload.resolve([file]);
  await segment("操作").click();
  await menu("刷新").click();
  const deniedRefresh = await reads.at(12);
  deniedRefresh.reject(new Error("刷新目录失败"));
  await page.getByText("刷新目录失败").waitFor();
  assert.equal(await row.count(), 0, "刷新失败不能沿用缓存中的可操作行");

  const creates = await capture(page, "createEntry");
  const dialog = page.getByRole("dialog");
  for (const kind of ["文件", "目录"]) {
    const read = reads.calls.length;
    const write = creates.calls.length;
    await page.goto(url + "?files&folders");
    (await reads.at(read)).resolve([file]);
    await row.click({ button: "right" });
    await menu("创建" + kind).click();
    const input = dialog.getByRole("textbox");
    await input.fill("sample");
    await input.press("Enter");
    const first = await creates.at(write);
    assert.deepEqual(first.args, [kind, "demo.invalid", ["/demo/sample"]]);
    first.reject(new Error("创建超时"));
    let check = await reads.at(read + 1);
    assert.deepEqual(check.args, root.args);
    if (kind === "目录") {
      check.reject(new Error("目录核对失败"));
      await dialog.getByText(/目录核对失败/).waitFor();
      await input.press("Enter");
      check = await reads.at(read + 2);
      assert.deepEqual(check.args, root.args);
    }
    assert.equal(creates.calls.length, write + 1);
    const existing = { ...file, name: "sample", path: "/demo/sample", isDir: kind === "目录" };
    check.resolve([file, existing]);
    await dialog.getByText(/已存在.*核对/).waitFor();
    await dialog.getByRole("button", { name: "创建", exact: true }).click();
    await dialog.getByText(/已存在.*核对/).waitFor();
    assert.equal(creates.calls.length, write + 1, "回执丢失后同名文件或目录已存在，不能重复创建");
    await input.fill("other");
    await input.press("Enter");
    const second = await creates.at(write + 1);
    assert.deepEqual(second.args, [kind, "demo.invalid", ["/demo/other"]]);
    const refresh = reads.calls.length;
    second.resolve();
    (await reads.at(refresh)).resolve([file, existing]);
    await dialog.waitFor({ state: "detached" });
  }
}

async function checkWindowsPaths(page, url) {
  const homes = await capture(page, "readRemoteHome");
  await page.goto(url + "?files&windowsPaths&platform=Win32");
  const segment = name => page.getByRole("button", { name, exact: true }).first();
  const at = path => page.waitForFunction(path => document.documentElement.dataset.localPath === path, path);
  const file = page.getByText("demo.csv", { exact: true });
  const folder = page.getByText("MyDocuments", { exact: true });
  const transfer = await page.evaluateHandle(() => new DataTransfer());
  await file.dispatchEvent("dragstart", { dataTransfer: transfer });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await folder.dispatchEvent("dragover", { dataTransfer: transfer });
  await page.getByText("放到「MyDocuments」", { exact: true }).waitFor();
  await file.dispatchEvent("dragend", { dataTransfer: transfer });
  await transfer.dispose();
  await page.getByText("MyDocuments", { exact: true }).dblclick();
  await at("C:\\Users\\Tester\\MyDocuments");
  await segment("C:").waitFor();
  await segment("Users").click();
  await at("C:\\Users");
  await segment("根目录").click();
  await at("C:\\");
  await segment("用户根目录").click();
  await at("C:\\Users\\Tester");
  await segment("Tester").click();
  const input = page.getByRole("textbox", { name: "本地路径" });
  await input.fill("D:/work/demo");
  await input.press("Enter");
  await at("D:\\work\\demo");
  await segment("work").click();
  await at("D:\\work");
  await segment("根目录").click();
  await at("D:\\");
  await segment("D:").click();
  await input.fill("\\\\server\\share\\team\\demo");
  await input.press("Enter");
  await segment("team").click();
  await at("\\\\server\\share\\team");
  await segment("根目录").click();
  await at("\\\\server\\share\\");
  await segment("后退").click();
  await at("\\\\server\\share\\team");
  await segment("demo\\literal").click();
  await page.waitForFunction(() => document.documentElement.dataset.remotePath === "/remote/demo\\literal");
  await at("\\\\server\\share\\team");

  await page.goto(url + "?files&windowsPaths&platform=Win32&jump");
  const remote = name => page.getByRole("button", { name, exact: true }).last();
  const remoteAt = path => page.waitForFunction(path => document.documentElement.dataset.remotePath === path, path);
  const home = remote("用户根目录");
  await page.locator('[data-path="/logs/demo/demo.csv"]').waitFor();
  assert(await home.isDisabled(), "直达目录不必等待用户根目录查询");
  const lookup = await homes.at(0);
  assert.deepEqual(lookup.args, ["demo.invalid", "qa-files"]);
  lookup.reject(new Error("用户目录暂不可用"));
  await page.getByText(/用户目录暂不可用/).waitFor();
  await remote("操作").click();
  await page.getByRole("menuitem", { name: "刷新", exact: true }).click();
  (await homes.at(1)).resolve("/home/tester");
  await remoteAt("/logs/demo");
  await home.click();
  await remoteAt("/home/tester");
  await remote("后退").click();
  await remoteAt("/logs/demo");
  await remote("后退").click();
  await remoteAt("/logs");
  await remote("前进").click();
  await remoteAt("/logs/demo");
  assert.equal(homes.calls.length, 2);
}

async function checkTransferTarget(page, url) {
  const checks = await capture(page, "checkFileConflicts");
  const downloads = await capture(page, "downloadFiles");
  await page.goto(url + "?files&conflicts");
  const transfer = async index => {
    await page.locator('[data-path="/demo/one.csv"]').click({ button: "right" });
    await page.getByRole("menuitem", { name: "传到对面" }).click();
    return checks.at(index);
  };
  const old = await transfer(0);
  assert.deepEqual(old.args, ["/local", ["/demo/one.csv"]]);
  await page.getByRole("button", { name: "根目录", exact: true }).first().click();
  await page.getByRole("button", { name: "local", exact: true }).waitFor({ state: "detached" });
  await page.getByText("正在检查同名文件…").waitFor({ state: "hidden" });
  // 上一目录未返回的检查不能锁住当前目录，也不能在迟到后开始传输。
  const latest = await transfer(1);
  assert.deepEqual(latest.args, ["/", ["/demo/one.csv"]]);
  old.resolve([]);
  await page.evaluate(() => new Promise(requestAnimationFrame));
  assert.equal(downloads.calls.length, 0, "目标已切换，不向旧目录写文件");
  const reviewed = [{ name: "one.csv", revision: "size:1" }];
  latest.resolve(reviewed);
  await page.getByRole("button", { name: "保留副本" }).click();
  const saved = await downloads.at(0);
  assert.deepEqual(saved.args, ["demo.invalid", ["/demo/one.csv"], "/", "rename", [], "qa-files"]);
  saved.resolve();
  await page.locator("[data-sonner-toast]").getByText("已下载", { exact: true }).waitFor();
  assert.equal(downloads.calls.length, 1);

  (await transfer(2)).resolve(reviewed);
  await page.getByRole("button", { name: "覆盖", exact: true }).click();
  const replace = await downloads.at(1);
  assert.deepEqual(replace.args, ["demo.invalid", ["/demo/one.csv"], "/", "overwrite", reviewed, "qa-files"]);
  replace.resolve();
  await page.locator("[data-sonner-toast]").getByText("已下载", { exact: true }).waitFor();
}

async function checkSftp(page, url) {
  const writes = await capture(page, "sftpWrite");
  await page.goto(url + "?files");
  const dialog = page.getByRole("dialog");
  const button = name => dialog.getByRole("button", { name, exact: true });
  const open = async action => {
    await page.getByText("demo.txt", { exact: true }).click({ button: "right" });
    await page.getByRole("menuitem", { name: action, exact: true }).click();
    await dialog.waitFor();
  };
  await open("删除");
  await button("删除").dblclick();
  assert.deepEqual(writes.calls, [], "双击不能跳过第二次确认");
  await button("取消").press("Enter");
  assert(await button("删除").isVisible(), "取消应回到第一次确认");
  await button("删除").focus();
  await page.keyboard.down("Enter");
  await button("确认删除").waitFor();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  assert(await button("确认删除").isEnabled(), "按住回车不能跳过二次确认");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(writes.calls, []);

  await open("删除");
  await button("删除").press("Enter");
  await button("确认删除").press("Enter");
  await button("正在删除").waitFor();
  await page.keyboard.press("Enter");
  const deletion = await writes.at(0);
  assert.deepEqual(writes.calls, [["删除", "demo.invalid", ["/demo/demo.txt"]]]);
  deletion.reject(new Error("模拟删除失败"));
  await dialog.getByText(/模拟删除失败/).waitFor();
  await button("确认删除").click();
  await button("正在删除").waitFor();
  const retry = await writes.at(1);
  assert.deepEqual(writes.calls, [deletion.args, deletion.args]);
  retry.resolve();
  await dialog.waitFor({ state: "detached" });

  for (const kind of ["文件", "目录"]) {
    const start = writes.calls.length;
    await open("创建" + kind);
    const name = dialog.getByRole("textbox");
    await name.fill("bad/name");
    await name.press("Enter");
    await dialog.getByText("名称里不能包含 /").waitFor();
    await name.fill("test");
    const create = button("创建");
    await name.press("Enter");
    await dialog.getByRole("button", { name: /^创建/ }).evaluate(el => el.click());
    assert(await button("取消").isDisabled(), "正在创建时不能关闭并重复提交");
    await page.keyboard.press("Escape");
    assert(await dialog.isVisible());
    const request = await writes.at(start);
    assert.deepEqual(writes.calls.slice(start), [[kind, "demo.invalid", ["/demo/test"]]]);
    request.reject(new Error("写入失败"));
    await dialog.getByText("写入失败").waitFor();
    assert.equal(await name.inputValue(), "test");
    await create.click();
    await button("创建中").waitFor();
    const retry = await writes.at(start + 1);
    assert.deepEqual(writes.calls.slice(start), [request.args, request.args]);
    retry.resolve();
    await dialog.waitFor({ state: "detached" });
  }

  const actions = page.getByRole("button", { name: "操作", exact: true }).last();
  await actions.click();
  await page.getByRole("menuitem", { name: "全选" }).click();
  const filter = page.getByPlaceholder("筛选").last();
  await filter.fill("csv");
  const csv = page.locator('[data-path="/demo/one.csv"]');
  const paths = await csv.evaluate(row => {
    const dataTransfer = new DataTransfer();
    row.dispatchEvent(new DragEvent("dragstart", { dataTransfer, bubbles: true }));
    row.dispatchEvent(new DragEvent("dragend", { dataTransfer, bubbles: true }));
    return dataTransfer.getData("text/plain");
  });
  assert.equal(paths, "/demo/one.csv", "过滤后拖放不能包含已经隐藏的文件");
  const next = writes.calls.length;
  await csv.click({ button: "right" });
  await page.getByRole("menuitem", { name: "传到对面" }).click();
  const download = await writes.at(next);
  assert.deepEqual(download.args, ["下载", "demo.invalid", ["/demo/one.csv"]]);
  const progress = page.getByText("正在下载…", { exact: true });
  await progress.waitFor();
  assert((await progress.boundingBox()).y > page.viewportSize().height / 2, "传输进度仍留在底部");
  download.resolve();
  await page.locator("[data-sonner-toast]").getByText("已下载", { exact: true }).waitFor();
  await progress.waitFor({ state: "detached" });
  await filter.fill("");
  await csv.click({ button: "right" });
  await page.getByRole("menuitem", { name: "删除", exact: true }).click();
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /one\.csv/);
  assert.doesNotMatch(await dialog.innerText(), /demo\.txt/, "清空筛选不能恢复已排除的选中项");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });

  const failure = page.getByText("模拟下载失败", { exact: true });
  for (let index = 0; index < 2; index++) {
    await csv.click({ button: "right" });
    await page.getByRole("menuitem", { name: "传到对面" }).click();
    const failed = await writes.at(next + 1 + index);
    await progress.waitFor();
    assert(!(await failure.isVisible()));
    failed.reject(new Error("模拟下载失败"));
    await failure.waitFor();
    assert((await failure.boundingBox()).y < page.viewportSize().height / 2);
  }
  await page.waitForTimeout(2600);
  assert(await failure.isVisible(), "同样的错误应保留到手动关闭或下一次操作");
  await page.getByRole("button", { name: "关闭提示" }).click();
  await failure.waitFor({ state: "detached" });

  const segment = name => page.getByRole("button", { name, exact: true });
  const path = page.getByRole("textbox", { name: "远程路径" });
  await segment("demo").click();
  await path.fill("/logs");
  await path.press("Enter");
  await segment("logs").waitFor();
  await segment("logs").press("Enter");
  assert(await path.evaluate(el => el === document.activeElement && el.selectionStart === 0 && el.selectionEnd === el.value.length));
  await path.fill("/discarded");
  await path.press("Escape");
  await segment("logs").waitFor();
  await segment("logs").press("Space");
  await path.fill("/logs/next");
  await path.press("Tab");
  await segment("next").waitFor();
  await segment("logs").press("Enter");
  await segment("next").waitFor({ state: "detached" });
  await segment("logs").waitFor();
}

async function checkFeedback(page) {
  const button = name => page.getByRole("button", { name, exact: true });
  const close = page.getByLabel("关闭提示");
  for (const action of ["复制", "警告", "报错"]) {
    await button(action).click();
    await close.waitFor();
    await button("修改分组").click();
    const input = page.getByLabel("分组名称");
    await input.fill("未保存的名称");
    await close.click();
    await close.waitFor({ state: "detached" });
    assert.equal(await input.count(), 1, "关闭提示不能把分组设置一起关掉");
    assert.equal(await input.inputValue(), "未保存的名称");
    await page.keyboard.press("Escape");
    await input.waitFor({ state: "detached" });
  }

  await button("复制").click();
  const success = page.getByText("复制成功", { exact: true });
  await success.waitFor();
  await page.waitForTimeout(1450);
  await success.hover();
  await page.waitForTimeout(1750);
  assert(await success.isVisible(), "悬停期间保留提示");
  await page.mouse.move(50, 480);
  await page.waitForTimeout(2400);
  assert(await success.isVisible(), "移开后重新计满三秒");
  await success.waitFor({ state: "detached", timeout: 2000 });

  await button("复制").click();
  await close.click();
  await button("复制").click();
  await page.waitForTimeout(480);
  assert(await success.isVisible(), "上一次退场不能移除新操作的提示");
  await button("警告").click();
  await button("报错").click();
  const failure = page.getByText("复制失败", { exact: true });
  await failure.waitFor();
  assert.equal(await close.count(), 1);
  await page.waitForTimeout(3200);
  assert(await failure.isVisible(), "错误不受成功提示计时器影响");
  await close.click();
  await failure.waitFor({ state: "detached" });
  await close.waitFor({ state: "detached" });
  const next = button("资源详情");
  for (const isKeyboard of [false, true]) {
    if (isKeyboard) {
      await button("报错").click();
      await close.press("Enter");
      await close.waitFor({ state: "detached" });
    }
    await next.focus();
    await page.locator("[data-sonner-toast]").waitFor({ state: "detached" });
    assert(await next.evaluate(el => el === document.activeElement), "提示退场不能把焦点抢回旧按钮");
  }
}

async function checkCalendar(page, url, engine) {
  await page.goto(url + "?calendar");
  const trigger = page.locator("main button[aria-haspopup=dialog]");
  const day = n => page.getByRole("button", { name: "2026-12-" + n, exact: true });
  const chosen = page.locator('td[aria-selected="true"] button');
  await trigger.press("Enter");
  const popup = page.getByRole("dialog");
  await popup.waitFor();
  assert(await popup.evaluate(el => el.contains(document.activeElement)), "键盘打开日历后焦点应进入浮层");
  await page.keyboard.press("Escape");
  await popup.waitFor({ state: "detached" });
  assert(await trigger.evaluate(el => document.activeElement === el));
  await trigger.click();
  await day(12).click();
  assert.deepEqual(await chosen.allTextContents(), ["12", "13", "14", "15", "16", "17", "18", "19", "20"]);
  for (const n of [12, 20]) assert.equal(await day(n).evaluate(el => getComputedStyle(el).fontWeight), "600");
  assert.equal(await page.getByRole("button", { name: "2026-12-12 11:13" }).getAttribute("aria-pressed"), "true");
  await page.getByRole("button", { name: "确定", exact: true }).click();
  assert.match(await trigger.innerText(), /12-12 11:13.*12-20 22:18/);
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await trigger.click();
  await day(23).click();
  assert.deepEqual(await chosen.allTextContents(), ["20", "21", "22", "23"]);
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  assert.match(await trigger.innerText(), /12-12 11:13.*12-20 22:18/);

  await trigger.click();
  const hours = popup.getByRole("radiogroup", { name: "小时" });
  const minutes = popup.getByRole("radiogroup", { name: "分钟" });
  const tab = engine.name() === "webkit" ? "Alt+Tab" : "Tab";
  for (const column of [hours, minutes]) {
    await column.waitFor();
    assert.equal(await column.locator('[role="radio"][tabindex="0"]').count(), 1, "每列只留一个 Tab 停靠点");
  }
  await hours.getByRole("radio", { name: "11", checked: true }).press("ArrowDown");
  await hours.getByRole("radio", { name: "12", checked: true }).waitFor();
  await page.keyboard.press(tab);
  assert(await minutes.getByRole("radio", { name: "13" }).evaluate(el => el === document.activeElement));
  await page.keyboard.press("ArrowUp");
  await popup.getByRole("button", { name: "2026-12-12 12:12", pressed: true }).waitFor();
  await page.keyboard.press("Escape");
  await popup.waitFor({ state: "detached" });
  assert.match(await trigger.innerText(), /12-12 11:13.*12-20 22:18/);
  await trigger.click();
  await popup.getByRole("button", { name: "2026-12-20 22:18" }).click();
  await minutes.getByRole("radio", { name: "18", checked: true }).press("ArrowDown");
  await popup.getByRole("button", { name: "2026-12-20 22:19", pressed: true }).waitFor();
  await popup.getByRole("button", { name: "确定", exact: true }).click();
  await popup.waitFor({ state: "detached" });
  assert.match(await trigger.innerText(), /12-12 11:13.*12-20 22:19/);

  await trigger.click();
  await day(31).click();
  await popup.getByRole("button", { name: "2026-12-20 22:19" }).click();
  await popup.getByRole("button", { name: "下个月", exact: true }).click();
  await popup.getByRole("button", { name: "2027-01-01", exact: true }).click();
  await popup.getByRole("button", { name: "确定", exact: true }).click();
  await popup.waitFor({ state: "detached" });
  assert.match(await trigger.innerText(), /12-31 11:13.*01-01 22:19/);
  await trigger.click();
  await popup.getByRole("button", { name: "下一年", exact: true }).click();
  for (let i = 0; i < 2; i++) await popup.getByRole("button", { name: "下个月", exact: true }).click();
  await popup.getByRole("button", { name: "2028-02-29", exact: true }).click();
  await popup.getByRole("button", { name: "2028-02-29 11:13", pressed: true }).waitFor();
  await page.keyboard.press("Escape");
  await popup.waitFor({ state: "detached" });
  assert.match(await trigger.innerText(), /12-31 11:13.*01-01 22:19/);
}

async function checkFields(page, url) {
  await page.goto(url + "?fields");
  const number = page.getByRole("spinbutton");
  await number.fill("70");
  await number.press("ArrowUp");
  assert.equal(await number.inputValue(), "71");
  await number.fill("84");
  await page.getByRole("button", { name: "减少" }).click();
  assert.equal(await number.inputValue(), "83");
  await number.fill("98");
  await page.getByRole("button", { name: "增加" }).click();
  assert.equal(await number.inputValue(), "99");
  assert(await page.getByRole("button", { name: "增加" }).isDisabled());
  await number.fill("65");
  await number.press("Enter");
  await number.blur();
  assert.equal(await page.locator("output").innerText(), "71,83,99,65", "步进和回车不能重复触发失焦提交");

  const paths = [];
  await page.exposeFunction("navDisk", path => paths.push(path));
  await page.goto(url + "?mounts");
  const mount = page.getByLabel("挂载点", { exact: true });
  await mount.press("Enter");
  await page.locator('[role="option"]:focus').waitFor();
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  await page.getByRole("listbox").waitFor({ state: "detached" });
  await mount.press("Backspace");
  await mount.blur();
  assert.deepEqual(paths, [], "操作挂载点不能退回父目录");
  await page.keyboard.press("Backspace");
  await page.evaluate(() => new Promise(requestAnimationFrame));
  assert.deepEqual(paths, ["/"]);
}

async function clickAtCenter(page, target) {
  const { x, y, width, height } = await target.boundingBox();
  await page.mouse.click(x + width / 2, y + height / 2);
}

async function checkSelect(page, url, engine) {
  await page.goto(url + "?select");
  const trigger = page.getByRole("combobox");
  const list = page.getByRole("listbox");
  const next = page.getByRole("button", { name: /下一个/ });
  const prev = page.getByRole("button", { name: "上一个" });
  const tab = engine === webkit ? "Alt+Tab" : "Tab";
  for (const [key, target] of [[tab, next], ["Shift+" + tab, prev]]) {
    await trigger.press("Enter");
    await list.waitFor();
    await page.keyboard.press(key);
    await list.waitFor({ state: "detached" });
    assert(await target.evaluate(el => el === document.activeElement), "离开选项后应继续按页面顺序移焦");
  }
  await trigger.click();
  await list.waitFor();
  await clickAtCenter(page, next);
  await list.waitFor({ state: "detached" });
  assert.equal(await next.innerText(), "下一个 1", "普通下拉外点只需单击一次");
  await trigger.press("Enter");
  await page.getByRole("option", { name: "开发", exact: true }).click();
  await clickAtCenter(page, next);
  await page.waitForFunction(() => !document.querySelector('[data-slot="select-item"]'));
  assert.equal(await next.innerText(), "下一个 2", "选择后立刻点击相邻按钮应只执行一次");
  assert(await trigger.evaluate(el => el !== document.activeElement), "退场结束不能从相邻控件抢回焦点");
  for (const [key, label] of [["ArrowDown", "测试"], ["Home", "未分组"], ["End", "测试"]]) {
    await trigger.press("Enter");
    await list.waitFor();
    await page.keyboard.press(key);
    await page.locator('[role=option]:focus').filter({ hasText: label }).waitFor();
    await page.keyboard.press("Enter");
    await list.waitFor({ state: "detached" });
    assert.equal(await trigger.innerText(), label);
  }
  await trigger.click();
  await page.getByRole("option", { name: "开发" }).click();
  await trigger.click();
  await page.locator('[role=option][aria-selected=true]:focus').filter({ hasText: "开发" }).waitFor();
  await page.keyboard.press("Escape");
  await list.waitFor({ state: "detached" });
  await trigger.press("ArrowUp");
  await list.waitFor();
  await page.keyboard.press("Escape");
  await list.waitFor({ state: "detached" });
  await trigger.evaluate(el => { if (document.activeElement !== el) throw new Error("Esc 应回焦选择器"); });
  for (const motion of ["no-preference", "reduce"]) {
    await page.emulateMedia({ reducedMotion: motion });
    for (const method of ["键盘", "鼠标"]) {
      await trigger.press("Enter");
      await page.locator('[role="option"]:focus').waitFor();
      if (method === "键盘") await page.keyboard.press("Enter");
      else await page.getByRole("option", { name: "测试", exact: true }).click();
      await page.keyboard.press(tab);
      assert(await next.evaluate(el => el === document.activeElement), method + "确认后按 Tab 应立即进入下一项");
      await page.waitForFunction(() => !document.querySelector('[data-slot="select-item"]'));
      assert(await next.evaluate(el => el === document.activeElement), "下拉退场后不能抢回焦点");
    }
  }
  await page.emulateMedia({ reducedMotion: "no-preference" });
}

async function checkOverlays(page) {
  const trigger = page.getByRole("button", { name: "资源详情" });
  const host = page.getByRole("button", { name: "主机", exact: true });
  for (const role of ["dialog", "menu"]) {
    if (role === "dialog") await trigger.click();
    else await host.click({ button: "right" });
    const layer = page.getByRole(role);
    await layer.waitFor();
    if (role === "dialog") {
      assert.equal(await layer.count(), 1);
      assert.equal(await layer.getAttribute("aria-label"), "资源详情");
      assert(await layer.evaluate(el => el === document.activeElement));
    }
    const handle = await layer.elementHandle();
    await page.keyboard.press("Escape");
    await page.waitForFunction(el => !el.isConnected || el.inert, handle);
    assert(await handle.evaluate(el => el.isConnected && el.inert), "退场时保留画面并停止交互");
    await page.waitForFunction(el => !el.isConnected, handle);
    if (role === "dialog") assert(await trigger.evaluate(el => el === document.activeElement));
    await handle.dispose();
  }
  await trigger.click();
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Shift+Tab");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  assert(await trigger.evaluate(el => el === document.activeElement));
  await trigger.click();
  await page.getByRole("dialog").waitFor();
  await page.getByRole("main").click({ position: { x: 12, y: 12 } });
  await page.getByRole("dialog").waitFor({ state: "detached" });
}

async function checkJava(page, url) {
  const writes = await capture(page, "saveSubscription");
  await page.goto(url + "?java");
  const save = page.getByRole("button", { name: "确认订阅" });
  const minimum = page.getByRole("spinbutton", { name: "最低运行实例数" });
  const grace = page.getByRole("spinbutton", { name: "告警宽限时间" });
  await page.getByText(/Agent 匹配到 1 个实例/).waitFor();
  for (const [field, invalid, valid] of [[minimum, ["", "0", "1.5", "10001"], "10000"], [grace, ["", "-1", "86401"], "86400"]]) {
    for (const text of invalid) {
      await field.fill(text);
      await field.blur();
      assert.equal(await field.inputValue(), text);
      assert(await save.isDisabled(), "非法数值不能保存");
      assert.equal(await field.getAttribute("aria-invalid"), "true");
    }
    await field.fill(valid);
    assert(await field.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "最大值应完整可见");
  }
  await grace.fill("1");
  await grace.press("ArrowDown");
  assert.equal(await grace.inputValue(), "0");
  assert.deepEqual(await minimum.evaluate(el => Object.fromEntries(new FormData(el.form))), {
    "rule.minimum": "10000", "rule.grace": "0",
  });
  await minimum.press("Enter");
  await page.getByRole("button", { name: "保存中…" }).waitFor();
  assert.equal(await page.getByRole("dialog").getAttribute("aria-busy"), "true");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  assert(await page.getByRole("dialog").isVisible());
  assert(await minimum.isDisabled() && await grace.isDisabled(), "保存期间不能再修改实例数或宽限期");
  for (const checkbox of await page.getByRole("dialog").getByRole("checkbox").all()) assert(await checkbox.isDisabled());
  const saveRequest = await writes.at(0);
  assert.equal(writes.calls.length, 1);
  const [rules] = saveRequest.args;
  assert.equal(rules[0].minimum, 10000);
  assert.equal(rules[0].grace, 0);
  saveRequest.reject(new Error("模拟订阅保存失败"));
  await page.getByText(/模拟订阅保存失败/).waitFor();
  assert(await minimum.isEnabled() && await grace.isEnabled());
  await minimum.fill("2");
  await minimum.press("Enter");
  const retry = await writes.at(1);
  assert.equal(retry.args[0][0].minimum, 2);
  retry.resolve();
  await page.getByText("已订阅", { exact: true }).waitFor();
}

async function checkDetail(page, url, engine) {
  await page.setViewportSize({ width: 1480, height: 720 });
  await page.goto(url + "?ops=local&largeDetail");
  await page.getByText("demo app", { exact: true }).dblclick();
  await page.getByText("demo-worker", { exact: true }).dblclick();
  const detail = page.getByRole("dialog", { name: "demo-worker" });
  await detail.waitFor();
  for (const width of [1480, 970]) {
    await page.setViewportSize({ width, height: 560 });
    const size = await detail.evaluate(el => [el.offsetWidth, el.offsetHeight, getComputedStyle(el).borderTopWidth]);
    assert.deepEqual(size, [Math.min(1280, width - 64), 512, "4px"]);
    await detail.getByText("打开的文件与 socket").scrollIntoViewIfNeeded();
    assert(await detail.getByRole("button", { name: "关闭" }).isVisible());
  }
  for (const [index, name] of ["file-499", "thread-99"].entries()) {
    const table = detail.getByRole("table").nth(index);
    await table.getByText(index ? "thread-0" : "file-0", { exact: true }).waitFor();
    assert(await table.locator("tbody tr").count() < 48, "资源和线程只挂载可见行及其邻行");
    await table.evaluate(el => { el.parentElement.scrollTop = el.parentElement.scrollHeight; });
    await table.getByText(name, { exact: true }).waitFor();
    assert(await table.locator("tbody tr").count() < 48);
    await table.evaluate(el => { el.parentElement.scrollTop = 0; });
    await table.getByText(index ? "thread-0" : "file-0", { exact: true }).waitFor();
  }
  await page.keyboard.press("Escape");
  await detail.waitFor({ state: "detached" });

  for (const size of [48, 49]) {
    await page.goto(url + "?ops=local&largeDetail=" + size);
    await page.getByText("demo app", { exact: true }).dblclick();
    await page.getByText("demo-worker", { exact: true }).dblclick();
    for (const [index, prefix] of ["file-", "thread-"].entries()) {
      const table = detail.getByRole("table").nth(index);
      await table.getByText(prefix + "0", { exact: true }).waitFor();
      const mounted = await table.locator("tbody tr:not([aria-hidden])").count();
      if (size === 48) assert.equal(mounted, size);
      else assert(mounted < size, "超过 48 行时应按可见范围挂载");
      await table.evaluate(el => { el.parentElement.scrollTop = el.parentElement.scrollHeight; });
      await table.getByText(prefix + (size - 1), { exact: true }).waitFor();
    }
  }

  const tab = engine.name() === "webkit" ? "Alt+Tab" : "Tab";
  const viewport = page.locator("[data-table-viewport]").last();
  await page.goto(url + "?ops=local&many");
  await page.getByRole("button", { name: "展开app000" }).press("Enter");
  await page.getByText("worker-0", { exact: true }).waitFor();
  await page.keyboard.press(tab);
  const focusedRow = () => page.evaluate(() => document.activeElement?.closest("tr")?.innerText);
  assert.match(await focusedRow(), /worker-0/);
  await viewport.evaluate(el => { el.scrollTop = 2350; });
  await page.getByText("app059", { exact: true }).waitFor();
  assert.match(await focusedRow(), /worker-0/, "展开的子进程滚出视口不能丢失焦点");
  await page.locator("thead button").last().press(tab);
  assert.match(await focusedRow(), /app000/);

  await page.goto(url + "?ops=services&many");
  const service = page.getByRole("button", { name: "demo000.service", exact: true });
  await service.focus();
  await viewport.evaluate(el => { el.scrollTop = 2100; });
  await page.getByText("demo055.service", { exact: true }).first().waitFor();
  assert.match(await focusedRow(), /demo000.service/, "通用服务表滚动后保留焦点");
  assert(await viewport.locator("tbody tr[data-index]").count() < 48);
}

async function checkDetailRequests(page, url) {
  const services = await capture(page, "readService");
  await page.goto(url + "?ops=services");
  const first = page.getByRole("button", { name: "alpha.service", exact: true });
  await first.press("Enter");
  const slow = await services.at(0);
  await page.getByText("beta.service", { exact: true }).first().click();
  (await services.at(1)).resolve({ mainPid: 222, execStart: "run-beta" });
  await page.getByText("run-beta").waitFor();
  slow.resolve({ mainPid: 111, execStart: "run-alpha" });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.getByText("run-alpha").count(), 0, "旧服务返回不能覆盖当前详情");
  assert(await page.getByText("222", { exact: true }).isVisible());
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await first.click();
  (await services.at(2)).reject(new Error("服务不可读"));
  await page.getByText(/服务不可读/).first().waitFor();
  await first.press("Space");
  (await services.at(3)).resolve({ mainPid: 111, execStart: "run-alpha" });
  await page.getByText("run-alpha").waitFor();

  await page.goto(url + "?ops=cron");
  const job = page.getByRole("row").filter({ hasText: "demo-job" });
  await job.press("Shift+F10");
  const copy = page.getByRole("menuitem", { name: "复制来源" });
  await copy.waitFor();
  assert(await copy.evaluate(el => document.activeElement === el));
  await page.keyboard.press("Escape");
  await page.getByRole("menu").waitFor({ state: "detached" });
  await page.waitForFunction(el => document.activeElement === el, await job.elementHandle());

  const deps = await capture(page, "readDeps");
  await page.goto(url + "?ops=packages");
  const hit = name => page.getByRole("row").filter({ hasText: name }).locator('[data-tip="查看依赖的包"]').click();
  const dialog = page.getByRole("dialog");
  await hit("alpha");
  const pending = await deps.at(0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await hit("beta");
  (await deps.at(1)).resolve(["lib-beta"]);
  await dialog.getByText("lib-beta").waitFor();
  pending.resolve(["lib-alpha"]);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert((await dialog.innerText()).includes("lib-beta"), "旧依赖补查不能替换新包");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await hit("cached");
  await dialog.getByText("alpha", { exact: true }).waitFor();
  assert.equal(deps.calls.length, 2, "列表已有依赖时不应再补查");
}

async function checkProcessTimeout(page, url) {
  const reads = await capture(page, "readProcesses");
  const details = await capture(page, "readProcessInfo");
  const kills = await capture(page, "endRemoteProcess");
  const worker = { pid: 42, identity: "boot:42:1", user: "demo", elapsed: 30, cpu: 1, mem: 1, rss: 200, cmd: "demo-worker" };
  const row = page.getByRole("row").filter({ hasText: worker.cmd });
  const dialog = page.getByRole("alertdialog");
  const end = page.getByRole("button", { name: "结束", exact: true });
  const menu = name => page.getByRole("menuitem", { name, exact: true });
  await page.goto(url + "?ops=processes&timeout");
  (await reads.at(0)).resolve([worker]);
  await row.getByText(worker.cmd, { exact: true }).click();
  (await details.at(0)).resolve({ workDir: "/jobs" });
  await page.getByText("/jobs", { exact: true }).waitFor();
  await end.click();
  await dialog.getByRole("button", { name: "结束进程" }).click();
  (await reads.at(1)).resolve([worker]);
  (await kills.at(0)).reject(new Error("context deadline exceeded"));
  const refresh = await reads.at(2);
  await dialog.waitFor({ state: "detached" });
  assert(await end.isDisabled(), "超时后的回读期间，详情不能再次结束同一进程");
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await row.getByText(worker.cmd, { exact: true }).click({ button: "right" });
  assert(await menu("结束进程").isDisabled());
  assert(await menu("强制结束").isDisabled());
  await page.keyboard.press("Escape");
  refresh.resolve([]);
  await row.waitFor({ state: "detached" });
  assert.equal(await dialog.count(), 0);
  await page.clock.fastForward(5100);
  (await reads.at(3)).resolve([worker]);
  await row.getByText(worker.cmd, { exact: true }).click({ button: "right" });
  await menu("强制结束").click();
  await dialog.waitFor();
  await page.clock.fastForward(5100);
  (await reads.at(4)).resolve([{ ...worker, cmd: "new-worker", elapsed: 1 }]);
  await page.getByRole("row").filter({ hasText: "new-worker" }).waitFor();
  await dialog.waitFor({ state: "detached" });
  const updated = page.getByRole("row").filter({ hasText: "new-worker" });
  await updated.getByText("new-worker").click({ button: "right" });
  await menu("结束进程").click();
  await dialog.waitFor();
  await page.clock.fastForward(5100);
  (await reads.at(5)).reject(new Error("进程列表读取失败"));
  await dialog.waitFor({ state: "detached" });
  await updated.getByText("new-worker").click({ button: "right" });
  assert(await menu("结束进程").isDisabled(), "回读失败后不能操作保留的旧行");
  await page.keyboard.press("Escape");
  await page.clock.fastForward(5100);
  (await reads.at(6)).resolve([worker]);
  await row.getByText(worker.cmd, { exact: true }).click();
  const oldDetail = await details.at(1);
  await end.waitFor();
  await page.clock.fastForward(5100);
  (await reads.at(7)).resolve([{ ...worker, cmd: "new-worker", elapsed: 1 }]);
  await page.getByRole("row", { includeHidden: true }).filter({ hasText: "new-worker" }).waitFor();
  assert.equal(await end.count(), 0, "PID 复用后不能将之前打开的详情和结束按钮交给新进程");
  await updated.getByText("new-worker").click();
  const newDetail = await details.at(2);
  assert.deepEqual(newDetail.args, ["demo.invalid", 42, "qa-ops"]);
  oldDetail.resolve({ workDir: "/old" });
  newDetail.resolve({ workDir: "/new" });
  await page.getByText("/new", { exact: true }).waitFor();
  assert.equal(await page.getByText("/old", { exact: true }).count(), 0);
  assert.deepEqual(kills.calls, [["demo.invalid", 42, false, worker.identity, "qa-ops"]], "PID 复用或回读失败后不沿用旧确认");

  // 当前列表没刷新，两次轮询间新进程复用了相同的 PID 和参数。
  await page.goto(url + "?ops=processes&timeout");
  (await reads.at(8)).resolve([worker]);
  await row.getByText(worker.cmd, { exact: true }).click({ button: "right" });
  await menu("结束进程").click();
  const submit = dialog.getByRole("button", { name: "结束进程" });
  await submit.evaluate(el => { el.click(); el.click(); });
  const recheck = await reads.at(9);
  assert.equal(kills.calls.length, 1, "确认时需先重新核对进程");
  assert(await submit.isDisabled());
  recheck.resolve([{ ...worker, identity: "boot:42:2" }]);
  await dialog.waitFor({ state: "detached" });
  assert.equal(kills.calls.length, 1, "同 PID 同命令的不同进程不能接收结束信号");
  assert.equal(reads.calls.length, 10);

  await page.goto(url + "?ops=processes&timeout");
  (await reads.at(10)).resolve([{ ...worker, identity: undefined }]);
  await row.getByText(worker.cmd, { exact: true }).click({ button: "right" });
  for (const name of ["结束进程", "强制结束"]) {
    assert(await menu(name).isDisabled(), "旧版 Agent 不能按 PID 结束进程");
    await menu(name).hover();
    await page.getByText(/请升级 Agent/).waitFor();
  }
  await page.keyboard.press("Escape");
  await row.getByText(worker.cmd, { exact: true }).click();
  (await details.at(3)).resolve({ workDir: "/legacy" });
  await page.getByText("/legacy", { exact: true }).waitFor();
  assert(await end.isDisabled(), "旧版仍可查看进程详情");
  await end.hover();
  await page.getByText(/请升级 Agent/).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await row.getByText(worker.cmd, { exact: true }).click();
  (await details.at(4)).reject(new Error("读取超时"));
  const processInfo = page.getByRole("dialog");
  await processInfo.getByText(/读取进程详情失败.*读取超时/).waitFor();
  assert.match(await processInfo.innerText(), /demo-worker/);
  assert.doesNotMatch(await processInfo.innerText(), /\/legacy/);
  assert(await end.isDisabled(), "读取失败时保留基本信息，仍禁止按 PID 结束");
  assert.equal(kills.calls.length, 1);
}

async function checkConfirmations(page, url) {
  const writes = await capture(page, "writeOperation");
  const dialog = page.getByRole("alertdialog");
  for (const [tool, text, action, args] of [
    ["certs", "site.crt", "删除", ["demo.invalid", { name: "site.crt", hasKey: true, keyName: "site.key", revision: "c1", keyRevision: "k1", daysLeft: 300 }, "qa-ops"]],
    ["processes", "demo-worker", "强制结束", ["demo.invalid", 42, true, "boot:42:1", "qa-ops"]],
  ]) {
    const start = writes.calls.length;
    await page.goto(url + "?ops=" + tool);
    const entry = page.getByRole("row").filter({ hasText: text }).getByRole("button").first();
    await entry.press("Shift+F10");
    await page.locator('[role="menuitem"]:focus').waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("menu").waitFor({ state: "detached" });
    await page.waitForFunction(el => document.activeElement === el, await entry.elementHandle());
    const open = async () => {
      await page.getByText(text, { exact: true }).first().click({ button: "right" });
      await page.getByRole("menuitem", { name: action, exact: true }).click();
      await dialog.waitFor();
    };
    await open();
    assert(await dialog.getByRole("button", { name: "取消" }).evaluate(el => el === document.activeElement));
    await page.keyboard.press("Enter");
    await dialog.waitFor({ state: "detached" });
    assert.equal(writes.calls.length, start);
    await open();
    const button = dialog.getByRole("button", { name: action, exact: true });
    await button.dblclick();
    await page.keyboard.press("Escape");
    await page.mouse.click(15, 15);
    assert(await button.isDisabled());
    const request = await writes.at(start);
    assert.deepEqual(writes.calls.slice(start), [args]);
    request.reject(new Error("模拟操作失败"));
    await page.getByText(/模拟操作失败/).waitFor();
    await button.press("Enter");
    await page.keyboard.press("Enter");
    const retry = await writes.at(start + 1);
    assert.deepEqual(writes.calls.slice(start), [args, args]);
    retry.resolve();
    await dialog.waitFor({ state: "detached" });
  }

  await page.goto(url + "?ops=queue");
  await page.getByRole("button", { name: "连续确认" }).click();
  await page.getByRole("alertdialog", { name: "第一个" }).waitFor();
  await dialog.getByRole("button", { name: "确定" }).click();
  await page.getByRole("alertdialog", { name: "第二个" }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByText("true,false").waitFor();

  for (const method of ["双击确定", "双击取消", "按住回车"]) {
    await page.getByRole("button", { name: "连续确认" }).click();
    await page.getByRole("alertdialog", { name: "第一个" }).waitFor();
    const action = dialog.getByRole("button", { name: method === "双击取消" ? "取消" : "确定" });
    const second = page.getByRole("alertdialog", { name: "第二个" });
    if (method === "按住回车") {
      await action.focus();
      await page.keyboard.down("Enter");
      await second.waitFor();
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
    } else {
      await action.dblclick();
    }
    assert(await second.isVisible(), method + "只能处理第一个确认框");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await page.getByText(method === "双击取消" ? "false,false" : "true,false").waitFor();
  }
}

async function checkChoices(page, url) {
  await page.goto(url + "?choices");
  const step = async (from, to, key = "ArrowRight") => {
    const radio = name => page.getByRole("radio", { name, exact: true });
    await radio(from).press(key);
    await page.getByRole("radio", { name: to, exact: true, checked: true }).waitFor();
    assert(await radio(to).evaluate(el => el === document.activeElement));
  };
  await page.getByText("demo", { exact: true }).waitFor();
  await step("全部", "已订阅");
  assert.equal(await page.getByText("demo", { exact: true }).count(), 0);
  await step("已订阅", "离线");
  await step("离线", "全部");
  await page.getByText("demo", { exact: true }).waitFor();
  await step("当前", "备份");
  await step("跟随系统", "深色", "ArrowLeft");
  await step("白蓝", "麦芽黄");
  assert.equal(await page.getByRole("radio", { checked: true }).count(), 4);
  assert(await page.getByRole("radio", { name: "深色" }).isChecked());
  await page.goto(url + "?scan");
  await page.getByRole("radio", { name: "扇形" }).click();
  await page.getByLabel("目录空间扇形图").waitFor();
  const group = page.locator('path[data-node^="group:"]').first();
  await group.waitFor();
  await group.hover();
  await page.getByRole("tooltip").filter({ hasText: /其余 20 项 100 B/ }).waitFor();
  await page.mouse.move(4, 4);
  await page.getByRole("tooltip").waitFor({ state: "hidden" });
  await step("扇形", "方格");
  await page.getByLabel("目录空间方格图").waitFor();
  await step("方格", "扇形", "ArrowLeft");
  await page.getByLabel("目录空间扇形图").waitFor();
}

async function checkFilters(page, url) {
  async function change(label, next) {
    const group = page.getByRole("radiogroup", { name: label });
    const first = group.getByRole("radio", { name: "全部", exact: true });
    await first.click();
    assert.equal(await group.locator('[tabindex="0"]').count(), 1);
    const selected = group.getByRole("radio", { name: next });
    await first.press("ArrowRight");
    await selected.and(page.locator(':focus[aria-checked="true"]')).waitFor();
    assert.equal(await group.locator('[aria-checked="true"]').count(), 1);
    assert.equal(await group.locator('[tabindex="0"]').count(), 1);
    return group;
  }
  await page.goto(url + "?reader=logs");
  const logs = await change("日志级别筛选", "Error");
  const pane = page.getByLabel("应用日志", { exact: true });
  await pane.getByText("at stack-line", { exact: true }).waitFor();
  assert.doesNotMatch(await pane.innerText(), /INFO running/);
  await logs.getByRole("radio", { name: "全部" }).click();
  assert.match(await pane.innerText(), /INFO running/);
  await page.goto(url + "?ops=processes");
  await page.getByText("demo-worker", { exact: true }).first().waitFor();
  const processes = await change("进程类型", /^java/i);
  await page.getByText("demo-worker", { exact: true }).first().waitFor({ state: "detached" });
  await processes.getByRole("radio", { name: /^java/i }).press("ArrowLeft");
  await page.getByText("demo-worker", { exact: true }).first().waitFor();
  await page.goto(url + "?instances");
  const categories = await change("组件分类", "服务端");
  const item = page.getByRole("button", { name: /Nginx/ }).first();
  await item.waitFor();
  await categories.getByRole("radio", { name: "服务端" }).press("ArrowRight");
  await item.waitFor({ state: "detached" });
  await categories.getByRole("radio", { name: "全部" }).click();
  await item.waitFor();
}

async function checkReader(page, url, engine) {
  await page.goto(url + "?reader");
  const tooltip = page.getByRole("tooltip");
  const filename = "production-access-20261201-backup.log";
  await page.getByText(filename).hover();
  await tooltip.waitFor();
  assert.equal(await tooltip.innerText(), filename);
  await page.getByText("a.txt").hover();
  await tooltip.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "a.txt" }).focus();
  await page.keyboard.press(engine === webkit ? "Alt+Tab" : "Tab");
  await tooltip.waitFor();
  assert.equal(await tooltip.innerText(), filename);

  await page.goto(url + "?reader=hosts");
  const path = "/home/demo/" + "source-directory/".repeat(15) + "hosts";
  const location = page.locator(".text-reader [tabindex]").filter({ hasText: "~/" });
  await location.hover();
  await tooltip.waitFor();
  assert.equal(await tooltip.innerText(), path);
  const bounds = await tooltip.boundingBox();
  assert(bounds.x >= 0 && bounds.x + bounds.width <= page.viewportSize().width, "长路径提示应留在视口内");
  await page.mouse.move(1, 1);
  await tooltip.waitFor({ state: "detached" });
  for (let i = 0; i < 12 && !await location.and(page.locator(":focus")).count(); i++) await page.keyboard.press("Tab");
  await tooltip.waitFor();
  assert.equal(await tooltip.innerText(), path);

  const codeHint = async text => {
    const hint = page.getByText(text, { exact: true });
    await hint.waitFor();
    assert(await hint.evaluate(element => {
      const probe = document.createElement("span");
      probe.style.color = "var(--code-comment)";
      element.appendChild(probe);
      const matches = getComputedStyle(probe).color === getComputedStyle(element).color;
      probe.remove();
      return matches;
    }), text + " 应当使用深色阅读区的注释色");
  };
  for (const scope of ["local", "remote"]) {
    await page.goto(url + "?reader=" + scope + "&changes");
    const refresh = page.getByRole("button", { name: "刷新软件源" });
    await page.getByText("second", { exact: true }).click();
    await page.getByText("second-body", { exact: true }).waitFor();
    await refresh.click();
    await page.getByText("second", { exact: true }).waitFor({ state: "detached" });
    await page.getByLabel("软件源内容").getByText(/line 0/).first().waitFor();
    assert.equal(await page.getByRole("button", { name: /sources.list/ }).getAttribute("aria-current"), "true");
    await refresh.click();
    await page.getByText("second", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: /sources.list/ }).getAttribute("aria-current"), "true",
      "原文件恢复后不要再跳离当前阅读的文件");
    await refresh.click();
    await codeHint("暂无内容");
    await refresh.click();
    await codeHint("选择左侧文件预览");
    assert.equal(await page.getByRole("button", { name: /sources.list/ }).count(), 0);
  }
  for (const scope of ["local", "remote", "logs"]) {
    await page.goto(url + "?reader=" + scope);
    const isLog = scope === "logs";
    const pane = page.locator('pre[aria-label="' + (isLog ? "应用日志" : "软件源内容") + '"]');
    await pane.waitFor();
    for (let i = 0; i < 22 && !await pane.and(page.locator(":focus")).count(); i++) await page.keyboard.press("Tab");
    assert.equal(await pane.and(page.locator(":focus")).count(), 1, scope + " 应能键盘聚焦");
    const before = await pane.evaluate(node => node.scrollTop);
    await page.keyboard.press(isLog ? "PageUp" : "PageDown");
    await page.waitForFunction(({ before, isLog }) => {
      const delta = document.activeElement.scrollTop - before;
      return isLog ? delta < -50 : delta > 50;
    }, { before, isLog });
    if (!isLog) continue;
    const auto = page.getByRole("switch", { name: "每 5 秒刷新" });
    await auto.click();
    assert.equal(await auto.getAttribute("aria-checked"), "true");
    await auto.click();
    await page.getByLabel("过滤当前日志").fill("stack-line");
    await pane.getByText("at stack-line", { exact: true }).waitFor();
    assert.match(await pane.innerText(), /ERROR failure/);
    assert.doesNotMatch(await pane.innerText(), /INFO running/);
    await page.getByLabel("过滤当前日志").fill("not-present");
    await codeHint("当前日志中没有匹配内容");
  }
}

async function checkLongLists(page, url) {
  await page.goto(url + "?table");
  const table = page.getByRole("region", { name: /主机列表/ });
  await table.getByText("host-0", { exact: true }).waitFor();
  assert(await table.locator("tbody tr").count() < 60);
  await table.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await table.getByText("host-999", { exact: true }).waitFor();
  const count = table.getByRole("columnheader", { name: /进程/ });
  await count.click();
  await count.click();
  await table.getByText("host-0", { exact: true }).waitFor();
  assert.equal(await count.getAttribute("aria-sort"), "descending");
  const from = await count.boundingBox();
  const target = await table.getByRole("columnheader", { name: "主机" }).boundingBox();
  const marker = table.locator(".table-col-insert");
  const dragToBody = async () => {
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    const x = target.x + target.width / 4;
    await page.mouse.move(x, target.y + target.height / 2, { steps: 16 });
    await marker.waitFor();
    await page.mouse.move(x, target.y + target.height + 95, { steps: 6 });
    assert(await marker.isVisible(), "移入表体后仍应显示列落点");
  };
  await dragToBody();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await marker.waitFor({ state: "detached" });
  await dragToBody();
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.mouse.up();
  await marker.waitFor({ state: "detached" });
  assert.equal(await table.locator("th:last-child").getAttribute("aria-sort"), "descending");
  await dragToBody();
  const bounds = await table.boundingBox();
  await page.mouse.move(bounds.x - 4, bounds.y + 60);
  await marker.waitFor({ state: "detached" });
  await page.mouse.up();
  assert.equal(await table.locator("th:last-child").getAttribute("aria-sort"), "descending");
  await dragToBody();
  await page.mouse.up();
  await table.locator('th:first-child[aria-sort="descending"]').waitFor();
  assert.equal(await table.getByRole("row").last().innerText(), "0\thost-0");

  await page.goto(url + "?messages&focus=1632");
  const list = page.locator('[aria-label$="消息列表"]');
  const selected = list.locator('button[aria-current="true"]');
  await list.locator('[aria-posinset="1633"] button').waitFor();
  assert.match(await selected.innerText(), /host-1632/);
  assert(await list.getByRole("listitem").count() < 60);
  await selected.focus();
  await page.keyboard.press("ArrowUp");
  await list.locator('button[aria-current="true"]:focus').waitFor();
  assert.match(await selected.innerText(), /host-1631/);
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menu").waitFor();
  await page.locator('[role="menuitem"]:not([data-disabled]):focus').waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("menu").waitFor({ state: "detached" });
  await page.getByText("只看未读").click();
  await page.getByRole("button", { name: "重置筛选" }).click();
  const days = list.getByRole("heading", { level: 3 });
  await days.nth(1).waitFor();
  await list.evaluate(el => {
    const next = el.querySelectorAll("h3")[1].getBoundingClientRect();
    el.scrollTop += next.top - el.getBoundingClientRect().top - next.height / 2;
  });
  const today = await days.first().boundingBox();
  const yesterday = await days.nth(1).boundingBox();
  assert.equal(today.y + today.height, yesterday.y, "滚动到跨天位置时日期标题不能重叠");
  await page.setViewportSize({ width: 770, height: 752 });
  await list.evaluate(el => { el.scrollTop = 72111; });
  const middle = list.locator('[aria-posinset="990"] button');
  await middle.waitFor();
  const offset = await list.evaluate(el => el.scrollTop);
  await middle.click();
  await list.waitFor({ state: "hidden" });
  // 模拟在详情中停留，覆盖列表隐藏后才收到滚动结束事件的情况。
  await page.waitForTimeout(320);
  await page.getByRole("button", { name: "返回列表" }).click();
  await selected.waitFor();
  assert.match(await selected.innerText(), /host-989/);
  assert.equal(await list.evaluate(el => el.scrollTop), offset, "窄屏从详情返回后仍在原位");
  await page.goto(url + "?messages");
  await selected.waitFor();
  assert.equal(await list.evaluate(el => el.scrollTop), offset);
  await page.getByText("只看未读").click();
  const reset = page.getByRole("button", { name: "重置筛选" });
  await reset.waitFor();
  await page.goto(url + "?messages&focus=1632");
  await page.getByRole("button", { name: "恢复原筛选" }).click();
  await reset.waitFor();
  await reset.click();
  await list.locator('[aria-posinset="1"] button').waitFor();
}

async function checkHostSave(page, origin, theme) {
  await page.setViewportSize({ width: 770, height: 752 });
  const writes = [];
  let finish;
  let isRefreshFailing = false;
  let isAssignmentFailing = true;
  await page.exposeFunction("hostOperation", (action, name) => {
    if (action === "刷新") {
      if (isRefreshFailing) throw new Error("读取分组失败");
      return;
    }
    writes.push([action, name]);
    if (action === "设置分组" && isAssignmentFailing) throw new Error("分组不可用");
    if (action !== "新建分组") return "";
    return new Promise(resolve => { finish = resolve; });
  });
  await page.goto(origin + "/scripts/host-shortcuts-qa.html?writes&theme=" + theme);
  await page.getByText("全部主机", { exact: true }).first().click();
  const sheet = page.locator('[data-slot="sheet"]:not([inert])');
  const panel = sheet.locator('[data-slot="sheet-content"]');
  const checkBounds = async () => {
    const [drawer, content] = await sheet.evaluate(el => [el, el.closest("main")].map(node => node.getBoundingClientRect().toJSON()));
    assert.deepEqual(drawer, content, "遮罩只覆盖内容区");
    // 滑入时变换后的坐标可能有浮点尾差。先查实际布局宽度，再核对停稳后的边界。
    assert.equal(await panel.evaluate(el => el.offsetWidth), 380);
    await panel.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
    assert.equal((await panel.boundingBox()).width, 380);
  };
  const create = async name => {
    await page.getByRole("button", { name: "新建", exact: true }).click();
    await page.getByRole("menuitem", { name, exact: true }).click();
    await panel.waitFor();
  };
  await create("新建分组");
  const input = panel.getByRole("textbox");
  await input.fill("已放弃的草稿");
  await page.locator('[role="menu"]').waitFor({ state: "detached" });
  await panel.getByRole("button", { name: "关闭" }).click();
  await page.getByRole("button", { name: "新建", exact: true }).press("Enter");
  await page.getByRole("menuitem", { name: "新建分组" }).press("Enter");
  assert.equal(await input.inputValue(), "", "退出动画期间重新打开不能带回上一个草稿");
  await input.fill("demo-a");
  await input.press("Enter");
  await panel.getByText("保存中", { exact: true }).waitFor();
  assert(await panel.getByRole("button", { name: "关闭" }).isDisabled(), "保存过程中不能关闭后再提交");
  await sheet.locator('[data-slot="sheet-overlay"]').evaluate(el => el.click());
  await page.keyboard.press("Meta+r");
  const sidebarHost = page.locator(".workspace-sidebar").getByText("app-main", { exact: true });
  await sidebarHost.click({ button: "right" });
  const edit = page.getByRole("menuitem", { name: "编辑主机" });
  await edit.waitFor();
  assert(await edit.isDisabled(), "保存时不能从侧栏换到另一个草稿");
  await page.keyboard.press("Escape");
  await page.getByRole("menu").waitFor({ state: "detached" });
  assert.equal(await input.inputValue(), "demo-a");
  assert.deepEqual(writes, [["新建分组", "demo-a"]]);
  isRefreshFailing = true;
  finish();
  await panel.getByText(/已保存.*读取分组失败/).waitFor();
  isRefreshFailing = false;
  await panel.getByRole("button", { name: "重新刷新" }).click();
  await page.locator('[data-slot="sheet-content"]').waitFor({ state: "detached" });
  assert.equal(writes.length, 1, "刷新失败不能重新写入分组");

  await create("添加主机");
  await panel.getByPlaceholder("IP / 域名").fill("example.invalid");
  await panel.getByPlaceholder("别名").fill("demo-b");
  await panel.getByPlaceholder("密码").fill("fixture");
  await panel.getByRole("combobox").click();
  await page.getByRole("option", { name: "开发环境" }).click();
  await panel.getByRole("button", { name: "测试并保存" }).click();
  await panel.getByText(/主机已保存.*分组不可用/).waitFor();
  isAssignmentFailing = false;
  await panel.getByRole("button", { name: "重新设置分组" }).click();
  await page.locator('[data-slot="sheet-content"]').waitFor({ state: "detached" });
  assert.deepEqual(writes.slice(1), [
    ["添加主机", "demo-b"], ["设置分组", "demo-b/dev/added-demo-b"], ["设置分组", "demo-b/dev/added-demo-b"],
  ]);

  await sidebarHost.click();
  await page.getByRole("tablist").waitFor();
  await sidebarHost.click({ button: "right" });
  await edit.click();
  const password = panel.getByPlaceholder("密码");
  await password.fill("fixture");
  // 键盘在滑入动画中移动焦点时，浏览器可能尝试滚动整个工作区。
  await password.evaluate(el => el.scrollIntoView({ block: "nearest", inline: "nearest" }));
  await checkBounds();
  const modules = page.getByRole("navigation", { name: "切换模块" });
  await modules.getByRole("button", { name: "设置", exact: true }).click();
  await panel.waitFor({ state: "hidden" });
  await modules.getByRole("button", { name: "主机", exact: true }).click();
  await panel.waitFor();
  assert.equal(await password.inputValue(), "fixture", "临时进入设置不应丢失未保存的输入");
  await checkBounds();
  isRefreshFailing = true;
  await panel.getByRole("button", { name: "检查并保存" }).click();
  await panel.getByText(/已保存.*读取分组失败/).waitFor();
  isRefreshFailing = false;
  await panel.getByRole("button", { name: "重新刷新" }).click();
  await page.locator('[data-slot="sheet-content"]').waitFor({ state: "detached" });
  assert.deepEqual(writes.slice(4), [["编辑主机", "app-main"]]);

  for (const action of ["刷新快捷键", "关闭", "重新刷新"]) {
    await page.goto(origin + "/scripts/host-shortcuts-qa.html?writes&os=mac&theme=" + theme);
    const active = page.locator('.workspace-sidebar [aria-current="page"]');
    await active.filter({ hasText: "app-main" }).click({ button: "right" });
    await edit.click();
    await panel.getByPlaceholder("别名").fill("app-secondary");
    await password.fill("fixture");
    const start = writes.length;
    isRefreshFailing = true;
    await panel.getByRole("button", { name: "检查并保存" }).click();
    await panel.getByText(/已保存.*读取分组失败/).waitFor();
    isRefreshFailing = false;
    if (action === "刷新快捷键") await page.keyboard.press("Meta+r");
    else await panel.getByRole("button", { name: action }).click();
    await panel.waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("1pannel-react-nav")).activeHost), "app-secondary", action);
    await active.filter({ hasText: "app-secondary" }).waitFor();
    await page.locator('html[data-disk-target="app-secondary"]').waitFor();
    assert.deepEqual(writes.slice(start), [["编辑主机", "app-secondary"]], action + "不能重复保存");
  }

  const start = writes.length;
  await page.setViewportSize({ width: 1210, height: 815 });
  await page.getByText("全部主机", { exact: true }).first().click();
  await page.locator('[data-host-sort="dev-build"]').first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "重命名" }).click();
  const rename = page.getByRole("dialog", { name: "重命名主机" });
  const name = rename.getByRole("textbox");
  await name.fill("dev-renamed");
  isRefreshFailing = true;
  await name.press("Enter");
  await rename.getByText(/名称已保存.*读取分组失败/).waitFor();
  assert(await name.isDisabled());
  isRefreshFailing = false;
  await rename.getByRole("button", { name: "重新刷新" }).click();
  await rename.waitFor({ state: "detached" });
  await page.locator('[data-host-sort="dev-renamed"]').first().waitFor();
  assert.equal(await page.locator('[data-host-sort="dev-build"]').count(), 0);
  assert.deepEqual(writes.slice(start), [["重命名", "dev-build/dev-renamed"]]);
}

async function checkHostSearch(page, origin, theme) {
  for (const os of ["mac", "win"]) {
    await page.goto(origin + "/scripts/host-shortcuts-qa.html?many&theme=" + theme + "&os=" + os);
    const active = page.locator('.workspace-sidebar [aria-current="page"]');
    await active.filter({ hasText: "app-main" }).waitFor();
    await page.mouse.move(10, 10);
    await page.keyboard.press(os === "mac" ? "Meta+o" : "Control+o");
    const search = page.getByPlaceholder("搜索主机名称或分组");
    await search.fill("没有这台主机");
    await page.getByText("没有匹配的主机").waitFor();
    await search.fill("业务服务");
    assert.equal(await page.getByRole("option").count(), 2);
    await search.press("Escape");
    await search.waitFor({ state: "detached" });
    await page.keyboard.press(os === "mac" ? "Meta+o" : "Control+o");
    await search.and(page.locator(":focus")).waitFor();
    await page.keyboard.type("app");
    assert.equal(await search.inputValue(), "app", "关闭后重新打开主机搜索可直接输入");
    await search.press("ArrowLeft");
    const selected = page.getByRole("option", { selected: true });
    if (os === "mac") {
      await search.press("Control+k");
      assert.match(await selected.innerText(), /app-main/, "Ctrl+K 不得改变回车打开的主机");
      if (process.platform === "darwin") assert.equal(await search.inputValue(), "ap");
    }
    await search.press("End");
    assert.match(await selected.innerText(), /app-main/, "编辑搜索词时 End 不应切换目标主机");
    await search.press("ArrowDown");
    await search.press("Home");
    assert.match(await selected.innerText(), /app-raven/);
    await search.press("ArrowUp");
    await search.press("Enter");
    await search.waitFor({ state: "detached" });
    assert.match(await active.innerText(), /app-main/);
  }
  const search = page.getByPlaceholder("搜索主机名称或分组");
  const results = page.locator(".host-open-row");
  const selected = page.getByRole("option", { selected: true });
  async function checkActiveHost() {
    const id = await selected.getAttribute("id");
    assert(id && await search.getAttribute("aria-activedescendant") === id, "搜索框应关联当前选中的主机");
  }
  for (const size of [48, 49, 500]) {
    await page.goto(origin + "/scripts/host-shortcuts-qa.html?fleet=" + size + "&theme=" + theme);
    await page.getByText("全部主机", { exact: true }).first().waitFor();
    await page.keyboard.press("Meta+o");
    await results.first().waitFor();
    await checkActiveHost();
    assert.equal(await results.first().getAttribute("aria-setsize"), String(size));
    if (size === 48) assert.equal(await results.count(), 48);
    else assert(await results.count() < 48, "超过 48 台主机时只挂载可见行和键盘导航需要的行");
    if (size === 49) {
      await search.fill("demo-host-");
      await selected.filter({ hasText: /demo-host-1\b/ }).waitFor();
      await checkActiveHost();
      assert.equal(await results.first().getAttribute("aria-setsize"), "43");
      assert(await results.count() < 43, "大列表筛选到 43 台时不能反过来挂载全部匹配项");
      await search.fill("空结果");
      await page.getByText("没有匹配的主机").waitFor();
      assert.equal(await search.getAttribute("aria-activedescendant"), null);
      await search.fill("demo-host-43");
      await selected.filter({ hasText: "demo-host-43" }).waitFor();
      await checkActiveHost();
      await search.fill("");
    }
    await page.keyboard.type("demo-host-4");
    await selected.filter({ hasText: /demo-host-4\b/ }).waitFor();
    await checkActiveHost();
  }
  await search.fill("demo-host-");
  await selected.filter({ hasText: /demo-host-1\b/ }).waitFor();
  await search.press("ArrowUp");
  await selected.filter({ hasText: "demo-host-494" }).waitFor();
  for (let i = 0; i < 40; i++) await search.press("ArrowDown");
  await selected.filter({ hasText: /demo-host-40\b/ }).waitFor();
  await search.press("End");
  await search.press("Home");
  await selected.filter({ hasText: /demo-host-40\b/ }).waitFor();
  await checkActiveHost();
  await search.press("Enter");
  await search.waitFor({ state: "detached" });
  await page.locator('.workspace-sidebar [aria-current="page"]').filter({ hasText: "demo-host-40" }).waitFor();
}

async function checkNavigation(page, origin, theme, engine) {
  await page.setViewportSize({ width: 962, height: 748 });
  await page.goto(origin + "/scripts/host-shortcuts-qa.html?many&theme=" + theme);
  const sidebar = page.locator(".workspace-sidebar");
  const menu = page.getByRole("menu");
  const home = sidebar.getByText("全部主机", { exact: true });
  await sidebar.getByText("gateway", { exact: true }).click({ button: "right" });
  await menu.waitFor();
  await clickAtCenter(page, home);
  await menu.waitFor({ state: "detached" });
  assert(await page.getByRole("tab", { name: "磁盘", selected: true }).isVisible(), "首次外点只关闭右键菜单");

  const more = page.getByRole("button", { name: "更多主机工具" });
  await more.click();
  await menu.waitFor();
  await page.keyboard.press("Escape");
  await more.press("ArrowUp");
  await page.locator('[role="menuitem"]:last-child:focus').waitFor();
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  const tab = engine === webkit ? "Alt+Tab" : "Tab";
  for (const key of [tab, "Shift+" + tab]) {
    await more.press("ArrowUp");
    await page.locator('[role="menuitem"]:last-child:focus').waitFor();
    await page.keyboard.press(key);
    await menu.waitFor({ state: "detached" });
    const target = key === tab ? page.getByRole("tabpanel") : page.getByRole("tab", { selected: true });
    assert(await target.evaluate(el => el.contains(document.activeElement)), "更多菜单应按 Tab 方向移焦");
  }
  await page.getByRole("tab", { name: "概览", exact: true }).click();
  const header = page.getByRole("button", { name: "主机设备详情" });
  await header.press("Shift+F10");
  await page.getByRole("menuitem", { name: "打开终端" }).and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Escape");
  await header.and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "关闭详情" }).waitFor();
  await page.keyboard.press("Escape");
  await header.click({ button: "right" });
  await page.getByRole("menuitem", { name: "复制信息" }).waitFor();
  await page.keyboard.press("Escape");
}

async function checkComponentMenu(page, url) {
  const copies = await capture(page, "copyPrompt");
  await page.goto(url + "?instances");
  await page.getByRole("button", { name: /Nginx/ }).click();
  const copy = page.getByRole("button", { name: "复制 AI 卸载提示词" });
  await copy.evaluate(el => { el.click(); el.click(); });
  const prompt = await copies.at(0);
  assert.match(prompt.args[0], /Linux.*Nginx/);
  assert.equal(copies.calls.length, 1);
  assert(await copy.isDisabled());
  prompt.resolve();
  await page.getByText("已复制卸载提示词，可粘贴给 AI").waitFor();
  await page.getByRole("button", { name: "查看服务实例" }).click();
  await checkInstanceRows(page, ["进程信息", "应用日志", "监控曲线"]);

  await page.goto(url + "?instances&java");
  await page.getByRole("button", { name: /Java/ }).first().click();
  await page.getByRole("button", { name: /查看/ }).first().click();
  await checkInstanceRows(page, ["进程信息", "应用日志", "监控曲线", "订阅设置"]);
}

async function checkInstanceRows(page, actions) {
  const row = page.getByRole("row").filter({ has: page.getByText("service-2", { exact: true }) });
  await row.focus();
  const menu = page.getByRole("menu");
  const active = page.locator('[role="menuitem"]:focus');
  for (const [index, label] of actions.entries()) {
    await row.press("Shift+F10");
    await menu.waitFor();
    assert.equal(await active.textContent({ timeout: 1500 }), "进程信息");
    for (let i = 0; i < index; i++) {
      const previous = await active.textContent();
      await page.keyboard.press("ArrowDown");
      await active.filter({ hasNotText: previous }).waitFor();
    }
    assert.equal(await active.textContent(), label);
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await dialog.locator(":focus").waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await row.and(page.locator(":focus")).waitFor({ timeout: 1500 });
  }
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "进程信息" }).click();
  await page.getByRole("dialog", { name: "进程信息" }).getByRole("button", { name: "关闭", exact: true }).click();
  await row.and(page.locator(":focus")).waitFor({ timeout: 1500 });
  if (actions.includes("订阅设置")) return;
  await page.locator("[data-table-viewport]").last().evaluate(el => { el.scrollTop = el.scrollHeight; });
  await page.getByText("service-99", { exact: true }).waitFor();
  assert(await row.evaluate(el => el === document.activeElement), "虚拟滚动后组件实例行保留焦点");
  for (const key of ["Enter", "Space"]) {
    await row.press(key);
    assert.equal(await menu.count(), 0, "保留组件表原有的菜单触发范围");
  }
}

async function checkOffline(page, url) {
  for (const method of ["localSysHosts", "localSysAptSources", "localSysNginx", "localSysPackages", "localSysNetwork", "localSysOverview"]) {
    await page.goto(url + "?offline=" + method);
    await page.locator(`html[data-local-read="${method}"]`).waitFor({ state: "attached" });
  }
  await page.waitForFunction(() => document.querySelectorAll("[_echarts_instance_]").length === 5);
  await page.goto(new URL("/scripts/host-shortcuts-qa.html?offline", url).href);
  await page.getByText("全部主机", { exact: true }).first().click();
  await page.getByText("v1.0.0", { exact: true }).first().waitFor();
}

async function checkSettings(page, origin, theme) {
  await page.goto(origin + "/scripts/settings-qa.html?theme=" + theme);
  const fonts = page.getByPlaceholder("搜索本机字体");
  const open = async label => {
    await page.getByRole("combobox", { name: label, exact: true }).click();
    await page.getByRole("option", { name: "自定义…", exact: true }).click();
    await fonts.waitFor();
  };
  await page.getByRole("combobox", { name: "界面字体", exact: true }).waitFor();
  assert.equal(await page.locator("html").getAttribute("data-font-reads"), null);
  await open("界面字体");
  await fonts.fill("not-a-font");
  await page.getByText("没有匹配的字体").waitFor();
  await fonts.fill("Sans");
  await fonts.press("ArrowLeft");
  await fonts.press("Control+k");
  if (process.platform === "darwin") assert.equal(await fonts.inputValue(), "San");
  await page.getByText("Fixture Sans", { exact: true }).waitFor();
  await fonts.press("Escape");
  await fonts.waitFor({ state: "detached" });
  await open("界面字体");
  await fonts.press("Escape");
  await fonts.waitFor({ state: "detached" });
  await open("等宽字体");
  await page.getByText("Fixture Mono", { exact: true }).waitFor();
  assert.equal(await page.getByText("Fixture Sans", { exact: true }).count(), 0);
  assert.equal(await page.locator("html").getAttribute("data-font-reads"), "1", "字体面板共用一次本机读取");
  await fonts.press("Escape");

  const preview = async () => {
    await page.getByRole("button", { name: "查看监控示例" }).click();
    await page.locator("[_echarts_instance_] canvas").first().waitFor();
    const colors = await page.getByLabel("图表配色").textContent();
    await page.getByRole("button", { name: "返回外观设置" }).click();
    return colors;
  };
  const before = await preview();
  await page.getByRole("radio", { name: theme === "light" ? "深色" : "浅色", exact: true }).click();
  await page.waitForFunction(wasLight => document.documentElement.classList.contains("dark") === wasLight, theme === "light");
  assert.notEqual(await preview(), before, "切换外观后重新打开图表应使用新配色");

  const startup = await capture(page, "pendingStartup");
  const base = origin + "/scripts/settings-qa.html?startup=off&slow-startup&theme=" + theme;
  await page.goto(base);
  const reset = page.getByRole("button", { name: "恢复默认值", disabled: false });
  await reset.waitFor();
  await reset.evaluate(el => { el.click(); el.click(); });
  const change = await startup.at(0);
  await page.getByRole("button", { name: "恢复默认值", disabled: true }).waitFor();
  assert.equal(startup.calls.length, 1, "连续恢复默认值只能提交一次开机启动");
  change.resolve();
  await page.getByLabel("隔离操作结果").filter({ hasText: "开机启动：true" }).waitFor({ state: "attached" });

  await page.goto(base + "&section=app&offline");
  const toggle = page.getByRole("switch", { name: "允许应用开机启动" });
  await toggle.waitFor();
  await page.getByRole("switch", { name: "允许应用开机启动", disabled: false }).waitFor();
  await toggle.evaluate(el => { el.click(); el.click(); });
  const offline = await startup.at(1);
  assert.equal(startup.calls.length, 2);
  await page.getByRole("button", { name: "查看监控示例" }).click();
  await toggle.waitFor({ state: "detached" });
  offline.resolve();
  await page.getByLabel("隔离操作结果").filter({ hasText: "开机启动：true" }).waitFor({ state: "attached" });
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.getByRole("button", { name: "返回外观设置" }).click();
  await page.getByRole("switch", { name: "允许应用开机启动", checked: true, disabled: false }).waitFor();
  assert.equal(await page.locator("html").getAttribute("data-startup-writes"), "1", "恢复联网不能补发旧操作");

  for (const [os, expected] of [["win", "微软雅黑"], ["linux", "Noto Sans CJK SC"]]) {
    await page.goto(origin + "/scripts/settings-qa.html?os=" + os + "&theme=" + theme);
    await page.getByRole("combobox", { name: "界面字体", exact: true }).click();
    await page.getByRole("option", { name: expected, exact: true }).waitFor();
    assert.equal(await page.getByRole("option", { name: /苹方/ }).count(), 0);
    await page.keyboard.press("Escape");
  }
}

async function checkVirtualFonts(page, origin, theme) {
  await page.goto(origin + "/scripts/settings-qa.html?many&theme=" + theme);
  const input = page.getByPlaceholder("搜索本机字体");
  await page.getByRole("combobox", { name: "界面字体", exact: true }).click();
  await page.getByRole("option", { name: "自定义…", exact: true }).click();
  await page.mouse.move(10, 10);
  await page.getByText("Demo 000", { exact: true }).waitFor();
  const active = name => page.waitForFunction(name => {
    const input = document.activeElement;
    const item = document.getElementById(input?.getAttribute("aria-activedescendant"));
    if (item?.getAttribute("aria-selected") !== "true" || item.getAttribute("data-value") !== name) return false;
    const rect = item.getBoundingClientRect();
    const box = item.closest('[role="listbox"]').getBoundingClientRect();
    return rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1;
  }, name);
  await input.press("End");
  await active("Demo 499");
  await input.press("ArrowUp");
  await active("Demo 498");
  await input.fill("Demo 34");
  await active("Demo 340");
  await input.press("ArrowDown");
  await active("Demo 341");
  await input.press("Enter");
  await page.getByText("已选：Demo 341", { exact: true }).waitFor();
}

async function checkShell(page, origin, theme) {
  await page.setViewportSize({ width: 1000, height: 752 });
  await page.goto(origin + "/scripts/host-shortcuts-qa.html?theme=" + theme);
  const handle = page.getByRole("separator", { name: "调整侧栏宽度" });
  const isGuideVisible = () => handle.evaluate(el => {
    const style = getComputedStyle(el, "::after");
    return style.content !== "none" && parseFloat(style.width) > 0 && style.backgroundColor !== "rgba(0, 0, 0, 0)";
  });
  const checkWidth = async width => {
    await page.waitForFunction(width => Math.round(document.querySelector(".workspace-sidebar")?.getBoundingClientRect().width) === width, width);
    assert.equal(await handle.getAttribute("aria-valuetext"), width + " 像素");
    assert.equal(await page.locator(".shell-content").evaluate(el => el.clientHeight), 752);
  };
  await handle.waitFor({ state: "attached" });
  await checkWidth(200);
  assert.equal(await page.locator(".workspace-sidebar").evaluate(el => getComputedStyle(el).borderRightWidth), "0px", "B 区与 C 区之间不应有常驻竖线");
  assert.equal(await isGuideVisible(), false, "启动时不应显示侧栏调宽线");
  await handle.focus();
  assert.equal(await isGuideVisible(), false, "启动时手柄获得焦点也不应显示调宽线");
  for (const [key, width] of [["ArrowRight", 210], ["End", 400], ["Home", 200]]) {
    await page.keyboard.press(key);
    await checkWidth(width);
  }
  const { x } = await handle.boundingBox();
  await page.mouse.move(x, 200);
  await page.getByRole("tooltip").filter({ hasText: "拖动调整宽度" }).waitFor();
  assert.equal(await isGuideVisible(), false, "悬停时只显示文字提示");
  await page.mouse.down();
  await page.mouse.move(x + 80, 200, { steps: 8 });
  assert.equal(await isGuideVisible(), true, "拖动时应显示调宽线");
  await page.mouse.up();
  await checkWidth(280);
  assert.equal(await isGuideVisible(), false, "松手后应隐藏调宽线");
  await page.reload();
  await checkWidth(280);
  assert.equal(await isGuideVisible(), false, "恢复侧栏宽度后不应显示调宽线");
  await page.mouse.dblclick((await handle.boundingBox()).x, 200);
  await checkWidth(200);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("1pannel-sidebar-widths")).remote), 200);

  const tab = page.getByRole("tab", { selected: true });
  await tab.focus();
  await page.keyboard.press("Home");
  await page.getByRole("tab", { selected: true, name: "概览" }).waitFor();
  assert.equal(await page.getByLabel("系统信息", { exact: true }).evaluate(el => getComputedStyle(el).borderRadius), "6px");
  assert.equal(await tab.getAttribute("aria-controls"), await page.getByRole("tabpanel").getAttribute("id"));
  await page.keyboard.press("Meta+r");
  await page.getByText("刷新成功", { exact: true }).waitFor();
  const checkToastOffset = () => page.waitForFunction(() => {
    const toast = document.querySelector("[data-sonner-toast]");
    const main = document.querySelector(".glass-chrome-main");
    return toast && main && Math.abs(toast.getBoundingClientRect().top - main.getBoundingClientRect().top - 16) < 1;
  });
  await checkToastOffset();
  await page.getByText("全部主机", { exact: true }).first().click();
  await page.getByRole("tablist").waitFor({ state: "detached" });
  await checkToastOffset();
  await page.locator('[data-host-sort="gateway"]').dblclick();
  await tab.waitFor();
  await checkToastOffset();
  const more = page.getByRole("button", { name: "更多主机工具" });
  await more.focus();
  await page.keyboard.press("ArrowUp");
  await page.locator('[role="menuitem"]:last-child:focus').waitFor();
  const label = await page.getByRole("menuitem").last().innerText();
  await page.keyboard.press("Enter");
  await page.getByRole("menu").waitFor({ state: "detached" });
  assert.equal(await tab.innerText(), label);
  assert(await tab.evaluate(el => el === document.activeElement));

  await page.getByText("全部主机", { exact: true }).first().click();
  for (const name of ["添加主机", "新建分组"]) {
    await page.getByRole("button", { name: "新建", exact: true }).click();
    await page.getByRole("menuitem", { name, exact: true }).click();
    const panel = page.locator('[data-slot="sheet-content"]');
    await panel.waitFor();
    await page.locator('[role="menu"]').waitFor({ state: "detached" });
    assert(await panel.evaluate(el => el.contains(document.activeElement)));
    await panel.getByRole("button", { name: "关闭" }).click();
    await panel.waitFor({ state: "detached" });
  }
}

const server = await createServer({ logLevel: "error", server: { host: "127.0.0.1", port: 0, strictPort: false, hmr: false } });
try {
  await server.listen();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      const theme = engine === webkit ? "dark" : "light";
      const page = await browser.newPage({ reducedMotion: "no-preference", colorScheme: theme });
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      page.setDefaultTimeout(8000);
      await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const url = origin + "/scripts/interactions-qa.html";
      await checkSftp(page, url);
      await checkDirectories(page, url);
      await checkWindowsPaths(page, url);
      await checkTransferTarget(page, url);
      await checkFileRetry(page, origin, theme);
      await checkRemoteWrites(page, origin, theme);
      await checkFilePreview(page, url);
      await page.goto(url);
      await checkFeedback(page);
      await checkOverlays(page);
      await checkCalendar(page, url, engine);
      await checkFields(page, url);
      await checkSelect(page, url, engine);
      await checkHistory(page, url);
      await checkDetail(page, url, engine);
      await checkDetailRequests(page, url);
      await checkConfirmations(page, url);
      await checkProcessDetails(page, origin, theme);
      await checkAppReads(page, origin, theme);
      await checkChoices(page, url);
      await checkLargeFiles(page, url);
      await checkHostSetup(page, url);
      await checkDiskTree(page, url);
      await checkStorageAccess(page, url);
      await checkStorageTables(page, url, theme, engine);
      await checkDiskMotion(page, url, theme);
      await checkDiskOverlays(page, url);
      await checkDiskHits(page, url);
      await checkJava(page, url);
      await checkReader(page, url, engine);
      await checkFilters(page, url);
      await checkLongLists(page, url);
      await checkHostSave(page, origin, theme);
      await page.setViewportSize({ width: 1210, height: 815 });
      await checkLazyForms(page, origin, theme);
      await checkGroupDeletion(page, origin, theme);
      await checkWriteDialogs(page, origin, theme);
      await checkHostReplacement(page, origin, theme);
      await checkAlertFocus(page, origin, theme);
      await checkWebhook(page, origin, theme);
      await checkGroupStatus(page, origin, theme);
      await checkAgentProgress(page, origin, theme);
      await checkHostBands(page, origin, theme);
      await checkMenuExit(page, origin, theme, engine);
      await checkRailDrop(page, origin, theme);
      await checkRackOrder(page, origin, theme);
      await checkLargeRack(page, origin, theme, engine);
      await checkSubscriptions(page, origin, theme, engine);
      await checkHostSearch(page, origin, theme);
      await checkHostSwitch(page, origin, theme);
      await checkNavigation(page, origin, theme, engine);
      await checkShell(page, origin, theme);
      await checkComponentMenu(page, url);
      await checkOffline(page, url);
      await checkSettings(page, origin, theme);
      await checkVirtualFonts(page, origin, theme);
      await checkBackupPreview(page, url);
      await checkBackupRows(page, url, theme, engine);
      await checkHostMigration(page, url);
      await checkSyncSSH(page, url);
      await checkRunLog(page, url);
      await checkFleetTable(page, url, engine);
      await checkAlertBatch(page, url);
      await checkNginxExport(page, url);
      await page.clock.install();
      await checkLocalSampling(page, url);
      await checkCopyFeedback(page, url);
      await checkProcessTimeout(page, url);
      assert.deepEqual(errors, []);
      console.log(engine.name(), "交互检查通过");
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
