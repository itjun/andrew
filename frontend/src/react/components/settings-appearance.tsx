import { Check, Monitor, Server, Settings } from "lucide-react";
import { useId, type CSSProperties, type ReactNode } from "react";
import type { AppOs } from "@/react/lib/platform";
import type { AppearancePref } from "@/react/state/settings";
import { Input } from "@/react/components/ui/input";
import { Label } from "@/react/components/ui/label";
import { paletteTokens, type ColorTheme, type ColorTokens } from "@/react/lib/color-palettes";
import { useThemeSignature } from "@/react/lib/use-theme-mode";

const APPEARANCES: { value: AppearancePref; label: string }[] = [
  { value: "system", label: "跟随系统" },
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
];

const COLOR_THEMES: { value: ColorTheme; label: string }[] = [
  { value: "classic", label: "白蓝" },
  { value: "malt", label: "麦芽黄" },
];

function PreviewGroup<T extends string>({ label, os, options, value, onChange, children }: {
  label: string;
  os?: AppOs;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  children: (option: T) => ReactNode;
}) {
  const name = useId();
  return (
    <div className="flex max-w-full flex-wrap gap-4 @max-[901px]/settings:gap-3" role="radiogroup" aria-label={label} data-os={os}>
      {options.map((option) => {
        const isSelected = option.value === value;
        return (
          <Label
            key={option.value}
            data-selected={isSelected || undefined}
            className="settings-appearance relative flex cursor-pointer flex-col gap-2 rounded-control p-1.5 text-sm text-ink not-data-selected:hover:bg-item-hover data-selected:bg-item-selected data-selected:font-semibold data-selected:text-item-selected-text"
          >
            <Input
              variant="unstyled"
              className="peer absolute size-px opacity-0"
              type="radio"
              name={name}
              value={option.value}
              checked={isSelected}
              onChange={() => onChange(option.value)}
            />
            <span
              aria-hidden="true"
              className="settings-appearance-frame relative block aspect-[8/5] w-[168px] max-w-full overflow-hidden rounded-control border border-line bg-raised peer-focus-visible:outline-2 peer-focus-visible:outline-offset-3 peer-focus-visible:outline-accent @max-[901px]/settings:w-[120px] @max-[431px]/settings:w-[104px]"
            >
              {children(option.value)}
              {isSelected ? (
                <span className="absolute top-1.5 right-1.5 flex size-5 items-center justify-center rounded-full bg-accent text-on-accent">
                  <Check size={12} strokeWidth={2} />
                </span>
              ) : null}
            </span>
            <span>{option.label}</span>
          </Label>
        );
      })}
    </div>
  );
}

export function AppearancePreviews({ os, value, onChange, colorTheme = "classic" }: {
  os: AppOs; value: AppearancePref; onChange: (value: AppearancePref) => void; colorTheme?: ColorTheme;
}) {
  const light = paletteTokens("light", colorTheme);
  const dark = paletteTokens("dark", colorTheme);
  return (
    <PreviewGroup label="明暗模式" os={os} options={APPEARANCES} value={value} onChange={onChange}>
      {(appearance) => <>
        <PaletteMiniature colors={appearance === "dark" ? dark : light} />
        {appearance === "system" ? (
          <span className="absolute inset-0 [clip-path:inset(0_0_0_50%)]"><PaletteMiniature colors={dark} /></span>
        ) : null}
      </>}
    </PreviewGroup>
  );
}

/** 主题和明暗分开选。缩略图订阅文档上的实际明暗，跟随系统时会一起变。 */
export function ThemePreviews({ value, onChange }: {
  value: ColorTheme; onChange: (value: ColorTheme) => void;
}) {
  const mode = useThemeSignature();
  return (
    <PreviewGroup label="主题" options={COLOR_THEMES} value={value} onChange={onChange}>
      {(theme) => <PaletteMiniature colors={paletteTokens(mode, theme)} />}
    </PreviewGroup>
  );
}

/** 明暗模式缩略图：只展示壳层结构，颜色来自当前主题。 */
function PaletteMiniature({ colors }: { colors: ColorTokens }) {
  return (
    <span className="pointer-events-none flex h-full min-w-0 flex-col overflow-hidden bg-canvas font-normal text-ink select-none" style={colors as CSSProperties} aria-hidden="true">
      <span className="flex h-5 shrink-0 items-stretch bg-toolbar">
        <span className="flex w-[18px] shrink-0 items-center justify-center gap-0.5 bg-rail *:size-[3px] *:rounded-full *:bg-muted *:opacity-60"><i /><i /><i /></span>
        <span className="w-[22px] shrink-0 bg-sidebar" />
      </span>
      <span className="flex min-h-0 flex-1">
        <span className="flex w-[18px] shrink-0 flex-col items-center gap-4 bg-rail py-3 text-rail-icon">
          <Server size={10} className="rounded-[2px] bg-rail-selected text-rail-selected-text" />
          <Monitor size={10} />
          <Settings size={10} />
        </span>
        <span className="flex w-[22px] shrink-0 flex-col gap-[11px] bg-sidebar px-1 py-3.5 *:rounded-tag">
          <span className="-mx-px -mt-[3px] h-2.5 bg-nav-selected" />
          <span className="h-1 bg-line-strong" />
          <span className="h-1 bg-line-strong" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-[5px] bg-surface p-1.5 text-ink">
          <span className="flex items-center justify-between text-[10px] leading-4 font-semibold whitespace-nowrap">
            概览<span className="h-[7px] w-4 rounded-tag bg-primary" />
          </span>
        </span>
      </span>
    </span>
  );
}
