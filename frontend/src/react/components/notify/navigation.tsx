import {
  Blocks,
  BookKey,
  Server,
  SlidersHorizontal,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/react/components/ui/button";
import { NOTIFY_SOURCE, type NotifySource } from "@/react/lib/notify-model";
import { useNotificationHistory } from "@/react/lib/use-notification-history";
import { cn } from "@/react/lib/utils";
import { useSession, type NotifySection } from "@/react/state/session";

const groups: { source: NotifySource; icon: LucideIcon }[] = [
  { source: "metric", icon: Server },
  { source: "app", icon: Blocks },
  { source: "cert", icon: BookKey },
];

export function NotifyNavigation() {
  const session = useSession();
  const { unread } = useNotificationHistory();
  function entry(section: NotifySection, label: string, count?: number) {
    const active = session.notifySection === section;
    return (
      <Button
        variant="row"
        key={section}
        type="button"
        className={cn(
          "notify-nav-entry motion-colors min-h-11 justify-between gap-2 rounded-panel py-2 pr-3 pl-10 text-sm leading-6 text-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
          active && "rail-item-active",
        )}
        aria-current={active ? "page" : undefined}
        aria-label={`${NOTIFY_SOURCE[section.startsWith("app") ? "app" : section.startsWith("cert") ? "cert" : "metric"].label} · ${label}`}
        onClick={() => session.setNotifySection(section)}
      >
        <span className="min-w-0 truncate">{label}</span>
        {count !== undefined && count > 0 ? (
          <span className={cn("font-mono text-xs leading-[normal] font-normal tabular-nums", !active && "text-accent")}>
            {count > 99 ? "99+" : count}
          </span>
        ) : null}
      </Button>
    );
  }
  return (
    <nav className="notify-navigation flex min-w-0 flex-col gap-2 px-2" aria-label="通知中心">
      {groups.map(({ source, icon: Icon }) => {
        const info = NOTIFY_SOURCE[source];
        return (
          <section className="flex min-w-0 flex-col gap-0.5" key={source} aria-label={info.label}>
            <h3 className="flex min-h-11 items-center gap-2 px-3 py-2 text-sm leading-6 font-semibold text-ink">
              <Icon size={20} strokeWidth={1.5} aria-hidden />
              {info.label}
            </h3>
            {entry(info.messages, "消息记录", unread[source])}
            {source !== "cert"
              ? entry(info.subscriptions, info.subscriptionLabel)
              : null}
            {entry(info.rules, source === "cert" ? "提醒规则" : "告警规则")}
          </section>
        );
      })}
      <Button
        variant="row"
        type="button"
        className={cn(
          "notify-channel-entry motion-colors min-h-11 flex-col items-stretch gap-2 rounded-control px-3 py-2 text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
          session.notifySection === "setup" && "rail-item-active",
        )}
        aria-current={session.notifySection === "setup" ? "page" : undefined}
        onClick={() => {
          session.setNotifySection("setup");
        }}
      >
        <span className="flex items-center gap-2 text-sm leading-6 font-semibold">
          <SlidersHorizontal size={20} strokeWidth={1.5} aria-hidden />
          发送渠道
        </span>
      </Button>
    </nav>
  );
}
