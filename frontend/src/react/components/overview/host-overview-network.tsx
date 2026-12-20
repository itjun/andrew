import { overviewLayout } from "@/react/components/overview/overview-layout";
import { Cable, Network, Repeat2 } from "lucide-react";
import type { monitor } from "@/api";
import { DetailFact } from "@/react/components/local/overview-details";
import { formatBytes } from "@/utils/format";
import { OverviewIpList } from "./overview-ip";
import { OverviewInterface, OverviewNetwork } from "./overview-network";

const KIND_LABEL: Record<string, string> = { physical: "物理网卡", docker: "Docker", virtual: "虚拟网卡", loopback: "回环", other: "其它" };

export function HostOverviewNetwork({ network, privateIP, publicIP, isUnavailable, isLoading }: {
  network?: monitor.NetworkSnapshot;
  privateIP?: string;
  publicIP?: string;
  isUnavailable: boolean;
  isLoading: boolean;
}) {
  const interfaces = network?.interfaces || [];
  const location = publicIP && publicIP === network?.egressPublicIP ? network.egressPublicLoc : undefined;
  const shown = [...interfaces].sort((a, b) =>
    Number(b.kind === "physical") - Number(a.kind === "physical") ||
    Number(b.state === "UP") - Number(a.state === "UP") ||
    Number(!!b.ipv4?.length) - Number(!!a.ipv4?.length) || a.name.localeCompare(b.name)
  ).slice(0, 3);
  const notice = isUnavailable ? <p className="device-overview-reading-error" role="status">网络采集异常{network ? "，显示上次读数" : ""}</p> : null;
  const details = <>
    {isUnavailable ? <p>{network ? "网络采集异常，以下为最后已知信息" : "网络信息暂不可用"}</p> : null}
    <dl>
      <DetailFact label="内网 IP"><OverviewIpList values={privateIP} /></DetailFact>
      <DetailFact label="公网 IP"><OverviewIpList values={publicIP} /></DetailFact>
      <DetailFact label="公网归属地">{location || "—"}</DetailFact>
      <DetailFact label="默认网关"><OverviewIpList values={network?.defaultGateway} /></DetailFact>
      <DetailFact label="Docker 网桥"><OverviewIpList values={network?.dockerIPs} /></DetailFact>
      <DetailFact label="网卡">{interfaces.length} 个</DetailFact>
    </dl>
    {interfaces.map(iface => <dl key={iface.name} className={overviewLayout.diskDetails}>
      <DetailFact label={iface.name}><OverviewIpList values={iface.ipv4} /></DetailFact>
      <DetailFact label="状态">{iface.state || "未知"}</DetailFact>
    </dl>)}
  </>;
  return (
    <OverviewNetwork publicIP={publicIP} location={location} details={details} notice={notice}>
      {shown.length ? shown.map(iface => {
        const Icon = iface.kind === "physical" ? Cable : iface.kind === "loopback" ? Repeat2 : Network;
        const state = iface.state === "UP" ? "已连接" : iface.state === "DOWN" ? "未连接" : "状态未知";
        return (
          <OverviewInterface key={iface.name} icon={Icon} label={KIND_LABEL[iface.kind] || "网卡"}
            name={iface.name} addresses={iface.ipv4} state={isUnavailable ? "上次读数" : state}>
            {isUnavailable ? <DetailFact label="数据">上次读数</DetailFact> : null}
            <DetailFact label="类型">{KIND_LABEL[iface.kind] || iface.kind || "—"}</DetailFact>
            <DetailFact label="状态">{state}</DetailFact>
            <DetailFact label="IPv4"><OverviewIpList values={iface.ipv4} /></DetailFact>
            <DetailFact label="MAC">{iface.mac || "—"}</DetailFact>
            <DetailFact label="MTU">{iface.mtu || "—"}</DetailFact>
            <DetailFact label="接收（累计）">{formatBytes(iface.rxBytes)}</DetailFact>
            <DetailFact label="发送（累计）">{formatBytes(iface.txBytes)}</DetailFact>
          </OverviewInterface>
        );
      }) : <p className="text-sm text-muted">{isLoading ? "加载中…" : privateIP ? <OverviewIpList values={privateIP} /> : "暂无网卡数据"}</p>}
    </OverviewNetwork>
  );
}
