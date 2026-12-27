import { DayPicker, defaultDateLib } from "react-day-picker";
import { zhCN } from "react-day-picker/locale";
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/react/components/ui/button";
import { RadioGroup } from "@/react/components/ui/radio-group";
import { Popup } from "@/react/components/ui/popup";
import { cn } from "@/react/lib/utils";

/** 值格式与原生 datetime-local 一致：YYYY-MM-DDTHH:mm（本地时间） */
export type DateRangeValue = [string, string];

const timeOptions = {
  小时: Array.from({ length: 24 }, (_, i) => ({ value: String(i), label: pad2(i) })),
  分钟: Array.from({ length: 60 }, (_, i) => ({ value: String(i), label: pad2(i) })),
};

type Side = 0 | 1;

/**
 * 日期时间区间选择器，日期和时分秒共用一个确认动作。
 *
 * - 触发器一个输入框，显示「开始 ~ 结束」。
 * - 面板：上方开始 / 结束两个框（当前编辑侧 accent 描边）；左边月历，右边时 / 分两列；底部「此刻」「确定」。
 * - 点击顶部时间框切换编辑侧，选日期和时分时保持当前侧；两端都有值「确定」才可点；结束早于开始时自动交换。
 * - 点「确定」才回写，Esc / 外点关闭不改值。
 */
export function DateRangePicker({
  value,
  onChange,
  disabled = false,
  className,
}: {
  value: DateRangeValue;
  onChange: (next: DateRangeValue) => void;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<[Date | null, Date | null]>([null, null]);
  const [side, setSide] = useState<Side>(0);
  const [viewMonth, setViewMonth] = useState(() => defaultDateLib.startOfMonth(new Date()));
  const [hoverDay, setHoverDay] = useState<Date | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const isKeyboard = useRef(false);
  const start = parseValue(value[0]);
  const end = parseValue(value[1]);

  function openPanel() {
    if (disabled) return;
    setDraft([start, end]);
    setSide(0);
    setViewMonth(defaultDateLib.startOfMonth(start ?? new Date()));
    setHoverDay(null);
    setOpen(true);
  }

  /** 把某一侧的日期部分换成 day，时间部分沿用该侧已有值，没有就 00:00 */
  function pickDay(day: Date) {
    const current = draft[side];
    const next = new Date(
      day.getFullYear(),
      day.getMonth(),
      day.getDate(),
      current ? current.getHours() : 0,
      current ? current.getMinutes() : 0,
    );
    const nextDraft: [Date | null, Date | null] = [draft[0], draft[1]];
    nextDraft[side] = next;
    setDraft(nextDraft);
  }

  function pickTime(kind: "hour" | "minute", n: number) {
    const base = draft[side] ?? defaultDateLib.startOfDay(new Date());
    const next = new Date(base);
    if (kind === "hour") {
      next.setHours(n);
    } else {
      next.setMinutes(n);
    }
    const nextDraft: [Date | null, Date | null] = [draft[0], draft[1]];
    nextDraft[side] = next;
    setDraft(nextDraft);
  }

  function pickNow() {
    const now = new Date();
    now.setSeconds(0, 0);
    const nextDraft: [Date | null, Date | null] = [draft[0], draft[1]];
    nextDraft[side] = now;
    setDraft(nextDraft);
    setViewMonth(defaultDateLib.startOfMonth(now));
  }

  function confirm() {
    let [a, b] = draft;
    if (!a || !b) return;
    if (b.getTime() < a.getTime()) {
      [a, b] = [b, a];
    }
    onChange([formatValue(a), formatValue(b)]);
    setOpen(false);
  }

  const canConfirm = draft[0] !== null && draft[1] !== null;

  return (
    <>
      <Button
        ref={triggerRef}
        variant="field"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(event) => {
          isKeyboard.current = event.detail === 0;
          if (open) {
            setOpen(false);
          } else {
            openPanel();
          }
        }}
        className={cn(
          "inline-flex h-8 items-center gap-2 pl-3 pr-2 disabled:text-muted",
          open && "motion-field-active",
          className,
        )}
      >
        <span className="font-mono tabular-nums">
          {start ? formatDisplay(start) : <span className="text-muted">开始时间</span>}
          <span className="mx-2 text-muted">~</span>
          {end ? formatDisplay(end) : <span className="text-muted">结束时间</span>}
        </span>
        <Calendar aria-hidden className="size-4 shrink-0 text-muted" strokeWidth={1.5} />
      </Button>

      <Popup open={open} onOpenAutoFocus={e => { if (!isKeyboard.current) e.preventDefault(); }} anchorRef={triggerRef} onClose={() => setOpen(false)} className="p-3">
        <div className="mb-3 flex gap-2">
          <SideField
            label="开始时间"
            value={draft[0]}
            active={side === 0}
            onClick={() => {
              setSide(0);
              if (draft[0]) setViewMonth(defaultDateLib.startOfMonth(draft[0]));
            }}
          />
          <SideField
            label="结束时间"
            value={draft[1]}
            active={side === 1}
            onClick={() => {
              setSide(1);
              if (draft[1]) setViewMonth(defaultDateLib.startOfMonth(draft[1]));
            }}
          />
        </div>

        <div className="flex gap-3">
          <CalendarPanel
            viewMonth={viewMonth}
            onViewMonthChange={setViewMonth}
            rangeStart={draft[0]}
            rangeEnd={draft[1]}
            side={side}
            hoverDay={hoverDay}
            onHoverDay={setHoverDay}
            onPickDay={pickDay}
          />
          <div className="flex gap-1 border-l border-line pl-3">
            <TimeColumn
              label="小时"
              selected={draft[side]?.getHours() ?? -1}
              onPick={(n) => pickTime("hour", n)}
              resetKey={side}
            />
            <TimeColumn
              label="分钟"
              selected={draft[side]?.getMinutes() ?? -1}
              onPick={(n) => pickTime("minute", n)}
              resetKey={side}
            />
          </div>
        </div>

        <div className="mt-3 flex items-center justify-between border-t border-line pt-3">
          <Button
            variant="link"
            onClick={pickNow}
            className="rounded-control px-2 py-1 text-sm motion-colors hover:bg-item-hover"
          >
            此刻
          </Button>
          <Button variant="primary" size="sm" disabled={!canConfirm} onClick={confirm}>
            确定
          </Button>
        </div>
      </Popup>
    </>
  );
}

/** 面板顶部的开始 / 结束显示框，点一下切换当前编辑侧 */
function SideField({
  label,
  value,
  active,
  onClick,
}: {
  label: string;
  value: Date | null;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant="field"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "h-8 flex-1 px-3 font-mono tabular-nums",
        active && "motion-field-active",
      )}
    >
      {value ? formatDisplay(value) : <span className="text-muted">{label}</span>}
    </Button>
  );
}

function CalendarPanel({
  viewMonth,
  onViewMonthChange,
  rangeStart,
  rangeEnd,
  side,
  hoverDay,
  onHoverDay,
  onPickDay,
}: {
  viewMonth: Date;
  onViewMonthChange: (month: Date) => void;
  rangeStart: Date | null;
  rangeEnd: Date | null;
  side: Side;
  hoverDay: Date | null;
  onHoverDay: (day: Date | null) => void;
  onPickDay: (day: Date) => void;
}) {
  // 正在选结束、且已有开始时，悬停显示预览区间
  let previewStart = rangeStart ? defaultDateLib.startOfDay(rangeStart) : null;
  let previewEnd = rangeEnd ? defaultDateLib.startOfDay(rangeEnd) : null;
  if (side === 1 && previewStart && hoverDay) {
    previewEnd = hoverDay;
  }
  if (previewStart && previewEnd && previewEnd.getTime() < previewStart.getTime()) {
    [previewStart, previewEnd] = [previewEnd, previewStart];
  }

  function shiftMonth(delta: number) {
    onViewMonthChange(defaultDateLib.addMonths(viewMonth, delta));
  }

  return (
    <div className="w-56">
      <div className="mb-2 flex h-7 items-center justify-between">
        <div className="flex">
          <NavButton label="上一年" onClick={() => shiftMonth(-12)}>
            <ChevronsLeft className="size-4" strokeWidth={1.5} />
          </NavButton>
          <NavButton label="上个月" onClick={() => shiftMonth(-1)}>
            <ChevronLeft className="size-4" strokeWidth={1.5} />
          </NavButton>
        </div>
        <div className="text-sm font-semibold text-ink tabular-nums">
          {viewMonth.getFullYear()} 年 {viewMonth.getMonth() + 1} 月
        </div>
        <div className="flex">
          <NavButton label="下个月" onClick={() => shiftMonth(1)}>
            <ChevronRight className="size-4" strokeWidth={1.5} />
          </NavButton>
          <NavButton label="下一年" onClick={() => shiftMonth(12)}>
            <ChevronsRight className="size-4" strokeWidth={1.5} />
          </NavButton>
        </div>
      </div>

      <div onMouseLeave={() => onHoverDay(null)}>
        <DayPicker
          locale={zhCN}
          month={viewMonth}
          onMonthChange={onViewMonthChange}
          weekStartsOn={1}
          fixedWeeks showOutsideDays hideNavigation
          mode="range"
          selected={{ from: rangeStart ?? undefined, to: rangeEnd ?? undefined }}
          onSelect={(_, day) => onPickDay(day)}
          onDayMouseEnter={onHoverDay}
          modifiers={{ preview: previewStart && previewEnd ? { after: previewStart, before: previewEnd } : [] }}
          modifiersClassNames={{ preview: "bg-item-selected text-item-selected-text" }}
          formatters={{ formatWeekdayName: (date) => "日一二三四五六"[date.getDay()] }}
          labels={{ labelDayButton: (date) => formatDisplay(date).slice(0, 10) }}
          classNames={{
            month_caption: "sr-only",
            month_grid: "w-full table-fixed border-collapse",
            weekday: "h-7 text-xs font-normal text-muted",
            day: "p-0 text-center text-sm text-ink",
            day_button: "size-8 cursor-pointer rounded-control hover:bg-item-hover focus-visible:outline-accent",
            outside: "text-muted",
            today: "[&:not([aria-selected=true])_button]:border [&_button]:border-accent",
            range_start: "bg-item-selected font-semibold text-item-selected-text",
            range_end: "bg-item-selected font-semibold text-item-selected-text",
          }}
        />
      </div>
    </div>
  );
}

function NavButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      variant="icon"
      aria-label={label}
      onClick={onClick}
      className="flex"
    >
      {children}
    </Button>
  );
}

/** 时 / 分滚动列；切换编辑侧或选中值变化时把选中项滚到可视区 */
function TimeColumn({ label, selected, onPick, resetKey }: {
  label: keyof typeof timeOptions;
  selected: number;
  onPick: (n: number) => void;
  resetKey: Side;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const list = listRef.current;
    const item = list?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]');
    if (list && item) list.scrollTop = item.offsetTop - (list.clientHeight - item.offsetHeight) / 2;
  }, [selected, resetKey]);

  return (
    <div ref={listRef} className="relative h-64 w-12 overflow-y-auto">
      <RadioGroup variant="plain" aria-label={label} options={timeOptions[label]}
        value={String(selected)} onChange={value => onPick(Number(value))}
        itemClassName="flex h-7 w-full items-center justify-center rounded-control text-sm tabular-nums motion-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-focus data-[state=checked]:bg-item-selected data-[state=checked]:text-item-selected-text data-[state=unchecked]:text-ink data-[state=unchecked]:hover:bg-item-hover" />
    </div>
  );
}

/* ---------- 日期工具 ---------- */

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** 存储格式：YYYY-MM-DDTHH:mm（与 datetime-local 一致，方便 new Date() 直接解析） */
function formatValue(d: Date): string {
  return defaultDateLib.format(d, "yyyy-MM-dd'T'HH:mm");
}

/** 显示格式：YYYY-MM-DD HH:mm */
function formatDisplay(d: Date): string {
  return formatValue(d).replace("T", " ");
}

function parseValue(text: string): Date | null {
  if (!text) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(text);
  if (!match) return null;
  const d = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
  );
  if (Number.isNaN(d.getTime())) return null;
  return d;
}
