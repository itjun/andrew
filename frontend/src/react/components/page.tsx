import { Toaster } from "sonner";
import { Alert, AlertDescription } from "@/react/components/ui/alert";
import { Button } from "@/react/components/ui/button";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/react/lib/utils";
import { useRegisterPageRefresh } from "@/react/state/page-refresh";
import { useSession } from "@/react/state/session";

export function Page({
  title,
  actions,
  toolbar,
  children,
  dark = false,
  flush = false,
  onRefresh,
  refreshing = false,
  heading,
  scrollLabel,
  toolsDivider = true,
}: {
  title?: string;
  actions?: ReactNode;
  /** 内容区顶部工具行（路径提示等），本机 / 主机页都显示在页内，不进通栏 */
  toolbar?: ReactNode;
  children: ReactNode;
  dark?: boolean;
  /** 左右分栏等需要贴边铺满时关掉内边距 */
  flush?: boolean;
  /** 当前页面的刷新动作，由 ⌘R / Ctrl+R 调用。 */
  onRefresh?: () => void | Promise<void | boolean>;
  refreshing?: boolean;
  /** 全局模块可指定内容标题；设备页默认使用工具名称。本机默认不显示，可传字符串强制显示。 */
  heading?: string | false;
  /** 可选的可聚焦滚动区域，让长文档支持 PageUp / PageDown 等原生键盘滚动。 */
  scrollLabel?: string;
  /** 页内工具行底部分隔线；组件监测等卡片网格页可关 */
  toolsDivider?: boolean;
}) {
  useRegisterPageRefresh(onRefresh, refreshing);
  // 模块由侧栏高亮标识，标题只在内容区显示，不挂到 C 顶壳层带。
  // 操作留在页内工具行；无主机标签时直接从 C 顶开始，与窗控横向避让。
  const session = useSession();
  const isLocalWorkspace = !session.settingsOpen && session.workspace === "local";
  const isHostWorkspace = isLocalWorkspace || (!session.settingsOpen && session.workspace === "remote" && !!session.activeHost);
  const padded = !flush && !dark;
  // 本机 B 区已标明当前项，C 区默认不重复标题；远程 / 设置仍显示。
  const inlineTitle =
    heading === false
      ? undefined
      : typeof heading === "string"
        ? heading
        : isLocalWorkspace
          ? undefined
          : title !== "概览"
            ? title
            : undefined;

  let inlineToolbar: ReactNode = null;
  if (inlineTitle || toolbar || actions) {
    inlineToolbar = (
      <div
        className={cn(
          "uiux-page-tools drag-region flex min-h-8 min-w-0 shrink-0 flex-wrap items-center gap-3 pb-3",
          toolsDivider && "border-b border-line",
          !padded && "px-[var(--gap-card)] pt-[var(--gap-card)]",
        )}
        data-divider={toolsDivider ? undefined : "false"}
      >
        {inlineTitle ? <h1 className="shrink-0 text-[20px] leading-[1.4] font-semibold">{inlineTitle}</h1> : null}
        <div className={cn("flex min-w-0 flex-1 flex-wrap items-center gap-2", inlineTitle && "justify-end @max-[641px]/page-content:basis-full @max-[641px]/page-content:justify-start")}>{toolbar}{actions}</div>
      </div>
    );
  }

  return (
    <div className="flex h-full data-device:[&_th]:whitespace-nowrap min-h-0 min-w-0 flex-col text-ink" data-device={isHostWorkspace || undefined}>
      {padded ? null : inlineToolbar}
      <div
        data-table-viewport=""
        role={scrollLabel ? "region" : undefined}
        aria-label={scrollLabel}
        tabIndex={scrollLabel ? 0 : undefined}
        className={cn(
          "@container/page-content content-float flex min-w-0 flex-1 flex-col",
          dark && "bg-graphite text-graphite-text",
          /* 默认内容区四周 16px 安全边距，子元素间隙走 --gap-card；区块分段由页面用 gap-section（docs/design/specification.md §4.1 / §4.2） */
          padded && "gap-card p-4",
          scrollLabel && "outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
        )}
      >
        {padded ? inlineToolbar : null}
        {children}
      </div>
    </div>
  );
}

/** 状态提示的四种颜色；warn 是 warning 的旧名 */
type NoticeTone = "success" | "info" | "warning" | "warn" | "error";

/** 实心圆状态图标：圆面 = 主题色（currentColor），符号用 surface 色，亮 / 暗主题都有足够对比 */
function NoticeIcon({ tone }: { tone: NoticeTone }) {
  let symbol: ReactNode;
  if (tone === "success") {
    symbol = <path d="M7.5 12.5l3 3 6-6" fill="none" strokeWidth={2} />;
  } else if (tone === "info") {
    symbol = (
      <>
        <circle cx={12} cy={7.5} r={1.25} className="fill-surface" stroke="none" />
        <path d="M12 11v6" fill="none" strokeWidth={2} />
      </>
    );
  } else {
    symbol = (
      <>
        <path d="M12 7v6" fill="none" strokeWidth={2} />
        <circle cx={12} cy={16.5} r={1.25} className="fill-surface" stroke="none" />
      </>
    );
  }
  return (
    <svg
      viewBox="0 0 24 24"
      className="mt-1 size-4 shrink-0 stroke-surface"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <circle cx={12} cy={12} r={11} fill="currentColor" stroke="none" />
      {symbol}
    </svg>
  );
}

/** 页面提示条，视觉按 TDesign Alert（docs/design/specification.md §8.2）。
 *  warning 只用于常驻的状态说明（如「未检测到…」）或需用户处理的事项；操作结果用 useFlashMessage。 */
export function Notice({
  text,
  tone = "error",
  actions,
  onClose,
}: {
  text: string;
  tone?: NoticeTone;
  actions?: ReactNode;
  /** 传了才显示右侧关闭按钮 */
  onClose?: () => void;
}) {
  return (
    <Alert
      variant={tone}
      className={cn(actions && "flex-wrap", "motion-notice-in")}
    >
      <NoticeIcon tone={tone} />
      <AlertDescription className={actions ? "basis-48" : undefined}>{text}</AlertDescription>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      {onClose ? (
        <Button variant="icon"
          aria-label="关闭提示"
          onClick={event => {
            // 在卸载前让 Sonner 立即归还焦点，避免退场结束时抢走下个控件的焦点。
            event.currentTarget.blur();
            onClose();
          }}
          size="icon-sm" className="-mr-1 focus-visible:text-ink focus-visible:outline-accent"
        >
          <X size={16} strokeWidth={1.5} aria-hidden />
        </Button>
      ) : null}
    </Alert>
  );
}

export function FlashToaster() {
  const offset = { top: "calc(var(--workspace-content-top, 0px) + 16px)" };
  return createPortal(
    <Toaster position="top-center" offset={offset} mobileOffset={offset}
      visibleToasts={1} style={{ zIndex: 100 }} className="pointer-events-none"
      toastOptions={{ className: "pointer-events-auto left-1/2 -translate-x-1/2 w-max max-w-[min(560px,calc(100vw-32px))]" }} />,
    document.body,
  );
}
