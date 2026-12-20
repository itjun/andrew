import { cn } from "@/react/lib/utils";
import { Button } from "@/react/components/ui/button";
import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CurrentTextRefresh } from "@/react/components/current-text-refresh";
import { Page } from "@/react/components/page";
import { useSession } from "@/react/state/session";
import { copyText } from "@/utils/clipboard";
import { formatBytes, splitTextLines } from "@/utils/format";
import "@/react/styles/text-reader.css";

export const textReaderStyles = {
  reader: "text-reader flex flex-col flex-1 min-h-0 min-w-0 bg-surface",
  location: "text-reader-location relative flex shrink-0 items-center gap-2 h-9 text-muted text-[12px] group-[.file-workspace]/files:px-3",
  placeholder: "text-reader-placeholder m-0 py-4 px-5 font-mono text-[14px]",
  note: "text-page-note m-0 text-[12px] text-muted",
  layout: "text-reader-layout grid grid-cols-[260px_minmax(0,1fr)] gap-(--gap-card) flex-1 min-h-0 min-w-0 @max-[681px]/text-page:grid-cols-[190px_minmax(0,1fr)] @max-[481px]/text-page:grid-cols-1 @max-[481px]/text-page:grid-rows-[132px_minmax(0,1fr)]",
  error: "text-reader-error m-0 py-2 px-3 bg-danger-soft text-ink text-[13px] wrap-anywhere",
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
          {status ? <div className="text-page-status flex flex-wrap items-center gap-2 text-muted text-[12px] @max-[481px]/text-page:order-3 @max-[481px]/text-page:basis-full">{status}</div> : null}
          {headerControls ? <div className={cn("text-page-header-controls flex min-w-0 items-center gap-3", !isFileWorkspace && "overflow-x-auto")}>{headerControls}</div> : null}
          {actions || isRefreshVisible ? <div className="text-page-actions flex items-center gap-2 ml-auto flex-nowrap">
            {actions}
            {isRefreshVisible ? <CurrentTextRefresh onRefresh={() => void refresh()} refreshing={isBusy || isRefreshing} /> : null}
          </div> : null}
        </header>
        {controls ? <div className="text-page-controls flex flex-wrap items-center gap-y-2 gap-x-4 pt-0 px-3 pb-2">{controls}</div> : null}
        <div className={cn("text-page-content flex min-h-0 min-w-0 flex-1 flex-col px-3 pb-3", !isFileWorkspace && "gap-2")}>{children}</div>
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
    <div className="text-view-tabs flex flex-wrap gap-1 in-[.text-page-header-controls]:flex-nowrap in-[.text-page-header-controls]:whitespace-nowrap" role="group" aria-label={label}>
      {items.map((item) => (
        <Button variant="plain" className="min-h-8 cursor-pointer rounded-control px-3 text-[14px] text-muted aria-pressed:bg-item-selected aria-pressed:font-semibold aria-pressed:text-item-selected-text not-aria-pressed:hover:bg-item-hover not-aria-pressed:hover:text-ink focus-visible:-outline-offset-2 focus-visible:outline-accent" key={item.key} aria-pressed={value === item.key}
          onClick={() => onChange(item.key)}>{item.label}</Button>
      ))}
    </div>
  );
}

export function TextCopy({ text, label, children, isDisabled = false, isContent = false }: {
  text: string; label: string; children?: ReactNode; isDisabled?: boolean; isContent?: boolean;
}) {
  const [feedback, setFeedback] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const request = useRef(0);
  const isRunning = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    setFeedback("");
    setIsBusy(false);
    isRunning.current = false;
    return () => { request.current++; clearTimeout(timer.current); };
  }, [text]);
  async function copy() {
    if (isRunning.current || isDisabled || !text) return;
    isRunning.current = true;
    setIsBusy(true);
    clearTimeout(timer.current);
    const id = ++request.current;
    try {
      await copyText(text);
      if (id !== request.current) return;
      setFeedback("已复制");
      timer.current = setTimeout(() => setFeedback(""), 1600);
    } catch {
      if (id === request.current) setFeedback("复制失败，请重试");
    } finally {
      if (id === request.current) { isRunning.current = false; setIsBusy(false); }
    }
  }
  return (
    <span className={isContent ? "text-copy text-copy--content absolute top-2.5 right-3 z-3 inline-flex shrink-0" : "text-copy relative inline-flex shrink-0"}>
      <Button variant="plain" aria-label={label} title={label} disabled={isDisabled || !text || isBusy}
        className={cn(
          "cursor-pointer rounded-control hover:bg-item-hover hover:text-ink focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:cursor-default disabled:opacity-40",
          isContent ? "size-7.5 border border-muted bg-graphite text-graphite-text" : "size-7 text-inherit",
        )}
        aria-busy={isBusy} onClick={() => void copy()}>
        {children}
        {feedback === "已复制" ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      </Button>
      <span className="text-copy-feedback absolute top-full right-0 z-11 py-1 px-2 whitespace-nowrap bg-tooltip text-tooltip-text rounded-control [font:12px_var(--font-sans)] empty:hidden" role="status">{feedback}</span>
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
        {sourceLabel ? <span className="text-reader-source-label shrink-0">{sourceLabel}</span> : null}
        <div className="text-reader-path flex items-center min-w-0 max-w-full font-mono group/path focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2" tabIndex={0} aria-label={path || "暂无路径"}>
          <span className="text-reader-directory truncate flex-initial peer">{slash >= 0 ? displayPath.slice(0, slash + 1) : ""}</span>
          <span className="text-reader-filename max-w-full flex-none truncate peer-not-empty:max-w-[65%]">{displayPath.slice(slash + 1)}</span>
          {path ? <span className="text-reader-full-path hidden absolute top-full left-0 z-10 w-max max-w-[min(640px,100%)] py-2 px-3 border border-line rounded-control bg-tooltip text-tooltip-text wrap-anywhere whitespace-normal group-hover/path:block group-focus/path:block" aria-hidden>{path}</span> : null}
        </div>
        <TextCopy text={path || ""} label={sourceLabel ? "复制来源" : "复制路径"} />
      </div>
      {error ? <p className={textReaderStyles.error} role="alert">{error}{text ? "；当前显示上次读取的内容。" : ""}</p> : null}
      <div className="text-reader-body relative flex-1 min-h-0 overflow-hidden bg-graphite text-graphite-text">
        <TextCopy text={text} label="复制内容" isContent isDisabled={isLoading} />
        {isLoading ? <p className={textReaderStyles.placeholder} role="status">加载中…</p>
          : text ? children : <p className={textReaderStyles.placeholder}>{error ? "内容读取失败" : emptyText}</p>}
      </div>
      <footer className="text-reader-footer flex shrink-0 justify-between items-center gap-2 min-h-7 pt-2 text-[12px] text-muted group-[.file-workspace]/files:h-7 group-[.file-workspace]/files:px-3 group-[.file-workspace]/files:pt-0">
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

export function TextFileList({ files, path, onSelect, location, isLoading = false }: {
  files: { path: string; name: string; detail?: string; diffKind?: string }[];
  path: string;
  onSelect: (path: string) => void;
  location?: string;
  isLoading?: boolean;
}) {
  return (
    <nav className="text-file-list flex flex-col min-h-0 min-w-0 bg-surface group-[.file-workspace]/files:border-r group-[.file-workspace]/files:border-line" aria-label="文件列表">
      <div className="text-file-list-heading flex shrink-0 items-center justify-between gap-2 h-9 py-0 px-3 text-[12px] text-muted">
        <span className="truncate font-mono group-[.file-workspace]/files:font-sans group-[.file-workspace]/files:font-semibold group-[.file-workspace]/files:text-ink" title={location}>{location || "文件"}</span><span className="shrink-0">{files.length} 个文件</span>
      </div>
      <div className="text-file-list-items min-h-0 overflow-auto">
        {files.map((file) => (
          <Button variant="row" key={file.path} aria-current={file.path === path ? "true" : undefined}
            className="h-table-row cursor-pointer gap-2 px-3 not-aria-[current=true]:hover:bg-item-hover aria-[current=true]:bg-item-selected aria-[current=true]:font-semibold aria-[current=true]:text-item-selected-text focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2"
            data-diff-kind={file.diffKind}
            onClick={() => onSelect(file.path)} title={file.name}>
            <span className="min-w-0 flex-1 truncate font-mono text-[14px] leading-[normal]">{file.name}</span>
            {file.detail ? <small className={cn(
              "shrink-0 text-[12px] font-normal text-muted",
              file.diffKind && "rounded-control bg-warn-soft px-1.5 py-0.5 text-warn",
              file.diffKind === "removed" && "bg-danger-soft text-danger",
              file.diffKind === "added" && "bg-info-soft text-info",
            )}>{file.detail}</small> : null}
          </Button>
        ))}
        {!files.length ? <p className="m-0 px-3 py-4 text-[13px] text-muted">{isLoading ? "加载中…" : "暂无文件"}</p> : null}
      </div>
    </nav>
  );
}
