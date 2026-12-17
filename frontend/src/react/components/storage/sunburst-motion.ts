import type { SunburstSeg } from "./sunburst-types";

export const SUNBURST_CHASE = 11;
export const SUNBURST_GROW = 2.6;

export type DrawnSeg = SunburstSeg & {
  alpha: number;
  grow: number;
};

type Slot = {
  seg: SunburstSeg;
  a0: number;
  a1: number;
  d: number;
  alpha: number;
  grow: number;
  color: string;
  alive: boolean;
  delay: number;
};

export type SunburstMotion = {
  setTarget: (segs: SunburstSeg[]) => void;
  step: (dt: number, snap: boolean) => { drawn: DrawnSeg[]; moving: boolean };
};

export function createSunburstMotion(): SunburstMotion {
  const slots = new Map<string, Slot>();
  let order: string[] = [];

  function setTarget(segs: SunburstSeg[]) {
    const seen = new Set<string>();
    order = [];
    for (const seg of segs) {
      if (seg.depth < 1) continue;
      seen.add(seg.key);
      order.push(seg.key);
      const prev = slots.get(seg.key);
      if (prev) {
        prev.alive = true;
        prev.seg = seg;
      } else {
        slots.set(seg.key, {
          seg,
          a0: seg.a0,
          a1: seg.a1,
          d: seg.depth,
          alpha: 0,
          grow: 0,
          color: seg.color,
          alive: true,
          delay: seg.delay ?? 0,
        });
      }
    }
    for (const [key, slot] of slots) {
      if (!seen.has(key)) slot.alive = false;
    }
  }

  function step(dt: number, snap: boolean) {
    const k = snap ? 1 : 1 - Math.exp(-dt * SUNBURST_CHASE);
    let moving = false;
    for (const [key, slot] of slots) {
      if (!slot.alive && slot.alpha <= 0.01) {
        slots.delete(key);
        continue;
      }
      const target = slot.seg;
      if (snap) {
        if (!slot.alive) {
          slots.delete(key);
          continue;
        }
        slot.a0 = target.a0;
        slot.a1 = target.a1;
        slot.d = target.depth;
        slot.alpha = 1;
        slot.grow = 1;
        slot.color = target.color;
        continue;
      }
      if (slot.alive) {
        if (slot.delay > 0) {
          slot.delay -= dt;
          moving = true;
          continue;
        }
        slot.a0 += (target.a0 - slot.a0) * k;
        slot.a1 += (target.a1 - slot.a1) * k;
        slot.d += (target.depth - slot.d) * k;
        slot.alpha += (1 - slot.alpha) * k;
        slot.grow = Math.min(
          1,
          slot.grow + dt / (target.span ?? 1 / SUNBURST_GROW),
        );
        slot.color = target.color;
        if (
          Math.abs(target.a0 - slot.a0) > 1e-3 ||
          Math.abs(target.a1 - slot.a1) > 1e-3 ||
          Math.abs(target.depth - slot.d) > 1e-2 ||
          slot.alpha < 0.99 ||
          slot.grow < 1
        ) {
          moving = true;
        }
      } else {
        slot.alpha = Math.max(0, slot.alpha - slot.alpha * k * 1.4 - dt * 0.5);
        if (slot.alpha > 0.01) moving = true;
      }
    }

    const drawn: DrawnSeg[] = [];
    for (const slot of slots.values()) {
      if (!slot.alive && slot.alpha > 0.01) drawn.push(toDrawn(slot));
    }
    for (const key of order) {
      const slot = slots.get(key);
      if (slot?.alive) drawn.push(toDrawn(slot));
    }
    return { drawn, moving };
  }

  return { setTarget, step };
}

function toDrawn(slot: Slot): DrawnSeg {
  return {
    ...slot.seg,
    a0: slot.a0,
    a1: slot.a1,
    depth: slot.d,
    color: slot.color,
    alpha: slot.alpha,
    grow: slot.grow,
  };
}
