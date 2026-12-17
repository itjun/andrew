import type { agentapi, main, notifysubs } from "@/api";

export type Instance = main.ComponentInstance & { watchService?: string };
const runtimes = new Set(["java", "node", "bun", "go", "python"]);
const tools = new Set(["cpp", "rust"]);

// 旧版 Bun 监视也支持 Node 进程。只在这两种组件中补充原有的状态和曲线入口。
function withBunWatch(id: string, rows: Instance[], watched: agentapi.JavaAppInstance[]) {
  const services = watched.filter((w) => w.runtime === "bun" && w.service);
  const byPID = new Map(services.filter((w) => w.pid > 0).map((w) => [w.pid, w]));
  const result: Instance[] = rows.map((row) => {
    const w = byPID.get(row.pid);
    if (!w) return row;
    return {
      ...row, name: w.service, project: w.service, watchService: w.service,
      entry: w.jarPath || row.entry, launch: w.screen ? "screen " + w.screen : row.launch,
      status: w.status === "UNHEALTHY" ? "unhealthy" : row.status,
    };
  });
  if (id === "bun") {
    for (const w of services) {
      if (w.pid > 0) continue;
      result.push({
        component: id, name: w.service, project: w.service, status: "stopped",
        pid: 0, start: "", startedAt: 0, elapsed: 0, user: "", cpu: 0, rss: 0, ports: [],
        launch: "", entry: "", workDir: "", containerId: "", image: "",
      });
    }
  }
  return result;
}

export type ProcessSample = { time: number; cpu: number; rss: number };

export function javaSamples(previous: Map<string, ProcessSample[]>, rows: Instance[], time: number) {
  const next = new Map<string, ProcessSample[]>();
  for (const row of rows) {
    if (row.component !== "java" || !row.start || row.pid <= 0) continue;
    const key = instanceKey(row);
    const points = previous.get(key) ?? [];
    const recent = points.filter((p) => p.time > time - 3600000 && p.time < time).slice(-359);
    next.set(key, [...recent, { time, cpu: row.cpu, rss: row.rss }]);
  }
  return next;
}

export function componentView(item: main.AppStoreItemView, snapshot?: main.ComponentSnapshot, isError = false, watched?: agentapi.JavaAppInstance[], javaRules: notifysubs.JavaSubscription[] = []) {
  const isJava = item.id === "java";
  let rows = (snapshot?.instances ?? []).filter((row) => row.component === item.id && (!isJava || row.pid > 0));
  if (watched && (item.id === "bun" || item.id === "node")) rows = withBunWatch(item.id, rows, watched);
  const groups = new Map<string, Instance[]>();
  for (const row of rows) {
    const key = isJava ? String(row.pid) : row.project;
    const instances = groups.get(key) ?? [];
    instances.push(row);
    groups.set(key, instances);
  }
  const isRuntime = runtimes.has(item.id);
  const isTool = tools.has(item.id);
  const isDocker = item.id === "docker";
  const container = !isDocker && rows.find((row) => row.containerId);
  // Go 编译产物可以独立运行，不能由进程反推主机装有编译器。
  const isInstalled = item.installed === "installed" || (!!container && !isRuntime)
    || (isDocker && snapshot?.dockerState === "running");
  const hasActivity = rows.some((row) => row.pid > 0 || row.status === "unhealthy");
  const methods = new Set(item.installedMethods);
  if (container) methods.add("Docker");
  const image = container ? container.image.split("/").pop() : "";
  const version = item.installedVersion || (image?.includes(":") ? image.split(":")[1] : "");
  const active = rows.filter((row) => row.pid > 0 || row.status === "running");
  const javaError = isJava ? snapshot?.javaError : undefined;
  const isFailed = isError || !!javaError || !!(item.id === "go" && snapshot?.goError) ||
    (snapshot?.dockerState === "unknown" && (isDocker || (!isRuntime && !isTool && !active.length)));
  let status = item.installed === "unknown" ? "检测失败" : "未安装";
  let count = javaError || "";
  if (isTool && isInstalled) status = "已安装";
  else if (!isTool && isFailed) status = "检测失败";
  else if (isInstalled || hasActivity) {
    if (!snapshot) status = "检测中";
    else if (rows.some((r) => r.status === "unhealthy") || (isDocker && snapshot.dockerState === "unhealthy")) status = "健康异常";
    else if (isDocker) status = snapshot.dockerState === "running" ? "运行中" : "已停止";
    else if (active.length) status = "运行中";
    else if (isRuntime && !rows.length) status = "空闲";
    else status = "已停止";
    if (snapshot) {
      if (isJava) count = groups.size + " 个进程";
      else if (isRuntime) {
        const stopped = [...groups.values()].filter((instances) => instances.every((row) => row.status === "stopped")).length;
        count = groups.size + " 个应用" + (stopped ? "，" + stopped + " 个已停止" : "");
      }
      else if (isDocker) count = active.length + " 运行中，" + rows.filter((r) => r.status === "stopped").length + " 已停止";
      else count = active.length + " 个运行实例";
    }
  }
  if (isJava && snapshot && !isFailed && javaRules.length) {
    const instances = new Map<string, number>();
    for (const row of rows) {
      if (row.javaKey) instances.set(row.javaKey, (instances.get(row.javaKey) ?? 0) + 1);
    }
    const offline = javaRules.filter((r) => !instances.has(r.key)).length;
    const short = javaRules.filter((r) => (instances.get(r.key) ?? 0) < r.minimum).length - offline;
    if (offline) status = offline === javaRules.length ? "订阅离线" : "部分离线";
    else if (short) status = "实例不足";
    count = groups.size + " 个进程" + (offline ? " · " + offline + " 个应用离线" : "") + (short ? " · " + short + " 个应用实例不足" : "");
  }
  return { ...item, groups, isRuntime, isTool, isInstalled, hasActivity, methods: [...methods], version, status, count };
}

export type ComponentView = ReturnType<typeof componentView>;

export function uninstallPrompt(item: ComponentView, os: string, arch: string) {
  const version = item.version.match(/\d+(?:\.\d+){1,3}/)?.[0] ?? "";
  const info = [item.name, version, item.methods.join("、")].filter(Boolean).join(" ");
  const impact = item.isTool ? "" : "监测结果为" + item.status + "，" + (item.count || "关联数量未知") + "。";
  return "请帮我评估如何在 " + os + "（" + arch + "）上卸载 " + info + "。" + impact +
    "请先核实安装来源、关联应用、依赖和数据目录，说明可能的停机影响、备份与恢复方法。保留业务数据和配置，等我确认后再执行。";
}

export function filterInstances(rows: Instance[], search: string) {
  const term = search.trim().toLowerCase();
  if (!term) return rows;
  return rows.filter((row) => [row.name, row.entry, row.workDir, row.image, row.pid ? String(row.pid) : "", ...(row.ports ?? [])]
    .some((value) => value?.toLowerCase().includes(term)));
}

export function instanceKey(row: Instance) {
  if (row.bootId && row.pid) return `${row.bootId}:${row.pid}:${row.start}`;
  return row.pid ? `${row.pid}:${row.start}` : row.containerId || row.project;
}

export function listenPorts(row: Instance) {
  return [...new Set(row.ports?.map((value) => value.match(/:(\d+)$/)?.[1] || value))].join(", ");
}

export function instancePath(row: Instance) {
  if (row.component === "docker") return row.image;
  if (row.component !== "java" || row.entry.startsWith("/")) return row.entry || row.workDir;
  if (!row.entry.toLowerCase().endsWith(".jar")) return row.workDir;
  return row.workDir ? row.workDir.replace(/\/$/, "") + "/" + row.entry : row.entry;
}
