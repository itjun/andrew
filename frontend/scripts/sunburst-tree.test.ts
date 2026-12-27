import { describe, expect, test } from "bun:test";
import {
  findSunburstNode,
  graftSunburstNode,
  sunburstChildDepth,
  sunburstCrumbsFromTree,
} from "../src/react/components/storage/sunburst-tree";
import { middleTruncatePath, splitStoragePath, storagePathBaseName } from "../src/utils/storagePath";
import type { SunburstNode } from "../src/react/components/storage/sunburst-types";

const sample: SunburstNode = {
  name: "本机",
  path: "",
  size: 100,
  isDir: true,
  children: [
    {
      name: "Users",
      path: "/Users",
      size: 80,
      isDir: true,
      children: [{ name: "a", path: "/Users/a", size: 50, isDir: true }],
    },
  ],
};

/** macOS 虚拟根：子节点直接是 home，树里没有独立的 Users 节点。 */
const macVirtualRoot: SunburstNode = {
  name: "本机",
  path: "",
  size: 200,
  isDir: true,
  children: [
    {
      name: "~",
      path: "/Users/itjun",
      size: 180,
      isDir: true,
      children: [
        {
          name: "Library",
          path: "/Users/itjun/Library",
          size: 100,
          isDir: true,
          children: [
            {
              name: "Caches",
              path: "/Users/itjun/Library/Caches",
              size: 40,
              isDir: true,
              children: [
                {
                  name: "Release",
                  path: "/Users/itjun/Library/Caches/Release",
                  size: 20,
                  isDir: true,
                  children: [{ name: "obj.target", path: "/Users/itjun/Library/Caches/Release/obj.target", size: 10, isDir: true }],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

const winRoot: SunburstNode = {
  name: "本机",
  path: "",
  size: 500,
  isDir: true,
  children: [
    {
      name: "~",
      path: "C:\\Users\\itjun",
      size: 200,
      isDir: true,
      children: [
        {
          name: "Documents",
          path: "C:\\Users\\itjun\\Documents",
          size: 80,
          isDir: true,
          children: [{ name: "Work", path: "C:\\Users\\itjun\\Documents\\Work", size: 40, isDir: true }],
        },
      ],
    },
    {
      name: "D:\\",
      path: "D:\\",
      size: 300,
      isDir: true,
      children: [{ name: "Games", path: "D:\\Games", size: 250, isDir: true }],
    },
  ],
};

describe("sunburst-tree", () => {
  test("find / graft / depth / crumbs", () => {
    expect(findSunburstNode(sample, "/Users")?.name).toBe("Users");
    expect(sunburstChildDepth(sample)).toBe(2);

    const grafted = graftSunburstNode(sample, "/Users/a", {
      name: "~",
      path: "/Users/a",
      size: 50,
      isDir: true,
      children: [{ name: "Lib", path: "/Users/a/Lib", size: 40, isDir: true }],
    });
    expect(findSunburstNode(grafted, "/Users/a")?.name).toBe("~");
    expect(findSunburstNode(grafted, "/Users/a/Lib")?.size).toBe(40);
    expect(sunburstChildDepth(findSunburstNode(grafted, "/Users/a")!)).toBe(1);

    const crumbs = sunburstCrumbsFromTree(grafted, "/Users/a/Lib");
    expect(crumbs.map((c) => c.name)).toEqual(["本机", "Users", "~", "Lib"]);
  });

  test("补齐子目录只替换本分支，保留其余盘符和已有目录信息", () => {
    const path = "D:\\Games";
    const next = graftSunburstNode(winRoot, path, { name: "", path, size: 0, children: [] });
    expect(next.children![0]).toBe(winRoot.children![0]);
    expect(findSunburstNode(next, path)).toMatchObject({ name: "Games", size: 250, isDir: true, isSubtreeLoaded: true });
    expect(findSunburstNode(winRoot, path)?.isSubtreeLoaded).toBeUndefined();
    expect(graftSunburstNode(next, "/missing", sample)).toBe(next);
  });

  test("macOS virtual root crumbs skip fake Users", () => {
    const crumbs = sunburstCrumbsFromTree(
      macVirtualRoot,
      "/Users/itjun/Library/Caches/Release/obj.target",
    );
    expect(crumbs.map((c) => c.name)).toEqual(["本机", "~", "Library", "Caches", "Release", "obj.target"]);
    expect(crumbs.some((c) => c.name === "Users" && c.path === "/Users")).toBe(false);
  });

  test("Windows backslash crumbs keep drive roots", () => {
    const cCrumbs = sunburstCrumbsFromTree(winRoot, "C:\\Users\\itjun\\Documents\\Work");
    expect(cCrumbs.map((c) => c.name)).toEqual(["本机", "~", "Documents", "Work"]);
    expect(cCrumbs.map((c) => c.path)).toEqual([
      "",
      "C:\\Users\\itjun",
      "C:\\Users\\itjun\\Documents",
      "C:\\Users\\itjun\\Documents\\Work",
    ]);

    const dCrumbs = sunburstCrumbsFromTree(winRoot, "D:\\Games");
    expect(dCrumbs.map((c) => c.name)).toEqual(["本机", "D:\\", "Games"]);
    expect(dCrumbs.map((c) => c.path)).toEqual(["", "D:\\", "D:\\Games"]);
  });

  test("splitStoragePath and base name", () => {
    expect(splitStoragePath("/var/log")).toEqual({ rootPrefix: "/", parts: ["var", "log"], sep: "/" });
    expect(splitStoragePath("C:\\Users\\a")).toEqual({
      rootPrefix: "C:\\",
      parts: ["Users", "a"],
      sep: "\\",
    });
    expect(splitStoragePath("D:\\")).toEqual({ rootPrefix: "D:\\", parts: [], sep: "\\" });
    expect(storagePathBaseName("D:\\")).toBe("D:\\");
    expect(storagePathBaseName("C:\\Users\\a")).toBe("a");
  });

  test("UNC 共享根不可拆成服务器层，POSIX 文件名中的反斜杠不是分隔符", () => {
    expect(splitStoragePath("\\\\server\\share\\folder/sub")).toEqual({
      rootPrefix: "\\\\server\\share\\", parts: ["folder", "sub"], sep: "\\",
    });
    expect(storagePathBaseName("\\\\server\\share\\")).toBe("\\\\server\\share\\");
    expect(splitStoragePath("/home/a\\b/c")).toEqual({ rootPrefix: "/", parts: ["home", "a\\b", "c"], sep: "/" });
  });

  test("middleTruncatePath keeps ends on unix and windows", () => {
    const unix = "/Users/itjun/Library/Caches/com.apple.app/Release/obj.target";
    const truncated = middleTruncatePath(unix, 36);
    expect(truncated.length).toBeLessThanOrEqual(36);
    expect(truncated.startsWith("/Users")).toBe(true);
    expect(truncated.endsWith("obj.target")).toBe(true);
    expect(truncated.includes("…")).toBe(true);

    const win = "C:\\Users\\itjun\\AppData\\Local\\Cursor\\User\\workspaceStorage\\abc\\obj.target";
    const winTrunc = middleTruncatePath(win, 40);
    expect(winTrunc.length).toBeLessThanOrEqual(40);
    expect(winTrunc.startsWith("C:\\")).toBe(true);
    expect(winTrunc.endsWith("obj.target")).toBe(true);
    expect(winTrunc.includes("…")).toBe(true);

    expect(middleTruncatePath("C:\\Users\\a", 80)).toBe("C:\\Users\\a");
  });
});
