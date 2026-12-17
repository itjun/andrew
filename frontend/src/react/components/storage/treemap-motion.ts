import type { TreemapTile } from "./treemap-layout";

export const TREEMAP_CHASE = 12;
export const TREEMAP_HOVER = 18;

export type DrawnTile = TreemapTile & {
  alpha: number;
  hover: number;
};

type Slot = {
  tile: TreemapTile;
  x: number;
  y: number;
  w: number;
  h: number;
  alpha: number;
  hover: number;
  isAlive: boolean;
  delay: number;
  grow: number;
};

export type TreemapMotion = {
  setTarget: (tiles: TreemapTile[]) => void;
  step: (
    dt: number,
    hotKey: string | null,
    snap: boolean,
  ) => { drawn: DrawnTile[]; isMoving: boolean };
};

export function createTreemapMotion(): TreemapMotion {
  const slots = new Map<string, Slot>();
  let order: string[] = [];

  function setTarget(tiles: TreemapTile[]) {
    for (const slot of slots.values()) slot.isAlive = false;
    order = [];
    for (const tile of tiles) {
      order.push(tile.key);
      const prev = slots.get(tile.key);
      if (prev) {
        prev.isAlive = true;
        prev.tile = tile;
        continue;
      }
      const w = Math.min(tile.w, 7);
      const h = Math.min(tile.h, 7);
      slots.set(tile.key, {
        tile,
        x: tile.x + tile.w / 2 - w / 2,
        y: tile.y + (tile.h - h) * (tile.isNested ? 0.15 : 0.5),
        w,
        h,
        alpha: 0,
        hover: 0,
        isAlive: true,
        delay: tile.delay ?? 0,
        grow: 0,
      });
    }
  }

  function step(dt: number, hotKey: string | null, snap: boolean) {
    const k = snap ? 1 : 1 - Math.exp(-dt * TREEMAP_CHASE);
    const kh = snap ? 1 : 1 - Math.exp(-dt * TREEMAP_HOVER);
    let isMoving = false;
    for (const [key, slot] of slots) {
      if (!slot.isAlive && slot.alpha <= 0.01) {
        slots.delete(key);
        continue;
      }
      const targetHover = slot.tile.key === hotKey ? 1 : 0;
      if (snap) {
        if (!slot.isAlive) {
          slots.delete(key);
          continue;
        }
        slot.x = slot.tile.x;
        slot.y = slot.tile.y;
        slot.w = slot.tile.w;
        slot.h = slot.tile.h;
        slot.alpha = 1;
        slot.grow = 1;
        slot.hover = targetHover;
        continue;
      }
      if (slot.isAlive) {
        if (slot.delay > 0) {
          slot.delay -= dt;
          isMoving = true;
          continue;
        }
        // 从局部生长点舒展，已出现的块只追赶新的边界。
        const prev = slot.grow;
        slot.grow = Math.min(1, prev + dt / (slot.tile.span ?? 0.36));
        const expand = prev === 1 ? k : 1 - ((1 - slot.grow) / (1 - prev)) ** 3;
        if (slot.grow < 1) isMoving = true;
        slot.x += (slot.tile.x - slot.x) * expand;
        slot.y += (slot.tile.y - slot.y) * expand;
        slot.w += (slot.tile.w - slot.w) * expand;
        slot.h += (slot.tile.h - slot.h) * expand;
        slot.alpha += (1 - slot.alpha) * k;
        const left = Math.hypot(slot.tile.x - slot.x, slot.tile.y - slot.y);
        const right = Math.hypot(
          slot.tile.x + slot.tile.w - (slot.x + slot.w),
          slot.tile.y + slot.tile.h - (slot.y + slot.h),
        );
        if (left > 0.3 || right > 0.3 || slot.alpha < 0.99) isMoving = true;
      } else {
        slot.alpha = Math.max(0, slot.alpha - slot.alpha * k * 1.5 - dt);
        if (slot.alpha > 0.01) isMoving = true;
      }
      slot.hover += (targetHover - slot.hover) * kh;
      if (Math.abs(slot.hover - targetHover) > 0.01) isMoving = true;
    }

    const drawn: DrawnTile[] = [];
    for (const slot of slots.values()) {
      if (!slot.isAlive && slot.alpha > 0.01) drawn.push(toDrawn(slot));
    }
    for (const key of order) {
      const slot = slots.get(key);
      if (slot?.isAlive) drawn.push(toDrawn(slot));
    }
    return { drawn, isMoving };
  }

  return { setTarget, step };
}

function toDrawn(slot: Slot): DrawnTile {
  return {
    ...slot.tile,
    x: slot.x,
    y: slot.y,
    w: slot.w,
    h: slot.h,
    alpha: slot.alpha,
    hover: slot.hover,
  };
}
