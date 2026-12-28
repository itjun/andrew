import { cn } from "@/react/lib/utils";
import { RadioGroup } from "@/react/components/ui/radio-group";
import { Button, buttonVariants } from "@/react/components/ui/button";
import { Check, Copy } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { CurrentTextRefresh } from "@/react/components/current-text-refresh";
import { Page } from "@/react/components/page";
import { useSession } from "@/react/state/session";
import { useCopyFeedback } from "@/react/lib/use-copy-feedback";
import { formatBytes, splitTextLines } from "@/utils/format";
import "@/react/styles/text-reader.css";

export const textReaderStyles = {
  reader: "text-reader flex flex-col flex-1 min-h-0 min-w-0 bg-surface",
  location: "flex shrink-0 items-center gap-2 h-9 text-muted text-[12px] group-[.file-workspace]/files:px-3",
  placeholder: "m-0 py-4 px-5 font-mono text-[14px]",
  note: "m-0 text-[12px] text-muted",
  layout: "grid grid-cols-[260px_minmax(0,1fr)] gap-(--gap-card) flex-1 min-h-0 min-w-0 @max-[681px]/text-page:grid-cols-[190px_minmax(0,1fr)] @max-[481px]/text-page:grid-cols-1 @max-[481px]/text-page:grid-rows-[132px_minmax(0,1fr)]",
  error: "m-0 py-2 px-3 bg-danger-soft text-ink text-[13px] wrap-anywhere",
} as const;

/** 只统一阅读页面外框，不影响文件预览抽屉或其他页面的 Page。 */
export function TextPage({ title, status, actions, controls, headerControls, onRefresh, isRefreshing = false, isRefreshVisible = true, className = "", isFileWorkspace = false, children }: {
  title: string;
  status?: ReactNode;
  actions?: ReactNode;
  controls?: ReactNode;
  headerControls?: ReactNode;
  onRefresh: () => void | Promise<unknown>;
  isRefreshing?: boolean;
  isRefreshVisible?: boolean;
  className?: string;
  isFileWorkspace?: boolean;
  children: ReactNode;
}) {
  const session = useSession();
  const isLocalWorkspace = !session.settingsOpen && session.workspace === "local";
  const [isBusy, setIsBusy] = useState(false);
  const isRunning = useRef(false);
  async function refresh() {
    if (isRunning.current || isRefreshing) return false;
    isRunning.current = true;
    setIsBusy(true);
    try {
      await onRefresh();
      return true;
    } catch {
      // 各页面在对应阅读区显示 query.error，避免同一次失败出现两条提示。
      return false;
    } finally {
      isRunning.current = false;
      setIsBusy(false);
    }
  }
  return (
    <Page title={title} heading={false} flush onRefresh={refresh} refreshing={isBusy || isRefreshing}>
      <section className={`text-page flex flex-1 flex-col min-w-0 min-h-0 h-full @container/text-page ${className}`} aria-label={title}>
        <header className={cn(
          "text-page-header drag-region flex shrink-0 items-center gap-3 @max-[481px]/text-page:gap-x-2 @max-[481px]/text-page:gap-y-1",
          isFileWorkspace
            ? "h-11 min-h-11 flex-nowrap overflow-x-auto overflow-y-hidden px-3 py-1.5 whitespace-nowrap *:shrink-0 [&_:is(h1,button,input)]:box-border [&_:is(h1,button,input)]:h-8 [&_:is(h1,button,input)]:min-h-8 [&_:is(h1,button,input)]:text-sm [&_button[aria-label=刷新]]:w-8"
            : "min-h-10 px-4 py-1 @max-[481px]/text-page:flex-wrap",
        )}>
          {isLocalWorkspace ? null : <h1 className={cn("m-0 text-[14px] font-semibold", isFileWorkspace ? "flex items-center" : "leading-6")}>{title}</h1>}
          {status ? <div className="flex flex-wrap items-center gap-2 text-muted text-[12px] @max-[481px]/text-page:order-3 @max-[481px]/text-page:basis-full">{status}</div> : null}
          {headerControls ? <div className={cn("text-page-header-controls flex min-w-0 items-center gap-3", !isFileWorkspace && "overflow-x-auto")}>{headerControls}</div> : null}
          {actions || isRefreshVisible ? <div className="flex items-center gap-2 ml-auto flex-nowrap">
            {actions}
            {isRefreshVisible ? <CurrentTextRefresh onRefresh={() => void refresh()} refreshing={isBusy || isRefreshing} /> : null}
          </div> : null}
        </header>
        {controls ? <div className="flex flex-wrap items-center gap-y-2 gap-x-4 pt-0 px-3 pb-2">{controls}</div> : null}
        <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col px-3 pb-3", !isFileWorkspace && "gap-2")}>{children}</div>
      </section>
    </Page>
  );
}

export function TextViewTabs<T extends string>({ label, items, value, onChange }: {
  label: string;
  items: readonly { key: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <RadioGroup variant="plain" aria-label={label} value={value} onChange={onChange}
      options={items.map(item => ({ value: item.key, label: item.label }))}
      className="flex flex-wrap gap-1 in-[.text-page-header-controls]:flex-nowrap in-[.text-page-header-controls]:whitespace-nowrap"
      itemClassName={buttonVariants({ variant: "plain", className: "min-h-8 cursor-pointer rounded-control px-3 text-[14px] text-muted aria-checked:bg-item-selected aria-checked:font-semibold aria-checked:text-item-selected-text not-aria-checked:hover:bg-item-hover not-aria-checked:hover:text-ink focus-visible:-outline-offset-2 focus-visible:outline-accent" })} />
  );
}

export function TextCopy({ text, label, children, isDisabled = false, variant = "inline" }: {
  text: string; label: string; children?: ReactNode; isDisabled?: boolean; variant?: "inline" | "content" | "code";
}) {
  const { copy, copied, isFailed, isBusy } = useCopyFeedback("text", [text]);
  const isCopied = copied === text;
  const feedback = isCopied ? "已复制" : isFailed ? "复制失败，请重试" : "";
  const isCode = variant === "code";
  const tip = isCode && isCopied ? feedback : label;
  return (
    <span className={cn("text-copy inline-flex shrink-0", variant === "inline" ? "relative" : "absolute top-2.5 right-3 z-3")}>
      <Button variant="plain" aria-label={tip} data-tip={tip} disabled={isDisabled || !text || isBusy}
        className={cn(
          "cursor-pointer rounded-control hover:bg-item-hover hover:text-ink focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:cursor-default disabled:opacity-40",
          variant === "inline" ? "size-7 text-inherit" : "size-7.5 border border-muted bg-graphite text-graphite-text",
          isCode && (isCopied ? "border-success text-success" : "opacity-60 hover:opacity-100"),
        )}
        aria-busy={isBusy} onClick={() => void copy(text)}>
        {children}
        {isCopied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      </Button>
      <span role="status" className={isCode && isCopied ? "sr-only" : "absolute top-full right-0 z-11 py-1 px-2 whitespace-nowrap bg-tooltip text-tooltip-text rounded-control [font:12px_var(--font-sans)] empty:hidden"}>{feedback}</span>
    </span>
  );
}

export function TextReader({ path, sourceLabel, text, isLoading = false, isRefreshing = false, error,
  emptyText = "暂无内容", size, footer, children }: {
  path?: string;
  sourceLabel?: string;
  text: string;
  isLoading?: boolean;
  isRefreshing?: boolean;
  error?: string;
  emptyText?: string;
  size?: number;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const displayPath = path?.replace(/^\/Users\/[^/]+|^\/home\/[^/]+|^[A-Za-z]:\\Users\\[^\\]+/, "~") || "—";
  const slash = Math.max(displayPath.lastIndexOf("/"), displayPath.lastIndexOf("\\"));
  return (
    <section className={textReaderStyles.reader} aria-label={sourceLabel || "文本阅读"} aria-busy={isLoading || isRefreshing}>
      <div className={textReaderStyles.location}>
        {sourceLabel ? <span className="shrink-0">{sourceLabel}</span> : null}
        <div className="flex items-center min-w-0 max-w-full font-mono focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2" tabIndex={0} aria-label={path || "暂无路径"} data-tip={path || undefined}>
          <span className="truncate flex-initial peer">{slash >= 0 ? displayPath.slice(0, slash + 1) : ""}</span>
          <span className="max-w-full flex-none truncate peer-not-empty:max-w-[65%]">{displayPath.slice(slash + 1)}</span>
        </div>
        <TextCopy text={path || ""} label={sourceLabel ? "复制来源" : "复制路径"} />
      </div>
      {error ? <p className={textReaderStyles.error} role="alert">{error}{text ? "；当前显示上次读取的内容。" : ""}</p> : null}
      <div className="relative flex-1 min-h-0 overflow-hidden bg-graphite text-graphite-text">
        <TextCopy text={text} label="复制内容" variant="content" isDisabled={isLoading} />
        {isLoading ? <p className={textReaderStyles.placeholder} role="status">加载中…</p>
          : text ? children : <p className={textReaderStyles.placeholder}>{error ? "内容读取失败" : emptyText}</p>}
      </div>
      <footer className="flex shrink-0 justify-between items-center gap-2 min-h-7 pt-2 text-[12px] text-muted group-[.file-workspace]/files:h-7 group-[.file-workspace]/files:px-3 group-[.file-workspace]/files:pt-0">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>{isLoading ? "读取中…" : `${text ? splitTextLines(text).length : 0} 行`}</span>
          {size !== undefined && !isLoading ? <span>{formatBytes(size)}</span> : null}
          {footer}
        </div>
        {isRefreshing && !isLoading ? <span role="status">刷新中…</span> : null}
      </footer>
    </section>
  );
}

export function TextFileList({ files, path, onSelect, location, isLoading = false, variant = "workspace" }: {
  files: { path: string; name: string; detail?: string; diffKind?: string }[];
  path: string;
  onSelect: (path: string) => void;
  location?: string;
  isLoading?: boolean;
  variant?: "workspace" | "localSources" | "remoteSources";
}) {
  const isWorkspace = variant === "workspace";
  const isLocal = variant === "localSources";
  const sourcesEmpty = isLocal ? "无源文件" : "目录为空";
  const workspaceEmpty = isLoading ? "加载中…" : "暂无文件";
  return (
    <nav className={cn("flex flex-col min-h-0 min-w-0", isWorkspace
      ? "bg-surface group-[.file-workspace]/files:border-r group-[.file-workspace]/files:border-line"
      : "surface-float overflow-hidden")} aria-label="文件列表">
      {isWorkspace ? (
        <div className="flex shrink-0 items-center justify-between gap-2 h-9 py-0 px-3 text-[12px] text-muted">
          <span className="truncate font-mono group-[.file-workspace]/files:font-sans group-[.file-workspace]/files:font-semibold group-[.file-workspace]/files:text-ink" data-tip-overflow data-tip={location}>{location || "文件"}</span><span className="shrink-0">{files.length} 个文件</span>
        </div>
      ) : null}
      <div className="min-h-0 overflow-auto">
        {files.map((file) => (
          <Button variant="row" key={file.path} aria-current={file.path === path ? "true" : undefined}
            className={cn("h-table-row cursor-pointer gap-2 px-3 not-aria-[current=true]:hover:bg-item-hover aria-[current=true]:bg-item-selected aria-[current=true]:font-semibold focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2",
              isLocal ? "aria-[current=true]:text-info" : "aria-[current=true]:text-item-selected-text")}
            data-diff-kind={file.diffKind}
            onClick={() => onSelect(file.path)}>
            <span className={cn("min-w-0 flex-1 truncate font-mono", isWorkspace ? "text-[14px] leading-[normal]" : "text-sm")}
              data-tip={isLocal ? undefined : file.name} data-tip-overflow>{file.name}</span>
            {file.detail ? <small className={cn(
              "shrink-0 text-[12px] font-normal text-muted",
              file.diffKind && "rounded-control bg-warn-soft px-1.5 py-0.5 text-warn",
              file.diffKind === "removed" && "bg-danger-soft text-danger",
              file.diffKind === "added" && "bg-info-soft text-info",
            )}>{file.detail}</small> : null}
          </Button>
        ))}
        {!files.length && (isWorkspace || !isLoading) ? (
          <p className={cn("m-0 px-3 text-muted", isWorkspace ? "text-[13px]" : "text-sm", isLocal ? "py-6" : "py-4")}>
            {isWorkspace ? workspaceEmpty : sourcesEmpty}
          </p>
        ) : null}
      </div>
    </nav>
  );
}
