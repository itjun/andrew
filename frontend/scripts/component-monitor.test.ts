import { expect, test } from "bun:test";
import type { agentapi, main } from "../src/api";
import { componentView, filterInstances, instanceKey, instancePath, javaSamples, listenPorts, uninstallPrompt, type Instance } from "../src/utils/componentMonitor";

const java = {
  name: "Java", id: "java", installed: "installed", installedVersion: "21.0.11", installedMethods: ["APT 源"],
  summary: "JDK", category: "runtime",
};
const instance = { project: "portal", component: "java", pid: 123, status: "running", workDir: "/private" } as Instance;
const snapshot: main.ComponentSnapshot = { instances: [], dockerState: "stopped", warnings: [], goError: "" };

test("Java 按 PID 列出同名进程，不计停机配置，采集失败与空闲分开", () => {
  const view = componentView(java, { ...snapshot, instances: [
    instance, { ...instance, pid: 124 }, { ...instance, pid: 0, project: "oss", status: "stopped" },
  ] });
  expect(view.count).toBe("2 个进程");
  expect([...view.groups.keys()]).toEqual(["123", "124"]);
  const failed = componentView(java, { ...snapshot, javaError: "未找到 jps" });
  expect(failed.status).toBe("检测失败");
  expect(failed.count).toBe("未找到 jps");
});

test("Bun 多实例按项目分组，停机配置单列，卸载提示不泄露项目和路径", () => {
  const bun = { ...instance, component: "bun" };
  const view = componentView({ ...java, id: "bun", name: "Bun" }, { ...snapshot, instances: [
    bun, { ...bun, pid: 124 }, { ...bun, pid: 0, project: "oss", status: "stopped" },
  ] });
  expect(view.count).toBe("2 个应用，1 个已停止");
  expect(view.groups.get("portal")?.length).toBe(2);
  expect(view.status).toBe("运行中");
  const prompt = uninstallPrompt(view, "ubuntu", "amd64");
  expect(prompt).toContain("2 个应用");
  expect(prompt).toContain("停机影响");
  expect(prompt).not.toMatch(/portal|private|123/);
});

test("区分空闲、停机、健康异常、检测失败与工具链", () => {
  expect(componentView(java, snapshot).status).toBe("空闲");
  expect(componentView({ ...java, id: "redis" }, snapshot).status).toBe("已停止");
  expect(componentView(java, { ...snapshot, instances: [{ ...instance, status: "unhealthy" }] }).status).toBe("健康异常");
  expect(componentView(java, undefined, true).status).toBe("检测失败");
  expect(componentView({ ...java, id: "rust" }, snapshot).status).toBe("已安装");
  const go = componentView({ ...java, installed: "missing", id: "go" }, { ...snapshot, instances: [{ ...instance, component: "go" }] });
  expect(go.isInstalled).toBe(false);
  expect(go.count).toBe("1 个应用");
});

test("Docker 分开统计运行和停止的容器", () => {
  const row = { ...instance, component: "docker", containerId: "id" };
  const view = componentView({ ...java, id: "docker" }, {
    ...snapshot, dockerState: "running", instances: [row, { ...row, pid: 0, status: "stopped", containerId: "other" }],
  });
  expect(view.count).toBe("1 运行中，1 已停止");
});

test("按进程名、主类、路径、端口或 PID 搜索，同名进程的右键目标互相独立", () => {
  const first = { ...instance, name: "orders.jar", entry: "/srv/prod/orders.jar", start: "11", ports: ["*:8101", "[::]:8101"] };
  const second = { ...first, pid: 124, ports: ["127.0.0.1:8102"] };
  const rows = [first, second, { ...instance, name: "com.acme.Main", pid: 125 }];
  expect(filterInstances(rows, "  ORDERS ")).toEqual([first, second]);
  expect(filterInstances(rows, "prod")).toEqual([first, second]);
  expect(filterInstances(rows, "8102")).toEqual([second]);
  expect(filterInstances(rows, "123")).toEqual([first]);
  expect(filterInstances(rows, "acme")).toEqual([rows[2]]);
  expect(filterInstances(rows, "missing")).toEqual([]);
  expect(listenPorts(first)).toBe("8101");
  expect(instanceKey(first)).not.toBe(instanceKey(second));
  expect(instanceKey(first)).not.toBe(instanceKey({ ...first, start: "22" }));
});

test("Java 主类不当作路径，保留绝对 JAR 路径，相对路径以工作目录为准", () => {
  expect(instancePath({ ...instance, entry: "com.acme.Worker" })).toBe("/private");
  expect(instancePath({ ...instance, entry: "/srv/jobs/run.jar" })).toBe("/srv/jobs/run.jar");
  expect(instancePath({ ...instance, entry: "app.jar" })).toBe("/private/app.jar");
});

test("Java 从快照独立展示，保留启动入口，Bun 仍能关联旧监视", () => {
  const row = { ...instance, entry: "/opt/app.jar", name: "orders", start: "100" };
  const watched = [
    { pid: 123, runtime: "java", service: "std", status: "UNHEALTHY" },
    { pid: 0, runtime: "java", service: "other" },
    { pid: 124, runtime: "bun", service: "api", status: "UNHEALTHY" },
    { pid: 0, runtime: "bun", service: "offline" },
  ] as agentapi.JavaAppInstance[];
  const data = { ...snapshot, instances: [row, { ...row, pid: 124, component: "bun" }] };
  const view = componentView(java, data, false, watched);
  expect(view).toEqual(componentView(java, data));
  expect(view.groups.get("123")).toEqual([row]);
  expect(filterInstances([row], "orders")).toEqual([row]);
  expect(filterInstances([row], "app.jar")).toEqual([row]);
  const bun = componentView({ ...java, id: "bun" }, data, false, watched);
  expect(bun.groups.get("api")?.[0].watchService).toBe("api");
  expect(bun.groups.get("api")?.[0].status).toBe("unhealthy");
  expect(bun.groups.get("offline")?.[0].status).toBe("stopped");
});

test("同名 JVM 曲线按进程隔离，PID 复用后重新采样，过期记录清除", () => {
  const first = { ...instance, name: "orders", start: "10", cpu: 2, rss: 20 };
  const other = { ...first, pid: 124, cpu: 7 };
  const initial = javaSamples(new Map(), [first, other, { ...other, pid: 125, start: "" }], 1000);
  expect(initial.size).toBe(2);
  const updated = javaSamples(initial, [{ ...first, cpu: 3 }, other], 11000);
  expect(updated.get("123:10")?.map((p) => p.cpu)).toEqual([2, 3]);
  expect(updated.get("124:10")?.map((p) => p.cpu)).toEqual([7, 7]);
  const next = javaSamples(updated, [{ ...first, start: "99" }, other], 3601000);
  expect(next.has("123:10")).toBe(false);
  expect(next.get("123:99")).toHaveLength(1);
  expect(next.get("124:10")?.map((p) => p.time)).toEqual([11000, 3601000]);
  expect(javaSamples(next, [], 3611000).size).toBe(0);
});

test("Java 卡片区分已订阅离线、实例不足、正常与采集失败", () => {
  const rules = [{ key: "spring:orders", minimum: 2 }] as import("../src/api").notifysubs.JavaSubscription[];
  const first = { ...instance, javaKey: rules[0].key };
  const view = (instances: Instance[], javaError = "") =>
    componentView(java, { ...snapshot, instances, javaError }, false, undefined, rules);
  expect(view([]).status).toBe("订阅离线");
  expect(view([first]).status).toBe("实例不足");
  expect(view([first, { ...first, pid: 124 }]).status).toBe("运行中");
  expect(view([], "未找到 jps").status).toBe("检测失败");
});
