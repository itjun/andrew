/** 桌面端 TDesign 时长（毫秒），与 globals.css token 对齐。 */
export const MOTION_MS = {
  base: 200,
  moderate: 240,
  slow: 280,
  reading: 320,
} as const;

/** 操作成功提示条停留时长（毫秒），到点后用 MOTION_MS.base 淡出（docs/design/specification.md §5.2）。 */
export const TOAST_DISMISS_MS = 3000;
