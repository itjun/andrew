import {
  sunburstAggregateColor,
  sunburstFreeColor,
  decorateTree,
} from "./sunburst-colors";
import {
  SUNBURST_MIN_PX,
  SUNBURST_RINGS,
  type SunburstGeometry,
  type SunburstNode,
  type SunburstSeg,
} from "./sunburst-types";

const TAU = Math.PI * 2;

export function sunburstGeometry(size: number, rings = SUNBURST_RINGS): SunburstGeometry {
  const radius = size / 2;
  const r0 = radius * 0.32;
  const ring = (radius - r0) / Math.max(rings, 1);
  return { cx: radius, cy: radius, r0, ring };
}

export function sunburstRadii(geo: SunburstGeometry, depth: number): { inner: number; outer: number } {
  const d = Math.max(0, depth);
  if (d < 1) {
    return { inner: 0, outer: geo.r0 };
  }
  const inner = geo.r0 + (d - 1) * geo.ring;
  return { inner, outer: inner + geo.ring };
}

/** 可用空间扇区铺满全部环，避免外环留白让圆看起来缺一块。 */
export function sunburstFreeRadii(geo: SunburstGeometry, rings = SUNBURST_RINGS): { inner: number; outer: number } {
  return { inner: geo.r0, outer: geo.r0 + Math.max(rings, 1) * geo.ring };
}

export function layoutSunburst(
  root: SunburstNode,
  geo: SunburstGeometry,
  rings = SUNBURST_RINGS,
  freeBytes = 0,
): SunburstSeg[] {
  const out: SunburstSeg[] = [];
  if (!root.children?.[0]?.color) root = decorateTree(root, false, new Map());
  const kids = [...(root.children || [])].filter((c) => (c.size || 0) > 0);
  const used = kids.reduce((s, c) => s + (c.size || 0), 0) || root.size || 0;
  // 只认调用方传入的可用字节。界面不画可用空间，传入 0 时铺满已用，不回退节点上的 freeBytes。
  const free = Math.max(0, freeBytes);
  const whole = Math.max(used + free, 1);

  out.push({
    key: `center:${root.path || root.name}`,
    name: root.name,
    path: root.path || "",
    size: used,
    a0: 0,
    a1: TAU,
    depth: 0,
    color: "var(--color-surface)",
    kind: "node",
  });

  if (used === 0 && free === 0) return out;

  if (free > 0) {
    const a0 = TAU * (used / whole);
    out.push({
      key: "free",
      name: "可用空间",
      path: "",
      size: free,
      a0,
      a1: TAU,
      depth: 1,
      color: sunburstFreeColor(),
      kind: "free",
    });
  }

  type Frame = {
    items: SunburstNode[];
    parentSize: number;
    a0: number;
    span: number;
    depth: number;
    parentPath: string;
  };
  const stack: Frame[] = [
    {
      items: kids,
      parentSize: Math.max(used, 1),
      a0: 0,
      span: TAU * (used / whole),
      depth: 1,
      parentPath: root.path || root.name,
    },
  ];

  while (stack.length) {
    const frame = stack.pop()!;
    if (out.length > 12_000) break;
    const { inner, outer } = sunburstRadii(geo, frame.depth);
    const midR = (inner + outer) / 2;
    const minAngle = SUNBURST_MIN_PX / Math.max(midR, 1);
    let a = frame.a0;
    const items = frame.items;
    for (let i = 0; i < items.length; i++) {
      const child = items[i];
      const ang = frame.span * ((child.size || 0) / frame.parentSize);
      if (ang < minAngle && i + 1 < items.length) {
        const rest = items.slice(i);
        const restSize = rest.reduce((s, n) => s + (n.size || 0), 0);
        const angRest = frame.span * (restSize / frame.parentSize);
        if (angRest >= minAngle * 0.6) {
          out.push({
            key: `group:${frame.parentPath}:${frame.depth}`,
            delay: child.delay,
            members: rest,
          name: `其余 ${rest.length} 项`,
            path: "",
            size: restSize,
            a0: a,
            a1: a + angRest,
            depth: frame.depth,
            color: sunburstAggregateColor(),
            kind: "group",
            toRim: true,
          });
        }
        break;
      }
      if (ang < minAngle * 0.25) break;

      const color = child.color!;
      const nextItems = (child.children || []).filter((c) => (c.size || 0) > 0);
      const canDrill = !!child.isDir && !child.isAggregate && nextItems.length > 0 && !!child.path;
      // 角太窄或已经是最外环时不再拆子项，这块就要铺到最外缘，不然外圈缺一块，圆看起来是扁的。
      const willOpen = canDrill && frame.depth < rings && ang > minAngle * 1.5;
      out.push({
        key: child.key || child.path || child.name,
        delay: child.delay,
        span: child.span,
        name: child.name,
        path: child.path || "",
        size: child.size || 0,
        a0: a,
        a1: a + ang,
        depth: frame.depth,
        color,
        kind: child.isAggregate ? "group" : "node",
        drill: canDrill ? child : undefined,
        toRim: !willOpen,
      });

      if (willOpen) {
        stack.push({
          items: nextItems,
          parentSize: Math.max(child.size || 1, 1),
          a0: a,
          span: ang,
          depth: frame.depth + 1,
          parentPath: child.path || `${frame.parentPath}/${child.name}`,
        });
      }
      a += ang;
    }
  }
  return out;
}

/** 新扇区从环的内缘长出。grow 0→1，缓动对齐 SquirrelDisk `ease`。 */
export function grownRadii(inner: number, outer: number, grow = 1) {
  const t = Math.min(1, Math.max(0, grow));
  const g = 1 - (1 - t) ** 3;
  return { inner, outer: inner + (outer - inner) * g };
}

export function segRadii(
  geo: SunburstGeometry,
  depth: number,
  opts?: { fullRings?: boolean; toRim?: boolean; rings?: number; grow?: number },
) {
  const rings = opts?.rings ?? SUNBURST_RINGS;
  const base = opts?.fullRings ? sunburstFreeRadii(geo, rings) : sunburstRadii(geo, depth);
  const rim = geo.r0 + Math.max(rings, 1) * geo.ring;
  const outer = opts?.toRim ? Math.max(base.outer, rim) : base.outer;
  const radii = { inner: base.inner, outer };
  if (opts?.grow == null || opts.fullRings) return radii;
  return grownRadii(radii.inner, radii.outer, opts.grow);
}

export function arcPath(
  geo: SunburstGeometry,
  depth: number,
  a0: number,
  a1: number,
  opts?: { fullRings?: boolean; rings?: number; inner?: number; outer?: number },
): string {
  const { inner, outer } =
    opts?.inner != null && opts?.outer != null
      ? { inner: opts.inner, outer: opts.outer }
      : opts?.fullRings
        ? sunburstFreeRadii(geo, opts.rings ?? SUNBURST_RINGS)
        : sunburstRadii(geo, depth);
  if (a1 - a0 >= TAU - 1e-6) {
    // 满环：两段半圆拼成
    const mid = a0 + Math.PI;
    return (
      ringSlice(geo.cx, geo.cy, inner, outer, a0, mid) +
      " " +
      ringSlice(geo.cx, geo.cy, inner, outer, mid, a0 + TAU)
    );
  }
  return ringSlice(geo.cx, geo.cy, inner, outer, a0, a1);
}

function polar(cx: number, cy: number, r: number, a: number): [number, number] {
  return [cx + Math.sin(a) * r, cy - Math.cos(a) * r];
}

function ringSlice(
  cx: number,
  cy: number,
  r0: number,
  r1: number,
  a0: number,
  a1: number,
): string {
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const [x0, y0] = polar(cx, cy, r1, a0);
  const [x1, y1] = polar(cx, cy, r1, a1);
  const [x2, y2] = polar(cx, cy, r0, a1);
  const [x3, y3] = polar(cx, cy, r0, a0);
  if (r0 < 0.5) {
    return `M${x0} ${y0} A${r1} ${r1} 0 ${large} 1 ${x1} ${y1} L${cx} ${cy} Z`;
  }
  return `M${x0} ${y0} A${r1} ${r1} 0 ${large} 1 ${x1} ${y1} L${x2} ${y2} A${r0} ${r0} 0 ${large} 0 ${x3} ${y3} Z`;
}

export function hitTestSunburst(
  segs: SunburstSeg[],
  geo: SunburstGeometry,
  x: number,
  y: number,
  opts?: { freeFullRings?: boolean },
): SunburstSeg | null {
  const dx = x - geo.cx;
  const dy = y - geo.cy;
  const r = Math.hypot(dx, dy);
  let ang = Math.atan2(dx, -dy);
  if (ang < 0) ang += TAU;
  const freeFull = opts?.freeFullRings === true;
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i];
    if (s.depth < 1) continue;
    const grow = (s as SunburstSeg & { grow?: number }).grow;
    const full = s.kind === "free" && freeFull;
    const { inner, outer } = segRadii(geo, s.depth, {
      fullRings: full,
      toRim: !full && !!s.toRim,
      grow: full ? undefined : grow,
    });
    if (r < inner || r > outer) continue;
    if (ang >= s.a0 && ang < s.a1) return s;
  }
  return null;
}

export function listChildrenForSide(
  root: SunburstNode,
  _freeBytes = 0,
): {
  name: string;
  path: string;
  size: number;
  color: string;
  isDir: boolean;
  isAggregate?: boolean;
  canDrill: boolean;
  node?: SunburstNode;
}[] {
  if (!root.children?.[0]?.color) root = decorateTree(root, false, new Map());
  const kids = [...(root.children || [])].filter((c) => (c.size || 0) > 0);
  return kids.map((c) => {
    return {
      name: c.name,
      path: c.path || "",
      size: c.size || 0,
      color: c.color!,
      isDir: !!c.isDir,
      isAggregate: c.isAggregate,
      canDrill: !!c.isDir && !c.isAggregate && !!(c.children && c.children.length) && !!c.path,
      node: c,
    };
  });
}
