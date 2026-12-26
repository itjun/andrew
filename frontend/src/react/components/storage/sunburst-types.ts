/** 扇形图通用树节点（本机 StorageNode / 远程 DiskTreeNode 对齐）。 */
export type SunburstNode = {
  key?: string;
  color?: string;
  delay?: number;
  span?: number;
  name: string;
  path: string;
  size: number;
  isDir?: boolean;
  isAggregate?: boolean;
  /** 本轮已按完整环数查询过此目录，实际层数可以更少。 */
  isSubtreeLoaded?: boolean;
  freeBytes?: number;
  children?: SunburstNode[] | null;
};

export type SunburstSegKind = "node" | "group" | "free";

export type SunburstSeg = {
  key: string;
  name: string;
  path: string;
  size: number;
  delay?: number;
  span?: number;
  a0: number;
  a1: number;
  depth: number;
  color: string;
  kind: SunburstSegKind;
  members?: SunburstNode[];
  /** 可下钻的子节点（目录且有 children） */
  drill?: SunburstNode;
  /** 没有更深的子扇区，从本环内缘铺到最外缘，轮廓才是正圆。 */
  toRim?: boolean;
};

export type SunburstGeometry = {
  r0: number;
  ring: number;
};

export const SUNBURST_RINGS = 4;
export const SUNBURST_MIN_PX = 4;
