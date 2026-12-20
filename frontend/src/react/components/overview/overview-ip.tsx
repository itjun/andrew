import { cn } from "@/react/lib/utils";
import { TextCopy } from "@/react/components/text-reader";
import { pureIp } from "@/utils/ip-address";

/** 点击地址或图标都复制地址本身。CIDR、出口说明、SSH 端口只参与显示。 */
export function OverviewIp({ value, suffix = "" }: { value?: string | null; suffix?: string }) {
  const raw = value?.trim() || "";
  const ip = pureIp(raw);
  if (!ip || ip === "—") return <>—{suffix}</>;
  return (
    <span className={cn(
      "local-summary-ip inline-flex min-w-0 max-w-full items-center [&_.text-copy]:max-w-full",
      "[&_button]:size-auto [&_button]:min-h-[27px] [&_button]:min-w-0 [&_button]:gap-1.5 [&_button]:font-mono [&_button]:[text-align:inherit] [&_button]:text-inherit",
      "[&_button_svg]:shrink-0 [&_button_svg]:text-muted [&_button:hover_svg]:text-info",
    )}>
      <TextCopy text={ip} label={`复制 ${ip}`}>
        <span className="min-w-0 wrap-anywhere">{ip}<span className="text-muted">{raw.slice(ip.length)}{suffix}</span></span>
      </TextCopy>
    </span>
  );
}

export function OverviewIpList({ values }: { values?: string[] | string | null }) {
  const addresses = typeof values === "string" ? values.split(",") : values || [];
  const list = addresses.map(value => value.trim()).filter(Boolean);
  if (!list.length) return <>—</>;
  return (
    <span className="local-summary-ip-list inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-2.5 in-[.local-summary-fact]:justify-end">
      {list.map((value, index) => <OverviewIp key={`${value}-${index}`} value={value} />)}
    </span>
  );
}
