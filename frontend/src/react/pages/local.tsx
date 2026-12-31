import { useState } from "react";
import { LocalAppsPage } from "@/react/components/local/apps-page";
import { AptSourcesPage } from "@/react/components/apt-sources-page";
import { LocalHostsPage } from "@/react/components/local/hosts-page";
import { LocalMonitorPage } from "@/react/components/local/monitor-page";
import { LocalNetworkPage } from "@/react/components/local/network-page";
import { LocalNginxPage } from "@/react/components/local/nginx-page";
import { LocalOverviewPage } from "@/react/components/local/overview-page";
import { LocalPackagesPage } from "@/react/components/local/packages-page";
import { LocalStoragePage } from "@/react/components/local/storage-page";
import { RunLogPage } from "@/react/components/local/run-log-page";
import { TextViewTabs } from "@/react/components/text-reader";
import { LOCAL_SECTIONS } from "@/react/lib/local-sections";
import { isLinuxPlatform } from "@/react/lib/platform";
import { CronPage } from "./host-ops";
import { useSession } from "@/react/state/session";

export { LOCAL_SECTIONS };

const LOCAL_NETWORK_VIEWS = [
  { key: "network", label: "网络信息" },
  { key: "hosts", label: "Hosts" },
] as const;
type LocalNetworkView = (typeof LOCAL_NETWORK_VIEWS)[number]["key"];

const LOCAL_SOFTWARE_VIEWS = [
  { key: "packages", label: "软件列表" },
  { key: "apt", label: "软件源" },
] as const;
type LocalSoftwareView = (typeof LOCAL_SOFTWARE_VIEWS)[number]["key"];

function LocalNetworkSection() {
  const [view, setView] = useState<LocalNetworkView>("network");
  const switcher = (
    <div className="mr-auto">
      <TextViewTabs label="本机网络视图" items={LOCAL_NETWORK_VIEWS} value={view} onChange={setView} />
    </div>
  );
  if (view === "hosts") return <LocalHostsPage toolbar={switcher} />;
  return <LocalNetworkPage toolbar={switcher} />;
}

function LocalPackagesSection() {
  const [view, setView] = useState<LocalSoftwareView>("packages");
  if (!isLinuxPlatform()) return <LocalPackagesPage />;
  const switcher = (
    <div className="mr-auto">
      <TextViewTabs label="本机软件视图" items={LOCAL_SOFTWARE_VIEWS} value={view} onChange={setView} />
    </div>
  );
  if (view === "apt") return <AptSourcesPage title="软件" toolbar={switcher} />;
  return <LocalPackagesPage toolbar={switcher} />;
}

export function LocalPage() {
  const session = useSession();
  const section = session.localSection;
  if (section === "cron") return <CronPage />;
  if (section === "runLog") return <RunLogPage />;
  if (section === "monitor") return <LocalMonitorPage />;
  if (section === "procs") return <LocalAppsPage />;
  if (section === "packages") return <LocalPackagesSection />;
  if (section === "storage") return <LocalStoragePage />;
  if (section === "network") return <LocalNetworkSection />;
  if (section === "nginx") return <LocalNginxPage />;
  return <LocalOverviewPage />;
}