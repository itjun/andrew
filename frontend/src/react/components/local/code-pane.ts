import "./local.css";

// 虚拟日志与语法高亮共用阅读面，行号和高亮器生成的标签由 local.css 处理。
export const codePane = {
  frame: "local-code-pane relative flex h-full min-h-0 min-w-0 flex-1 flex-col bg-graphite",
  copy: "local-code-copy absolute top-2.5 right-3 z-2 size-7.5 cursor-pointer rounded-control border border-muted bg-graphite text-graphite-text opacity-60 hover:bg-item-hover hover:text-ink hover:opacity-100 data-copied:border-success data-copied:text-success data-copied:opacity-100",
  pre: "local-code-pre m-0 box-border h-full min-h-0 flex-1 overflow-auto bg-graphite px-5 py-4 font-mono text-[14px] leading-[1.55] whitespace-pre text-graphite-text scheme-dark select-text [tab-size:2] [counter-reset:ng-line]",
} as const;
