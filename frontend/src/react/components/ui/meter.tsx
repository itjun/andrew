import { usageTone, type UsageBands, type UsageTone } from "@/react/lib/usage-tone";
import { cn } from "@/react/lib/utils";
import { percentBands, resolveAlertBands } from "@/utils/alert-bands";

/**
 * LED 分段条（docs/design/specification.md §4.7）：所有「资源占比」统一用它，不再用细线进度条。
 * 8 格 4px 高、间隔 2px、圆角 1px；亮格颜色只走 --meter-ok / warn / danger，
 * 未亮格 --meter-off。无动画（颜色过渡走 .meter-cell 的 motion token）。
 */

export type MeterTone = "auto" | "ok" | "warn" | "danger";

export type MeterProps = {
  /** 百分比 0–100；NaN / undefined 视为无数据，全部显示未亮格 */
  value: number | undefined;
  /** 分段数，默认 8 */
  segments?: number;
  /** 右侧是否显示数值文字，默认 true（一位小数 + %） */
  showValue?: boolean;
  /** 自定义右侧文字（如负载 "0.17 / 8"）；传了就不再显示百分比 */
  valueText?: string;
  /** 颜色档：auto 按分档自动（默认全局/内置 85/95） */
  tone?: MeterTone;
  /** auto 时用的占比分档；缺省走全局默认 */
  bands?: UsageBands;
  className?: string;
  title?: string;
};

function resolveTone(value: number, tone: MeterTone, bands?: UsageBands): UsageTone {
  if (tone !== "auto") return tone;
  return usageTone(value, bands ?? percentBands(resolveAlertBands()));
}

function litCount(value: number, segments: number): number {
  if (value <= 0) return 0;
  let n = Math.round((value / 100) * segments);
  // 有值但不足一格时至少亮 1 格，避免「有负载却全灭」
  if (n < 1) n = 1;
  if (n > segments) n = segments;
  return n;
}

export function Meter({
  value,
  segments = 8,
  showValue = true,
  valueText,
  tone = "auto",
  bands,
  className,
  title,
}: MeterProps) {
  const hasValue = typeof value === "number" && Number.isFinite(value);
  let percent = 0;
  if (hasValue) {
    percent = Math.min(100, Math.max(0, value));
  }

  const lit = hasValue ? litCount(percent, segments) : 0;
  const litColor = `var(--meter-${resolveTone(percent, tone, bands)})`;

  let text: string | null = null;
  if (valueText !== undefined) {
    text = valueText;
  } else if (showValue) {
    text = hasValue ? `${percent.toFixed(1)}%` : "—";
  }

  const cells = [];
  for (let i = 0; i < segments; i++) {
    const on = i < lit;
    cells.push(
      <span
        key={i}
        className="meter-cell block h-(--meter-cell-h) min-w-[6px] flex-[1_1_0] rounded-[1px] transition-[background-color] duration-(--duration-base) ease-standard motion-reduce:transition-none"
        style={{ backgroundColor: on ? litColor : "var(--meter-off)" }}
      />,
    );
  }

  return (
    <span
      data-slot="meter"
      className={cn("meter inline-flex min-w-0 max-w-full items-center gap-2 [--meter-cell-h:4px]", className)}
      role={hasValue ? "meter" : undefined}
      aria-valuenow={hasValue ? percent : undefined}
      aria-valuemin={hasValue ? 0 : undefined}
      aria-valuemax={hasValue ? 100 : undefined}
      aria-valuetext={hasValue ? text ?? undefined : undefined}
      data-tip={title}
    >
      <span className="meter-track inline-flex min-w-0 flex-[1_1_64px] items-center gap-0.5" aria-hidden="true">
        {cells}
      </span>
      {!hasValue && text === null ? <span className="sr-only">暂无数据</span> : null}
      {text !== null ? (
        <span className="meter-value shrink-0 font-mono text-xs text-muted tabular-nums">{text}</span>
      ) : null}
    </span>
  );
}
