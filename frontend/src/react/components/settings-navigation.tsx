import { Button } from "@/react/components/ui/button";
import { SETTINGS_SECTIONS } from "@/react/lib/settings-model";
import { useSession } from "@/react/state/session";

export function SettingsNavigation() {
  const session = useSession();
  const active = session.settingsSection;
  return <nav className="settings-navigation flex w-full flex-col gap-0.5 px-2" aria-label="设置目录">
    {SETTINGS_SECTIONS.map((item) => <Button
      key={item.id}
      variant="row"
      type="button"
      className="min-h-11 cursor-pointer rounded-panel px-3 py-2 text-sm leading-6 text-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      data-rail-key={`settings:${item.id}`}
      aria-current={active === item.id ? "page" : undefined}
      aria-controls={active === item.id ? `settings-${item.id}` : undefined}
      onClick={() => session.setSettingsSection(item.id)}
    >{item.label}</Button>)}
  </nav>;
}
