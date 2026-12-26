import { useLayoutEffect, useRef, useState } from "react";
import { useReducedMotionPreference } from "@/react/lib/card-motion";
import type { SunburstNode } from "./sunburst-types";

export type ChartProps = {
  root: SunburstNode;
  hot?: SunburstNode;
  width: number;
  height: number;
  isLive: boolean;
  onUp?: () => void;
  onGroup?: (members: SunburstNode[]) => void;
};

// 保留动画槽，更新快照不重播已经长好的节点。鼠标事件不进入动画循环。
export function useFrames<T, D>(
  targets: T[],
  create: () => {
    setTarget: (items: T[]) => void;
    step: (dt: number, snap: boolean) => { drawn: D[]; moving: boolean };
  },
  isLive: boolean,
) {
  const isReduced = useReducedMotionPreference();
  const [motion] = useState(create);
  const [items, setItems] = useState<D[]>([]);
  const isFirst = useRef(true);
  useLayoutEffect(() => {
    if (!targets.length && isFirst.current) return;
    const isSnap = isReduced || (isFirst.current && !isLive);
    isFirst.current = false;
    motion.setTarget(targets);
    let frame = 0,
      last = performance.now();
    const tick = (now: number) => {
      const step = motion.step(
        Math.min(0.065, Math.max(0.001, (now - last) / 1000)),
        isSnap,
      );
      last = now;
      setItems(step.moving ? step.drawn : motion.step(0, true).drawn);
      if (step.moving) frame = requestAnimationFrame(tick);
    };
    tick(last);
    return () => cancelAnimationFrame(frame);
  }, [targets, motion, isReduced]);
  return items;
}
export function percent(part: number, whole: number) {
  if (!whole) return "—";
  const v = (part / whole) * 100;
  return v > 0 && v < 0.1 ? "<0.1%" : v.toFixed(1) + "%";
}
