import { describe, expect, test } from "bun:test";
import { smoothSample, SMOOTH } from "../src/react/lib/smooth";

describe("macOS 导航动效", () => {
  // 用 macOS SwiftUI.Spring.smooth(duration: 0.42, extraBounce: 0) 的 value 和 velocity 采样。
  test("静止起步、中段和收尾与 SwiftUI 采样一致", () => {
    for (const [time, value, velocity] of [
      [0, 0, 0],
      [0.05, 0.1726496006, 5.2963862259],
      [0.10, 0.4408337549, 5.0136975335],
      [0.20, 0.7996525957, 2.2463897060],
      [0.42, 0.9863990685, 0.1755325810],
      [0.64, 0.9992652232, 0.0099527195],
    ]) {
      const state = smoothSample(0, 0, 1, SMOOTH.selection, time);
      expect(state.value).toBeCloseTo(value, 8);
      expect(state.velocity).toBeCloseTo(velocity, 8);
    }
  });

  test("横移 400px 后在第 105ms 反向，速度连续且平稳回到原位", () => {
    const current = smoothSample(0, 0, 400, SMOOTH.selection, 0.105);
    for (const [time, value, velocity] of [
      [0, 186.23357948, 1953.98969681],
      [0.02, 208.36212108, 397.22891509],
      [0.10, 147.90983475, -1150.83785164],
      [0.24, 36.52154036, -415.59506259],
      [0.68, 0.13022816, -1.76715763],
    ]) {
      const state = smoothSample(current.value, current.velocity, 0, SMOOTH.selection, time);
      expect(state.value).toBeCloseTo(value, 6);
      expect(state.velocity).toBeCloseTo(velocity, 6);
    }
  });

  test("从静止起步时各场景只向终点移动，不越界回弹", () => {
    for (const duration of Object.values(SMOOTH)) {
      let last = 0;
      for (let frame = 1; frame <= 60; frame++) {
        const { value } = smoothSample(0, 0, 1, duration, duration * frame / 60);
        expect(value).toBeGreaterThan(last);
        expect(value).toBeLessThanOrEqual(1);
        last = value;
      }
      expect(last).toBeGreaterThan(0.98);
    }
  });
});
