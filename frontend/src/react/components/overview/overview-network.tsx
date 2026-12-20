import { overviewLayout } from "@/react/components/overview/overview-layout";
import { Globe, Network, type LucideIcon } from "lucide-react";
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
      <div className={overviewLayout.sectionHeading}>
        <h2>
          <OverviewDetails label="网络详情" trigger={<><Network size={19} aria-hidden />网络</>}>
            <h2><Network size={19} aria-hidden />网络</h2>
            {details}
          </OverviewDetails>
        </h2>
      </div>
      {notice}
      <div className={`local-summary-interfaces ${overviewLayout.panel} grid grid-cols-[repeat(auto-fit,minmax(min(100%,202px),1fr))] gap-5.5 bg-sidebar @max-[931px]/local-summary:has-[>:nth-child(4)]:grid-cols-2 @max-[441px]/local-summary:grid-cols-[1fr]!`}>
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
    <div className="local-summary-interface min-w-0">
      <div className="local-summary-interface-copy min-w-0 text-[14px] wrap-anywhere">
        <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted">
          <OverviewDetails label={name ? `${name} 网卡详情` : `${label}详情`} trigger={<strong className="text-[14px] font-semibold">{label}</strong>}>
            <h2><Icon size={19} aria-hidden />{name || label}</h2>
            <dl>{children}</dl>
          </OverviewDetails>
          {name ? <span className="font-mono">{name}</span> : null}
          {state ? <span className="overview-link-state data-[connected=true]:size-1.5 data-[connected=true]:rounded-full data-[connected=true]:bg-(--meter-ok)" data-connected={state === "已连接"} title={state}>
            <span className={state === "已连接" ? "sr-only" : undefined}>{state}</span>
          </span> : null}
          {extra}
        </div>
        <OverviewIpList values={addresses} />
      </div>
    </div>
  );
}
