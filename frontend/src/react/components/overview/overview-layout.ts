// 本机和远程沿用各自的数据与交互，仅共享相同的标题、读数和容器断点。
export const overviewLayout = {
  root: "local-summary @container/local-summary mx-[max(8px,4cqw-16px,(100%-1440px)/2)] mt-[clamp(7px,2.4cqw-16px,20px)] mb-4 flex flex-col gap-[clamp(20px,2.2cqw,30px)]",
  identity: "local-summary-identity flex min-w-0 flex-wrap items-center gap-x-[13px] gap-y-2.5",
  host: "local-summary-host min-w-0 flex-[1_1_310px] @max-[601px]/local-summary:basis-[calc(100%-50px)]",
  title: "text-[clamp(24px,2.3cqw,29px)] leading-[1.3] font-semibold tracking-[-.03em] wrap-anywhere @max-[475px]/local-summary:text-[22px]",
  resources: "local-summary-resources grid grid-cols-[repeat(var(--resource-count,3),minmax(0,1fr))] gap-x-3 gap-y-6 py-1 @max-[601px]/local-summary:grid-cols-2 @max-[311px]/local-summary:grid-cols-[1fr]",
  resource: "local-summary-resource flex min-w-0 flex-col items-center gap-(--gap-card) text-center text-[14px] @max-[741px]/local-summary:text-[13px] [&>button]:rounded-[50%] [&>p]:max-w-full [&>p]:truncate [&>p]:tabular-nums data-[tone=unknown]:[&_strong]:text-muted",
  sectionHeading: "overview-section-heading mb-(--gap-card) [&_:is(h2,button)]:flex [&_:is(h2,button)]:min-h-6 [&_:is(h2,button)]:items-center [&_:is(h2,button)]:gap-[9px] [&_:is(h2,button)]:text-[17px] [&_:is(h2,button)]:font-semibold [&_h2_svg]:text-muted [html.malt_&_h2_svg]:text-[color:var(--color-nav-selected-icon)]",
  trigger: "local-summary-trigger shrink-0 cursor-pointer rounded-control border-0 bg-transparent text-ink aria-expanded:bg-item-selected not-aria-expanded:hover:bg-item-hover focus-visible:outline-offset-4 focus-visible:outline-accent",
  panel: "min-w-0 rounded-[10px] px-[clamp(18px,2cqw,28px)] py-[clamp(13px,1.35cqw,19px)]",
  facts: "bg-[color:var(--color-panel,var(--color-sidebar))] text-[14px] leading-[1.55] tabular-nums [&_dt]:text-muted [&_dd]:min-w-0 [&_dd]:wrap-anywhere",
  diskDetails: "local-summary-disk-details mt-4 [&+.local-summary-disk-details]:border-t [&+.local-summary-disk-details]:border-line [&+.local-summary-disk-details]:pt-4 [&_p]:wrap-anywhere",
} as const;
