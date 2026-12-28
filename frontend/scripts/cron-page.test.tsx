import { expect, mock, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PageRefreshProvider } from "../src/react/state/page-refresh";

mock.module("../src/react/state/session", () => ({ useSession: () => ({ localSection: "cron", workspace: "local" }) }));
const { LocalPage, LOCAL_SECTIONS } = await import("../src/react/pages/local");
const { CronPage } = await import("../src/react/pages/host-ops");

test("本机与远端定时任务分别展示各自的来源、计划和命令", () => {
  expect(LOCAL_SECTIONS).toContainEqual({ id: "cron", label: "定时任务" });
  const client = new QueryClient();
  client.setQueryData(["cron", undefined], [
    { source: "launchd", path: "/Library/LaunchDaemons/demo.plist", user: "root", schedule: "5 3 * * *", line: "/bin/demo --local" },
  ]);
  client.setQueryData(["cron", "remote", "old"], [{ line: "@daily /bin/previous" }]);
  client.setQueryData(["cron", "remote", "current"], [
    { source: "user", path: "/var/spool/cron/crontabs/debian", user: "debian", line: "@daily /bin/remote" },
  ]);
  function render(page: React.ReactElement) {
    return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(PageRefreshProvider, null, page)));
  }
  try {
    const local = render(createElement(LocalPage));
    expect(local).toContain("demo.plist");
    expect(local).toContain("每天 03:05 执行");
    expect(local).toContain("/bin/demo --local");
    expect(local).not.toContain("debian");
    const remote = render(createElement(CronPage, { host: "remote", connectionId: "current" }));
    expect(remote).toContain("/var/spool/cron/crontabs/debian");
    expect(remote).toContain("/bin/remote");
    expect(remote).not.toContain("demo.plist");
    expect(remote).not.toContain("/bin/previous");
  } finally {
    client.clear();
  }
});
