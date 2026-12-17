import { TextCopy } from "@/react/components/text-reader";
import { pureIp } from "@/utils/ip-address";

/** 点击地址或图标都复制地址本身。CIDR、出口说明、SSH 端口只参与显示。 */
export function OverviewIp({ value, suffix = "" }: { value?: string | null; suffix?: string }) {
  const raw = value?.trim() || "";
  const ip = pureIp(raw);
  if (!ip || ip === "—") return <>—{suffix}</>;
  return (
    <span className="local-summary-ip">
      <TextCopy text={ip} label={`复制 ${ip}`}>
        <span>{ip}<span className="text-muted">{raw.slice(ip.length)}{suffix}</span></span>
      </TextCopy>
    </span>
  );
}

export function OverviewIpList({ values }: { values?: string[] | string | null }) {
  const addresses = typeof values === "string" ? values.split(",") : values || [];
  const list = addresses.map(value => value.trim()).filter(Boolean);
  if (!list.length) return <>—</>;
  return (
    <span className="local-summary-ip-list">
      {list.map((value, index) => <OverviewIp key={`${value}-${index}`} value={value} />)}
    </span>
  );
}
