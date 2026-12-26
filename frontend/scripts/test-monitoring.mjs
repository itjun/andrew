import assert from "node:assert/strict";
import { capture } from "./interaction-requests.mjs";

function respond(request, cpuPercent, src = "raw") {
  const [, , ts] = request.args;
  request.resolve({ src, points: [{ ts, cpuPercent, memUsed: 1234, load1: 1, netRxKBps: 1, netTxKBps: 2, diskReadKBps: 3, diskWriteKBps: 4 }] });
}

export async function checkHistory(page, url) {
  const reads = await capture(page, "readRange");
  await page.goto(url + "?history");
  const range = name => page.getByRole("radio", { name, exact: true }).click();
  const grain = async name => {
    await page.getByRole("combobox", { name: "粒度" }).click();
    await page.getByRole("option", { name, exact: true }).click();
  };
  const peak = value => page.getByText(value + ".0%", { exact: true }).first();
  const auto = page.getByRole("switch", { name: "每 5 秒刷新" });
  const refresh = page.getByRole("button", { name: "刷新监控" });
  const initial = await reads.at(0);
  await range("30 分");
  const halfHour = await reads.at(1);
  await range("1 时");
  const hour = await reads.at(2);
  assert.equal(hour.args[2] - hour.args[1], 3600);
  assert.equal(halfHour.args[2] - halfHour.args[1], 1800);
  respond(hour, 51, "agg");
  await peak(51).waitFor();
  const chart = page.locator("[_echarts_instance_] canvas").first();
  await chart.waitFor();
  assert(await chart.evaluate(canvas => canvas.width > 0 && canvas.height > 0), "指标到达后监控图表应完成绘制");
  respond(halfHour, 70);
  respond(initial, 81);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.getByText("实际：5 分钟聚合", { exact: true }).waitFor();
  assert(await peak(51).isVisible());
  await grain("5秒");
  const fine = await reads.at(3);
  assert.equal(fine.args[3], "raw");
  await grain("5分");
  const coarse = await reads.at(4);
  assert.equal(coarse.args[3], "agg");
  await page.getByRole("button", { name: "切换主机" }).click();
  const other = await reads.at(5);
  assert.equal(other.args[0], "other.invalid");
  respond(other, 61, "agg");
  respond(coarse, 31);
  respond(fine, 32);
  await peak(61).waitFor();
  await auto.click();
  const immediate = await reads.at(6);
  await refresh.click();
  await refresh.click();
  assert.equal(reads.calls.length, 7, "手动刷新应与进行中的查询合并");
  respond(immediate, 62, "agg");
  await peak(62).waitFor();
  const periodic = await reads.at(7);
  assert(periodic.args[2] > immediate.args[2], "轮询应按请求时间滚动窗口");
  periodic.reject(new Error("自动刷新失败"));
  await auto.click();
  assert(await peak(62).isVisible());
  await refresh.click();
  (await reads.at(8)).reject(new Error("读取失败"));
  await page.getByText(/读取失败/).waitFor();
  await page.getByText("该区间暂无数据").first().waitFor();
  await refresh.click();
  respond(await reads.at(9), 63, "agg");
  await peak(63).waitFor();
  await range("自定义");
  const custom = await reads.at(10);
  assert.equal(custom.args[2] - custom.args[1], 86400);
  respond(custom, 64);
  await peak(64).waitFor();
  await range("实时");
  respond(await reads.at(11), 65);
  await page.getByText(/^65\.0%?$/).first().waitFor();
  assert.equal(reads.calls.length, 12);
}

function sample(request, cpuPercent, counter) {
  request.resolve({ cpuPercent, diskReadBytes: counter, diskWriteBytes: counter, netRxBytes: counter, netTxBytes: counter });
}

export async function checkLocalSampling(page, url) {
  const reads = await capture(page, "readMetrics");
  await page.goto(url + "?metrics");
  const toggle = page.getByRole("button", { name: "切换本机页" });
  const refresh = page.getByRole("button", { name: "刷新本机" });
  const check = async text => {
    await page.getByText(text, { exact: true }).nth(1).waitFor();
    assert.equal(await page.getByText(text, { exact: true }).count(), 2);
  };
  await toggle.waitFor();
  await page.clock.fastForward(2400);
  assert.equal(reads.calls.length, 0, "首次打开本机页面前不采样");
  await toggle.click();
  const first = await reads.at(0);
  await refresh.dblclick();
  await page.clock.fastForward(2400);
  assert.equal(reads.calls.length, 1, "定时采样和手动刷新合并");
  sample(first, 10, 2000);
  await check("10 / 1,1,1,0,0");
  await refresh.click();
  sample(await reads.at(1), 11, 3000);
  await check("11 / 1,1,1,0,0");
  await toggle.click();
  await page.clock.fastForward(6100);
  sample(await reads.at(2), 12, 5000);
  await toggle.click();
  await check("12 / 2,2,2,1,1");
  assert.equal(reads.calls.length, 3, "切页持续采样，返回时不重复请求");
  await page.clock.fastForward(2100);
  (await reads.at(3)).reject(new Error("本机读取失败"));
  await check("本机读取失败 / 2,2,2,1,1");
  await page.clock.fastForward(5000);
  sample(await reads.at(4), 13, 200);
  await check("13 / 3,3,3,1,1");
  await page.clock.fastForward(5200);
  sample(await reads.at(5), 14, 6000);
  await check("14 / 4,4,4,2,2");
}
