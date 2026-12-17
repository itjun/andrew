// SwiftUI Spring.smooth(duration: …, extraBounce: 0) 的临界阻尼解。
// 时间用秒，速度用单位/秒。重新指定目标时同时保留位置和速度。
export const SMOOTH = { selection: 0.42, cards: 0.46, popup: 0.32, dismiss: 0.20 } as const;
export const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

export function smoothSample(from: number, velocity: number, to: number, duration: number, time: number) {
  const omega = 2 * Math.PI / duration;
  const delta = from - to;
  const slope = velocity + omega * delta;
  const decay = Math.exp(-omega * time);
  const offset = delta + slope * time;
  return {
    value: to + offset * decay,
    velocity: (slope - omega * offset) * decay,
  };
}

export type SmoothFlight = {
  animation: Animation;
  durationMs: number;
  sample: (time: number) => { value: number; velocity: number };
};

/** 一次性交给 WebKit 播放，不在每帧触发 React 渲染或读取布局。 */
export function animateSmooth(
  element: HTMLElement,
  previous: SmoothFlight | null,
  from: number,
  to: number,
  duration: number,
  keyframe: (value: number) => Keyframe,
): SmoothFlight {
  const state = previous?.sample(Number(previous.animation.currentTime) / 1000);
  previous?.animation.cancel();
  const sample = (time: number) => smoothSample(state?.value ?? from, state?.velocity ?? 0, to, duration, time);
  // 感知时长结束时还有约 1.36% 的行程，保留收尾段，避免最后一帧突跳。
  const seconds = duration * 1.65;
  const count = Math.ceil(seconds * 120);
  const frames = Array.from({ length: count + 1 }, (_, i) =>
    keyframe(i === count ? to : sample(seconds * i / count).value));
  const durationMs = seconds * 1000;
  const animation = element.animate(frames, { duration: durationMs, fill: "both" });
  return { animation, sample, durationMs };
}
