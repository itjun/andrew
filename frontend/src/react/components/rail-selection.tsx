import { useLayoutEffect, useRef } from "react";
import { animateSmooth, REDUCED_MOTION, SMOOTH, type SmoothFlight } from "@/react/lib/smooth";

/** 标签和两级导航共用一块移动的选中背景。停稳后交回按钮自身绘制。 */
export function RailSelection({ selection, horizontal = false }: { selection: string; horizontal?: boolean }) {
  const indicator = useRef<HTMLSpanElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const flight = useRef<SmoothFlight | null>(null);

  useLayoutEffect(() => {
    const layer = indicator.current;
    const list = layer?.parentElement;
    if (!layer || !list) return;
    const current = list.querySelector<HTMLElement>(horizontal ? '[role="tab"][aria-selected="true"]' : 'button[aria-current="page"]');
    const from = previous.current;
    previous.current = current;
    const media = window.matchMedia(REDUCED_MOTION);

    function stop() {
      flight.current?.animation.cancel();
      flight.current = null;
      layer?.removeAttribute("style");
      list?.removeAttribute("data-moving");
    }

    if (!current || !from || from === current || !list.contains(from) || !layer.animate ||
      media.matches || list.querySelectorAll('[aria-pressed="true"]').length > 1) {
      stop();
      return;
    }

    const bounds = list.getBoundingClientRect();
    const start = from.getBoundingClientRect();
    const end = current.getBoundingClientRect();
    if (start.bottom <= bounds.top || start.top >= bounds.bottom ||
      end.bottom <= bounds.top || end.top >= bounds.bottom) {
      stop();
      return;
    }
    const origin = horizontal ? bounds.left - list.scrollLeft : bounds.top - list.scrollTop;
    const target = (horizontal ? end.left : end.top) - origin;
    Object.assign(layer.style, {
      left: horizontal ? "0" : `${end.left - bounds.left}px`,
      width: `${end.width}px`,
      height: `${end.height}px`,
    });
    list.dataset.moving = "";
    const colors: Keyframe[] = [];
    const isSecondary = !!list.closest(".workspace-sidebar");
    const motion = animateSmooth(layer, flight.current, (horizontal ? start.left : start.top) - origin,
      target, SMOOTH.selection, (value) => {
        // 蓝底到达前用深色文字，避免白字先出现在浅色底上。
        if (isSecondary) colors.push({ color: Math.abs(target - value) < end.height / 2
          ? "var(--color-nav-selected-text)" : "var(--color-ink)" });
        return { transform: `translate${horizontal ? "X" : "Y"}(${value}px)` };
      });
    flight.current = motion;
    const ink = isSecondary ? current.animate(colors, { duration: motion.durationMs }) : null;
    function cleanup() {
      motion.animation.onfinish = null;
      ink?.cancel();
      media.removeEventListener("change", reset);
      window.removeEventListener("resize", reset);
    }
    function reset() {
      cleanup();
      stop();
    }
    motion.animation.onfinish = reset;
    media.addEventListener("change", reset);
    window.addEventListener("resize", reset);
    return cleanup;
  }, [selection, horizontal]);

  useLayoutEffect(() => () => flight.current?.animation.cancel(), []);
  return <span ref={indicator} aria-hidden="true" className={horizontal ? "workbench-tab-selection pointer-events-none absolute top-0 hidden rounded-t-control bg-[var(--color-tab-selected,var(--color-surface))] in-data-moving:block" : "rail-selection pointer-events-none absolute top-0 hidden rounded-control bg-rail-selected in-data-moving:block motion-reduce:hidden!"} />;
}
