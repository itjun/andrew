import { ChevronRight, Globe, Network, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { DetailFact, OverviewDetails } from "@/react/components/local/overview-details";
import { formatIpLocation } from "@/utils/ip-location";
import { OverviewIpList } from "./overview-ip";

export function OverviewNetwork({ details, notice, children, publicIP, location }: {
  details: ReactNode;
  notice?: ReactNode;
  children: ReactNode;
  publicIP?: string;
  location?: string;
}) {
  const displayLocation = publicIP && location ? formatIpLocation(location) : "";
  return (
    <section className="local-summary-network" aria-label="网络摘要">
      <div className="overview-section-heading">
        <h2><Network size={19} aria-hidden />网络</h2>
        <OverviewDetails label="网络详情" trigger={<>网络详情<ChevronRight size={15} aria-hidden /></>}>
          <h2><Network size={19} aria-hidden />网络</h2>
          {details}
        </OverviewDetails>
      </div>
      {notice}
      <div className="local-summary-interfaces">
        {children}
        <OverviewInterface icon={Globe} label="公网 IP" addresses={publicIP}
          extra={displayLocation ? <span title={location}>{displayLocation}</span> : null}>
          <DetailFact label="公网 IP"><OverviewIpList values={publicIP} /></DetailFact>
          <DetailFact label="归属地">{location || "—"}</DetailFact>
        </OverviewInterface>
      </div>
    </section>
  );
}

export function OverviewInterface({ icon: Icon, label, name, addresses, state, extra, children }: {
  icon: LucideIcon;
  label: string;
  name?: string;
  addresses?: string | string[] | null;
  state?: string;
  extra?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="local-summary-interface">
      <OverviewDetails label={name ? `${name} 网卡详情` : `${label}详情`} className="local-summary-network-icon"
        trigger={<Icon size={26} strokeWidth={1.7} aria-hidden />}>
        <h2><Icon size={19} aria-hidden />{name || label}</h2>
        <dl>{children}</dl>
      </OverviewDetails>
      <div className="local-summary-interface-copy">
        <div>
          <strong>{label}</strong>
          {name ? <span className="font-mono">{name}</span> : null}
          {state ? <span className="overview-link-state" data-connected={state === "已连接"} title={state}>
            <span className={state === "已连接" ? "sr-only" : undefined}>{state}</span>
          </span> : null}
          {extra}
        </div>
        <OverviewIpList values={addresses} />
      </div>
    </div>
  );
}
