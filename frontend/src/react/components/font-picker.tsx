import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { Command } from "cmdk";
import { isMacPlatform } from "@/react/lib/platform";
import { useLayoutEffect, useRef, useState } from "react";
import { api } from "@/api";
import { Input } from "@/react/components/ui/input";
import { Checkbox } from "@/react/components/ui/checkbox";
import {
  customFontName,
  customFontValue,
  fontValueWithFallback,
  isPresetFont,
  type FontKind,
} from "@/react/lib/fonts";
import { formatErr } from "@/utils/format";

/** 用该字体自身渲染；名字加引号，缺字时回落到系统栈 */
function familyStyle(family: string, kind: FontKind) {
  const quoted = `"${family.replace(/"/g, '\\"')}"`;
  return { fontFamily: fontValueWithFallback(quoted, kind) };
}

/**
 * 「自定义…」展开的本机字体列表：搜索 + 只看等宽 + 列表，点一项即保存。
 * 读取失败时退回手填字体名输入框，保证功能可用。
 */
export function FontListPanel({
  kind,
  value,
  onPick,
  onClose,
}: {
  kind: FontKind;
  /** 当前存储值 */
  value: string;
  onPick: (value: string) => void;
  onClose: () => void;
}) {
  // 两个字体行首次展开时共用一次本机读取。
  const fonts = useQuery({
    queryKey: ["system-fonts"],
    queryFn: () => api.listSystemFonts(),
    networkMode: "always",
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });
  const [query, setQuery] = useState("");
  const [monoOnly, setMonoOnly] = useState(kind === "mono");
  const list = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState("");

  // 预设值（如「苹方」）也能在列表里对上勾；只有自定义值才提示「本机未安装」
  let currentName = "";
  if (value !== "") {
    currentName = customFontName(value, kind);
  }
  const currentKey = currentName.toLowerCase();

  const allFonts = fonts.data ?? [];
  const keyword = query.trim().toLowerCase();
  const filtered = allFonts.filter((font) => {
    if (monoOnly && !font.monospace) {
      return false;
    }
    if (keyword && !font.family.toLowerCase().includes(keyword)) {
      return false;
    }
    return true;
  });

  let currentMissing = false;
  if (currentName && fonts.isSuccess && !isPresetFont(value, kind)) {
    currentMissing = !allFonts.some((font) => font.family.toLowerCase() === currentKey);
  }

  const activeIndex = filtered.findIndex((font) => font.family === active);
  const virtual = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => list.current,
    estimateSize: () => 36,
    overscan: 6,
    initialRect: { width: 0, height: 280 },
    // cmdk 从 DOM 中找相邻选项。连续按键可能快于滚动事件，保留当前项及其前后各一项。
    rangeExtractor: (range) => {
      const indices = defaultRangeExtractor(range);
      if (activeIndex < 0 || (activeIndex >= range.startIndex && activeIndex <= range.endIndex)) return indices;
      const adjacent = defaultRangeExtractor({ ...range, startIndex: activeIndex, endIndex: activeIndex, overscan: 1 });
      return [...new Set([...indices, ...adjacent])].sort((a, b) => a - b);
    },
  });
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
    setActive("");
  }, [keyword, monoOnly]);

  if (fonts.isError) {
    return (
      <div className="mb-3 flex flex-col gap-2 rounded-panel bg-raised p-3">
        <p className="m-0 text-xs text-muted">
          读取本机字体失败（{formatErr(fonts.error)}），可以直接填写本机已安装的字体名。
        </p>
        <ManualFontInput kind={kind} value={value} onPick={onPick} />
      </div>
    );
  }

  let sample = "主机 cdcp-main";
  if (kind === "mono") {
    sample = "192.168.10.34 12.5%";
  }

  return (
    <Command label="本机字体" vimBindings={!isMacPlatform()} shouldFilter={false} value={active} onValueChange={setActive}
      className="mb-3 flex flex-col gap-2 rounded-panel bg-raised p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Command.Input asChild value={query} onValueChange={setQuery}>
          <Input autoFocus variant="raised"
            className="h-8 min-w-0 flex-1 rounded-control px-2 text-sm"
            placeholder="搜索本机字体"
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") {
                event.preventDefault();
                onClose();
              } else if (filtered.length && (event.key === "Home" || event.key === "End")) {
                // cmdk 只认识已挂载的选项，首尾键要跨过虚拟窗口。
                event.preventDefault();
                const index = event.key === "Home" ? 0 : filtered.length - 1;
                virtual.scrollToIndex(index);
                setActive(filtered[index].family);
              } else if (event.key === "Enter" && !active && filtered.length) {
                event.preventDefault();
                onPick(customFontValue(filtered[0].family, kind));
              }
            }}
          />
        </Command.Input>
        <Checkbox onKeyDown={(event) => event.stopPropagation()} checked={monoOnly} onChange={setMonoOnly}>
          只看等宽字体
        </Checkbox>
        <span className="min-w-12 text-right text-xs tabular-nums text-muted">
          {fonts.isSuccess ? `${filtered.length} 个` : ""}
        </span>
      </div>

      <Command.List ref={list} label="本机字体" className="max-h-[280px] overflow-y-auto rounded-control bg-surface p-1">
        {currentMissing ? (
          <div className="flex h-9 items-center px-2 text-sm text-muted">
            {currentName}（本机未安装，当前显示系统默认）
          </div>
        ) : null}
        {fonts.isPending ? (
          <div className="flex h-9 items-center px-2 text-sm text-muted">正在读取本机字体…</div>
        ) : null}
        {fonts.isSuccess && filtered.length === 0 ? (
          <div className="flex h-9 items-center px-2 text-sm text-muted">没有匹配的字体</div>
        ) : null}
        <div className="relative" style={{ height: virtual.getTotalSize() }}>
          {virtual.getVirtualItems().map(({ index, start }) => {
            const font = filtered[index];
            const isSelected = font.family.toLowerCase() === currentKey;
            return (
              <Command.Item key={font.family} forceMount value={font.family}
                style={{ top: start }} aria-posinset={index + 1} aria-setsize={filtered.length}
                className={`motion-colors absolute flex h-9 w-full cursor-pointer items-center gap-2 rounded-control px-2 text-left ${isSelected ? "bg-item-selected text-item-selected-text" : "text-ink hover:bg-item-hover aria-selected:bg-item-hover"}`}
                onSelect={() => onPick(customFontValue(font.family, kind))}>
                <span className="flex w-4 shrink-0 items-center justify-center">
                  {isSelected ? <Check size={14} aria-hidden="true" /> : null}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm" style={familyStyle(font.family, kind)}>
                  {font.family}
                </span>
                <span
                  className="shrink-0 truncate text-xs text-muted"
                  style={familyStyle(font.family, kind)}
                  aria-hidden="true"
                >
                  {sample}
                </span>
              </Command.Item>
            );
          })}
        </div>
      </Command.List>
    </Command>
  );
}

/** 兜底：读取字体列表失败时手填字体名，输入即生效 */
function ManualFontInput({
  kind,
  value,
  onPick,
}: {
  kind: FontKind;
  value: string;
  onPick: (value: string) => void;
}) {
  const [draft, setDraft] = useState(() => {
    if (!isPresetFont(value, kind)) {
      return customFontName(value, kind);
    }
    return "";
  });

  let placeholder = "本机已装字体名，如 LXGW WenKai";
  if (kind === "mono") {
    placeholder = "本机已装字体名，如 Maple Mono NF CN";
  }

  return (
    <Input
      type="text"
      variant="raised"
      className="h-8 w-64 rounded-control px-2 text-sm"
      placeholder={placeholder}
      value={draft}
      onChange={(event) => {
        const text = event.target.value;
        setDraft(text);
        if (text.trim()) {
          onPick(customFontValue(text, kind));
        }
      }}
    />
  );
}
