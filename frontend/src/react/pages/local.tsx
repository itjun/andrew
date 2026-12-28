import { LocalAppsPage } from "@/react/components/local/apps-page";
import { AptSourcesPage } from "@/react/components/apt-sources-page";
import { LocalHostsPage } from "@/react/components/local/hosts-page";
import { LocalMonitorPage } from "@/react/components/local/monitor-page";
import { LocalNetworkPage } from "@/react/components/local/network-page";
import { LocalNginxPage } from "@/react/components/local/nginx-page";
import { LocalOverviewPage } from "@/react/components/local/overview-page";
import { LocalPackagesPage } from "@/react/components/local/packages-page";
import { LocalStoragePage } from "@/react/components/local/storage-page";
import { LocalSunburstPage } from "@/react/components/local/sunburst-page";
import { RunLogPage } from "@/react/components/local/run-log-page";
import { LOCAL_SECTIONS } from "@/react/lib/local-sections";
import { isLinuxPlatform } from "@/react/lib/platform";
import { CronPage } from "./host-ops";
import { useSession } from "@/react/state/session";

export { LOCAL_SECTIONS };

export function LocalPage() {
  const session = useSession();
  const section = session.localSection;
  if (section === "cron") return <CronPage />;
  if (section === "runLog") return <RunLogPage />;
  if (section === "monitor") return <LocalMonitorPage />;
  if (section === "procs") return <LocalAppsPage />;
  if (section === "packages") return <LocalPackagesPage />;
  if (section === "apt" && isLinuxPlatform()) return <AptSourcesPage />;
  if (section === "storage") return <LocalStoragePage />;
  if (section === "sunburst") return <LocalSunburstPage />;
  if (section === "network") return <LocalNetworkPage />;
  if (section === "nginx") return <LocalNginxPage />;
  if (section === "hosts") return <LocalHostsPage />;
  return <LocalOverviewPage />;
}