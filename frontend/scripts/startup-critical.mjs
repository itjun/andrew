// 统计冷启动关键路径 JS/CSS：入口静态闭包 → settings hydrate 闭包 → App 闭包。
// 用法：bun scripts/startup-critical.mjs [distDir]
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const dist = process.argv[2] || "dist";
const assets = join(dist, "assets");
const files = new Set(readdirSync(assets));
const read = (name) => readFileSync(join(assets, name), "utf8");

function staticImports(name) {
  const src = read(name);
  const out = new Set();
  for (const m of src.matchAll(/(?:import|export)\s*(?:[\w$*{}\s,]*?from\s*)?["']\.\/([^"']+\.js)["']/g)) {
    out.add(m[1]);
  }
  return [...out];
}

function closure(roots) {
  const seen = new Set();
  const stack = [...roots];
  while (stack.length) {
    const name = stack.pop();
    if (seen.has(name) || !files.has(name)) continue;
    seen.add(name);
    stack.push(...staticImports(name));
  }
  return seen;
}

function dynamicImportOf(fromChunk, prefix) {
  const names = [...read(fromChunk).matchAll(/import\(`\.\/([^`]+\.js)`\)/g)].map((m) => m[1]);
  return names.find((name) => new RegExp(`^${prefix}-[\\w-]{8}\\.js$`).test(name)) || null;
}

function mapDepsFor(fromChunk, target) {
  const src = read(fromChunk);
  const list = src.match(/m\.f=\[([^\]]*)\]/);
  if (!list) return [];
  const deps = [...list[1].matchAll(/"assets\/([^"]+)"/g)].map((m) => m[1]);
  const call = src.match(new RegExp(`import\\(\`\\./${target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\`\\)[\\s\\S]*?__vite__mapDeps\\(\\[([\\d,]*)\\]\\)`));
  if (!call) return [];
  return call[1].split(",").filter(Boolean).map((i) => deps[Number(i)]);
}

const html = readFileSync(join(dist, "index.html"), "utf8");
const entry = html.match(/<script type="module"[^>]*src="\/assets\/([^"]+)"/)[1];
const htmlPreload = [...html.matchAll(/rel="modulepreload"[^>]*href="\/assets\/([^"]+)"/g)].map((m) => m[1]);

const settings = dynamicImportOf(entry, "settings");
const app = dynamicImportOf(entry, "App");

const stages = [
  ["entry", closure([entry])],
  ["settings-hydrate", settings ? closure([settings]) : new Set()],
  ["app", app ? closure([app]) : new Set()],
];

const size = (name) => statSync(join(assets, name)).size;
const gz = (name) => gzipSync(readFileSync(join(assets, name))).length;
const kb = (n) => (n / 1024).toFixed(1);

const critical = new Set();
console.log(`dist\t${dist}`);
console.log(`index.html modulepreload\t${htmlPreload.join(",")}`);
for (const [label, set] of stages) {
  const added = [...set].filter((n) => !critical.has(n));
  added.forEach((n) => critical.add(n));
  console.log(`${label}\t+${added.map((n) => `${n}(${kb(size(n))}KB)`).join(", ") || "-"}`);
}
if (app) {
  const deps = mapDepsFor(entry, app);
  console.log(`App __vite__mapDeps\t${deps.join(",")}`);
  const appDepsJs = deps.filter((d) => d.endsWith(".js"));
  console.log(`App mapDeps JS\t${kb(appDepsJs.reduce((s, n) => s + size(n), 0))}KB`);
}
const all = [...critical];
const raw = all.reduce((s, n) => s + size(n), 0);
const gzip = all.reduce((s, n) => s + gz(n), 0);
console.log(`critical JS chunks\t${all.length}`);
console.log(`critical JS raw\t${kb(raw)}KB`);
console.log(`critical JS gzip\t${kb(gzip)}KB`);
console.log(`has echarts\t${all.some((n) => /^(?:echarts|chart-modules)-/.test(n))}`);
console.log(`has codemirror\t${all.some((n) => n.startsWith("codemirror-"))}`);
