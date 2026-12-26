import { describe, expect, test } from "bun:test";
import {
  isCpuAlert,
  isResourceAlertKind,
  normalizeAlertLevels,
  summarizeDisks,
} from "../src/utils/alerts";
import {
  buildRailGroups,
  groupRailKey,
  railOrderOf,
  reorderRailGroups,
} from "../src/utils/railGroups";
import { openHostNav } from "../src/react/state/host-navigation";
import { formatErr } from "../src/utils/format";
import { sunburstCrumbsFromTree } from "../src/react/components/storage/sunburst-tree";
import { paletteTokens, type ColorTheme, type PaletteMode } from "../src/react/lib/color-palettes";
import { panelConfigNeedsAttention } from "../src/react/lib/panel-config-overview";
import { agentRepairFor } from "../src/utils/agentFleetCheck";
import { appAlertKind, parseAppAlertKind } from "../src/utils/watchServices";
import { buildIncidents } from "../src/react/lib/alert-incidents";
import { reconcileHostRows } from "../src/utils/hostRows";

// Deterministic PRNG (Mulberry32) so property tests are 100% reproducible.
function makeRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, min: number, max: number) {
  return min + Math.floor(rng() * (max - min + 1));
}

function shuffle<T>(rng: () => number, arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

describe("Historical Bug Property Tests (Frontend T1–T11)", () => {
  // T1: commits 58286b9 & 1478a4e
  test("T1 [58286b9, 1478a4e]: physical-disk priority, permutation invariance & CPU>=90% boundary", () => {
    const rng = makeRng(582869);
    const GB = 1024 ** 3;
    for (let i = 0; i < 120; i++) {
      const physCount = randInt(rng, 1, 4);
      const mountCount = randInt(rng, 1, 5);
      const phys: any[] = [];
      for (let p = 0; p < physCount; p++) {
        const total = randInt(rng, 50, 1000) * GB;
        const used = Math.floor(total * rng());
        phys.push({
          kind: "disk",
          filesystem: `/dev/nvme${p}n1`,
          mount: `/dev/nvme${p}n1`,
          total,
          used,
          avail: total - used,
          percent: (used / total) * 100,
        });
      }
      const mounts: any[] = [];
      for (let m = 0; m < mountCount; m++) {
        const total = randInt(rng, 10, 500) * GB;
        const used = Math.floor(total * rng());
        mounts.push({
          kind: "mount",
          filesystem: `/dev/vda${m + 1}`,
          mount: m === 0 ? "/" : `/data${m}`,
          total,
          used,
          avail: total - used,
          percent: (used / total) * 100,
        });
      }

      const s1 = summarizeDisks([...phys, ...mounts]);
      const s2 = summarizeDisks(shuffle(rng, [...phys, ...mounts]));
      const sPhysOnly = summarizeDisks(phys);
      expect(s1).not.toBeNull();
      expect(s1!.scope).toBe("disk");
      // Adding or permuting mounts must NEVER alter physical summary totals.
      expect(s1!.total).toBe(sPhysOnly!.total);
      expect(s1!.used).toBe(sPhysOnly!.used);
      expect(s2!.total).toBe(s1!.total);
      expect(s2!.used).toBe(s1!.used);
      expect(s1!.percent).toBeGreaterThanOrEqual(0);
      expect(s1!.percent).toBeLessThanOrEqual(100.0001);

      // Default CPU danger alert boundary (>= 90% in commit 1478a4e, configurable via bands).
      const below = 89.99 * rng();
      const atOrAbove = 95 + 5 * rng();
      expect(isCpuAlert({ cpuPercent: below } as any, { warn: 80, danger: 90, warnGb: 10, dangerGb: 5 })).toBe(false);
      expect(isCpuAlert({ cpuPercent: 90 } as any, { warn: 80, danger: 90, warnGb: 10, dangerGb: 5 })).toBe(true);
      expect(isCpuAlert({ cpuPercent: atOrAbove } as any)).toBe(true);
    }

    // normalizeAlertLevels always produces valid subset of ["warn","danger"] without duplicates.
    for (const raw of [null, undefined, [], ["danger"], ["warn", "danger", "warn"], ["bogus", "warn"]]) {
      const norm = normalizeAlertLevels(raw);
      expect(new Set(norm).size).toBe(norm.length);
      for (const lv of norm) expect(["warn", "danger"]).toContain(lv);
    }
  });

  // T2: commits 00ed0bc, 41a0b4b, a3bc1db
  test("T2 [00ed0bc, 41a0b4b, a3bc1db]: appAlertKind round-trips", () => {
    const rng = makeRng(4104);
    for (let i = 0; i < 100; i++) {
      // appAlertKind / parseAppAlertKind lossless round-trip.
      const svc = `svc-${i}-${randInt(rng, 1, 99)}`;
      expect(parseAppAlertKind(appAlertKind(svc))).toBe(svc);
    }
  });

  // T3: commits cb4b70f & 076eaf7
  test("T3 [cb4b70f, 076eaf7]: rail grouping collision freedom, bijection, and order round-trip", () => {
    const rng = makeRng(7607);
    const pool = ["prod", "staging", "web", "db", "edge", "alpha"];
    for (let i = 0; i < 120; i++) {
      // Deliberately overlap host names and group IDs!
      const groups = pool.slice(0, randInt(rng, 1, 4));
      const hosts = pool.slice(0, randInt(rng, 1, pool.length));
      const owner: Record<string, string> = {};
      for (const h of hosts) {
        owner[h] = rng() < 0.75 ? groups[randInt(rng, 0, groups.length - 1)] : "";
      }
      const openedHosts = hosts;
      const visitedGroups = groups;

      const items = buildRailGroups({
        openedHosts,
        visitedGroupIds: visitedGroups,
        railOrder: [],
        groupIdOf: (h) => owner[h] || "",
        ungroupedId: "__ungrouped__",
      });

      // Every opened host appears exactly once.
      const flatHosts: string[] = [];
      const seenGroups = new Set<string>();
      for (const item of items) {
        if (item.kind === "group") {
          expect(item.key).toBe(groupRailKey(item.id));
          expect(seenGroups.has(item.id)).toBe(false);
          seenGroups.add(item.id);
          for (const h of item.hosts) {
            expect(owner[h]).toBe(item.id);
            flatHosts.push(h);
          }
        } else {
          flatHosts.push(item.name);
        }
      }
      expect(flatHosts.sort()).toEqual([...openedHosts].sort());
      for (const g of visitedGroups) {
        expect(seenGroups.has(g)).toBe(true);
      }

      // Order round-trip idempotency.
      const order = railOrderOf(items);
      const rebuilt = buildRailGroups({
        openedHosts,
        visitedGroupIds: visitedGroups,
        railOrder: order,
        groupIdOf: (h) => owner[h] || "",
        ungroupedId: "__ungrouped__",
      });
      expect(railOrderOf(rebuilt)).toEqual(order);

      // Group drag preserves exact set of groups and host memberships.
      if (groups.length >= 2) {
        const fromKey = groupRailKey(groups[0]);
        const targetKey = groupRailKey(groups[groups.length - 1]);
        const moved = reorderRailGroups(items, fromKey, { key: targetKey, before: rng() < 0.5 });
        const movedHosts: string[] = [];
        for (const it of moved) {
          if (it.kind === "group") movedHosts.push(...it.hosts);
          else movedHosts.push(it.name);
        }
        expect(movedHosts.sort()).toEqual([...openedHosts].sort());
      }
    }
  });

  // T4: commit a17544b
  test("T4 [a17544b]: per-host tool memory isolation and no duplicate openedHosts", () => {
    const rng = makeRng(17544);
    const hosts = ["h1", "h2", "h3", "h4", "h5"];
    const tools = ["overview", "monitor", "files", "apps", "network", "packages", "docker"] as const;

    let state: {
      workspace: string;
      view: string;
      activeHost: string;
      activeGroupId: string;
      activeTool: string;
      openedHosts: string[];
      hostTools: Record<string, string>;
    } = {
      workspace: "remote",
      view: "hosts",
      activeHost: "",
      activeGroupId: "",
      activeTool: "overview",
      openedHosts: [],
      hostTools: {},
    };
    const expectedTool: Record<string, string> = {};

    for (let step = 0; step < 150; step++) {
      const h = hosts[randInt(rng, 0, hosts.length - 1)];
      const explicitTool = rng() < 0.5 ? tools[randInt(rng, 0, tools.length - 1)] : undefined;
      state = openHostNav(state, h, explicitTool);
      if (explicitTool) {
        expectedTool[h] = explicitTool;
      } else if (!expectedTool[h]) {
        expectedTool[h] = "overview";
      }
      expect(state.activeHost).toBe(h);
      expect(state.activeTool).toBe(expectedTool[h]);
      expect(new Set(state.openedHosts).size).toBe(state.openedHosts.length);
    }
  });

  // T5: commit 56ebce9
  test("T5 [56ebce9]: reconcileHostRows preserves exact unique group set without empty rows", () => {
    const rng = makeRng(56069);
    for (let i = 0; i < 100; i++) {
      const n = randInt(rng, 1, 10);
      const ids = Array.from({ length: n }, (_, k) => `g-${k}`);
      const saved: string[][] = [
        shuffle(rng, ids).slice(0, randInt(rng, 0, n)),
        ["stale-id", ids[0]],
        [],
      ];
      const rows = reconcileHostRows(saved, ids);
      for (const row of rows) expect(row.length).toBeGreaterThan(0);
      const flat = rows.flat();
      expect(flat.sort()).toEqual([...ids].sort());
    }
  });

  // T6: commit 6c53f22
  test("T6 [6c53f22]: formatErr never yields [object Object] for message-bearing errors and never throws", () => {
    const rng = makeRng(65322);
    for (let i = 0; i < 100; i++) {
      const msg = `连接超时 #${randInt(rng, 1, 9999)}`;
      expect(formatErr(msg)).toBe(msg);
      expect(formatErr(new Error(msg))).toBe(msg);
      expect(formatErr({ message: msg })).toBe(msg);
      expect(formatErr({ message: msg })).not.toContain("[object Object]");
    }
    expect(formatErr(null)).toBe("未知错误");
    expect(formatErr(undefined)).toBe("未知错误");
    const circ: any = {};
    circ.self = circ;
    expect(() => formatErr(circ)).not.toThrow();
  });

  // T7: commits a3277e5, a4cd69f, 9a0a6f1
  test("T7 [a3277e5, a4cd69f, 9a0a6f1]: all color palettes have complete token sets and distinct selection color", () => {
    const themes: ColorTheme[] = ["classic", "malt"];
    const modes: PaletteMode[] = ["light", "dark"];
    const classicKeys = Object.keys(paletteTokens("light", "classic")).sort();

    for (const theme of themes) {
      const lightKeys = Object.keys(paletteTokens("light", theme)).sort();
      const darkKeys = Object.keys(paletteTokens("dark", theme)).sort();
      expect(lightKeys).toEqual(darkKeys);
      for (const mode of modes) {
        const tokens = paletteTokens(mode, theme);
        // Every classic semantic token is defined in every theme & mode.
        for (const k of classicKeys) {
          expect(tokens[k as `--${string}`]?.trim().length, `${theme}/${mode}/${k}`).toBeGreaterThan(0);
        }
        // Selection highlight must never equal input/surface background.
        expect(tokens["--color-selection"]).not.toBe(tokens["--color-bg"]);
        expect(tokens["--color-selection"]).not.toBe(tokens["--color-surface"]);
      }
    }
  });

  // T8: commits 51a3fb4 & ba14c29
  test("T8 [51a3fb4, ba14c29]: panelConfigNeedsAttention disjunction & agentRepairFor completeness", () => {
    const bools = [false, true];
    for (const configStale of bools) {
      for (const drift of bools) {
        for (const needsReview of bools) {
          const got = panelConfigNeedsAttention({ configStale, drift, needsReview } as any);
          expect(got).toBe(configStale || drift || needsReview);
        }
      }
    }
    expect(panelConfigNeedsAttention(undefined)).toBe(false);

    // Healthy & version-matched => none; missing/outdated/unhealthy => install or upgrade.
    expect(
      agentRepairFor({ binaryState: "installed", agentVersion: "0.3.0", items: [] } as any, "0.3.0"),
    ).toBe("none");
    expect(
      agentRepairFor({ binaryState: "missing", agentVersion: "", items: [] } as any, "0.3.0"),
    ).toBe("install");
    expect(
      agentRepairFor({ binaryState: "installed", agentVersion: "0.2.9", items: [] } as any, "0.3.0"),
    ).toBe("upgrade");
    expect(
      agentRepairFor(
        { binaryState: "installed", agentVersion: "0.3.0", items: [{ key: "service", ok: false }] } as any,
        "0.3.0",
      ),
    ).toBe("upgrade");
  });

  // T10: commit a3bc1db
  test("T10 [a3bc1db]: incident keeps exact kind even when host contains dashes/dots", () => {
    const rng = makeRng(3101);
    const kinds = ["cpu", "mem", "disk", "load", "net", "diskio", "conn"] as const;
    for (let i = 0; i < 120; i++) {
      const host = `prod-cn-${randInt(rng, 1, 99)}.example.com`;
      const kind = kinds[randInt(rng, 0, kinds.length - 1)];
      const id = `${host}|${kind}`;
      const [incident] = buildIncidents([{
        id, incidentId: id, host, kind, state: "down", at: Date.now(), title: "", detail: "",
        metric: "", value: "", threshold: "", peak: "", level: "", stage: "", service: "", channels: [], read: false,
      }]);
      expect(incident.host).toBe(host);
      expect(incident.kind).toBe(kind);
      expect(isResourceAlertKind(incident.kind)).toBe(kind !== "conn");
    }
    expect(isResourceAlertKind("unknown-kind")).toBe(false);
  });

  // T11 (bonus): commit 36b2ae4
  test("T11 [36b2ae4]: POSIX & Windows disk breadcrumb round-trip and root fixed-point", () => {
    const rng = makeRng(3624);
    const segs = ["Users", "Projects", "var", "log", "data-01", "Program Files"];
    for (let i = 0; i < 100; i++) {
      const depth = randInt(rng, 1, 5);
      const chosen = Array.from({ length: depth }, () => segs[randInt(rng, 0, segs.length - 1)]);
      for (const [path, sep] of [["/", "/"], ["C:\\", "\\"]]) {
        const root = { path, name: path, size: 10 };
        const target = path + chosen.join(sep);
        const crumbs = sunburstCrumbsFromTree(root, target);
        expect(crumbs[crumbs.length - 1]?.path).toBe(target);
        expect(crumbs[crumbs.length - 2]?.path).toBe(path + chosen.slice(0, -1).join(sep));
        expect(sunburstCrumbsFromTree(root, path).map(item => item.path)).toEqual([path]);
      }
    }
  });
});
