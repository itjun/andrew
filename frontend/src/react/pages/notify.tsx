import { Events } from "@wailsio/runtime";
import { Pencil } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/api";
import { DistroBadge } from "@/react/components/distro-badge";
import { TH_STICKY_LINE } from "@/react/components/data-table";
import { MessagesPage } from "@/react/components/notify/messages-page";
import { SetupPage } from "@/react/components/notify/setup-page";
import { Page } from "@/react/components/page";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/react/components/ui/table";
import { Button } from "@/react/components/ui/button";
import { Checkbox } from "@/react/components/ui/checkbox";
import { messageSectionOf, type NotifySource } from "@/react/lib/notify-model";
import { NotifyRulesPage } from "@/react/components/notify/rules-page";
import { ThresholdField } from "@/react/components/notify/threshold-field";
import { NotifyWorkspace } from "@/react/components/notify/page-header";
import {
  subscriptionFocus,
  setSubscriptionFocus,
  useNotifyView,
} from "@/react/components/notify/view-state";
import { InputNumber } from "@/react/components/ui/input-number";
import { SheetLayer, SheetOverlay, SheetPanel } from "@/react/components/ui/sheet";
import { Select } from "@/react/components/ui/select";
import { Switch } from "@/react/components/ui/switch";
import { MOTION_MS, usePresence } from "@/react/lib/motion";
import { cn } from "@/react/lib/utils";
import {
  ALERT_DISK_AVAIL_GB_RANGE,
  ALERT_PERCENT_RANGE,
  updateSettings,
  useSettings,
  type HostResourceAlertBands,
} from "@/react/state/settings";
import { UNGROUPED_ID, useSession } from "@/react/state/session";
import { ALERT_RULES, type ResourceAlertKind } from "@/utils/alerts";
import { globalAlertBands, resolveAlertBands } from "@/utils/alert-bands";
import {
  WATCH_SERVICE_META,
  WATCH_SERVICE_ORDER,
  type WatchServiceName,
} from "@/utils/watchServices";

/*
 * INTEGRATION（系统通知点进来 → 定位消息）：
 * 本页会消费 Wails 事件 `alert-open-host`（payload: { host?, eventId? }）以及
 * window 自定义事件 `1pannel-focus-alert`（detail 同结构），并读取
 * sessionStorage 键 `1pannel-focus-alert-id`（仅 eventId 字符串）。
 *
 * 入口路由必须在 App.tsx 监听 `alert-open-host`：切到 workspace=notify、
 * 按告警类型 setNotifySection(metricMessages|appMessages)、focusMainWindow，
 * 再写入上述 sessionStorage 或 dispatch `1pannel-focus-alert`（本页挂载后才能滚到行）。
 */

const FOCUS_ALERT_STORAGE_KEY = "1pannel-focus-alert-id";
const FOCUS_ALERT_WINDOW_EVENT = "1pannel-focus-alert";

type FocusAlertPayload = { host?: string; eventId?: string };

export function NotifyPage() {
  const session = useSession();
  const [focusAlertId, setFocusAlertId] = useState("");
  const setNotifySection = session.setNotifySection;

  useEffect(() => {
    let cancelled = false;

    async function applyFocus(payload: FocusAlertPayload) {
      const payloadEventId = (payload.eventId || "").trim();
      const host = (payload.host || "").trim();
      let events: Awaited<ReturnType<typeof api.listAlertHistory>> = [];
      try {
        events = await api.listAlertHistory(0);
      } catch {
        /* 列表失败仍尽量用 payload 里的 id */
      }
      if (cancelled) return;

      let focusId = payloadEventId;
      if (!focusId && host) {
        const list = events.filter((e) => (e.host || "").trim() === host);
        const unread = list.find((e) => !e.read);
        focusId = unread?.id || list[0]?.id || "";
      }
      if (!focusId) return;

      const ev = events.find((e) => e.id === focusId);
      setNotifySection(ev ? messageSectionOf(ev.kind || "") : "metricMessages");
      setFocusAlertId(focusId);
      try {
        sessionStorage.removeItem(FOCUS_ALERT_STORAGE_KEY);
      } catch {
        /* ignore */
      }
    }

    // 挂载时消费 App 预先写入的 id（从其它工作区点进来）
    try {
      const pending = (
        sessionStorage.getItem(FOCUS_ALERT_STORAGE_KEY) || ""
      ).trim();
      if (pending) void applyFocus({ eventId: pending });
    } catch {
      /* ignore */
    }

    const offWails = Events.On(
      "alert-open-host",
      (ev: { data?: FocusAlertPayload }) => {
        void applyFocus(ev?.data || {});
      },
    );

    const onWindowFocus = (ev: Event) => {
      const detail = (ev as CustomEvent<FocusAlertPayload>).detail || {};
      void applyFocus(detail);
    };
    window.addEventListener(FOCUS_ALERT_WINDOW_EVENT, onWindowFocus);

    return () => {
      cancelled = true;
      offWails();
      window.removeEventListener(FOCUS_ALERT_WINDOW_EVENT, onWindowFocus);
    };
  }, [setNotifySection]);

  if (session.notifySection === "setup") return <SetupPage />;
  if (
    session.notifySection === "metricRules" ||
    session.notifySection === "appRules" ||
    session.notifySection === "certRules"
  ) {
    const source =
      session.notifySection === "metricRules"
        ? "metric"
        : session.notifySection === "appRules"
          ? "app"
          : "cert";
    return <NotifyRulesPage key={source} source={source} />;
  }
  if (
    session.notifySection === "metricSubs" ||
    session.notifySection === "appSubs"
  ) {
    return (
      <SubsPage key={session.notifySection} kind={session.notifySection} />
    );
  }
  return (
    <MessagesPage
      key={session.notifySection}
      kind={session.notifySection}
      focusAlertId={focusAlertId}
      onFocusConsumed={() => setFocusAlertId("")}
    />
  );
}

function serviceLabel(name: WatchServiceName): string {
  const meta = WATCH_SERVICE_META.find((item) => item.name === name);
  if (meta) return meta.label;
  return name;
}

function SubsPage({ kind }: { kind: "metricSubs" | "appSubs" }) {
  const session = useSession();
  const settings = useSettings(state => state);
  const source: NotifySource = kind === "metricSubs" ? "metric" : "app";
  const [view, setView] = useNotifyView(kind, {
    groupFilter: "all",
    scrollTop: 0,
  });
  const [focus, setFocus] = useState(() => subscriptionFocus(source));
  const [bandsHost, setBandsHost] = useState<string | undefined>();
  const tableRef = useRef<HTMLDivElement>(null);
  const lastBandsHostRef = useRef<string | undefined>(undefined);
  const groupFilter = focus ? "all" : view.groupFilter;
  function setGroupFilter(groupFilter: string) {
    setFocus(undefined);
    setSubscriptionFocus(source);
    setView({ ...view, groupFilter, scrollTop: 0 });
  }
  useEffect(() => {
    const node = tableRef.current;
    if (!node) return;
    if (focus) {
      const row = [
        ...node.querySelectorAll<HTMLElement>("[data-notify-host]"),
      ].find((item) => item.dataset.notifyHost === focus.host);
      // 只滚动矩阵，避免 scrollIntoView 同时移动外层内容并藏起页头。
      if (row) {
        const bounds = node.getBoundingClientRect();
        const target = row.getBoundingClientRect();
        node.scrollTop += target.top - bounds.top - (node.clientHeight - target.height) / 2;
      }
      const checkbox = [
        ...(row?.querySelectorAll<HTMLElement>('[role="checkbox"]') || []),
      ].find(
        (item) =>
          item.getAttribute("aria-label") === `${focus.host} ${focus.field}`,
      );
      if (checkbox) {
        const bounds = node.getBoundingClientRect();
        const target = checkbox.getBoundingClientRect();
        const frozenEnd = node.querySelector("th.notify-sub-host")?.getBoundingClientRect().right || bounds.left;
        if (target.right > bounds.right - 16) node.scrollLeft += target.right - bounds.right + 16;
        else if (target.left < frozenEnd + 16) node.scrollLeft += target.left - frozenEnd - 16;
        checkbox.focus({ preventScroll: true });
      }
    } else node.scrollTop = view.scrollTop;
  }, [focus, session.orderedHosts, groupFilter]);

  // orderedHosts 已按分组顺序、组内主机顺序排列，未分组放在最后。
  const subscriptionGroups = useMemo(() => {
    const map = new Map<string, { label: string; hosts: string[] }>();
    for (const host of session.orderedHosts) {
      const name = host.name || "";
      if (!name) continue;
      const id = session.groupIdOf(name) || UNGROUPED_ID;
      let group = map.get(id);
      if (!group) {
        group = { label: session.groupName(id), hosts: [] };
        map.set(id, group);
      }
      group.hosts.push(name);
    }
    return [...map.values()];
  }, [session.orderedHosts, session.groupIdOf, session.groupName]);

  // 筛选项与表格共用同一份分组，只显示有主机的分组。
  const groupButtons = useMemo(() => {
    return [
      { value: "all", label: "全部分组" },
      ...subscriptionGroups.map((group) => ({ value: group.label, label: group.label })),
    ];
  }, [subscriptionGroups]);

  const rows = useMemo(() => subscriptionGroups
    .filter((group) => groupFilter === "all" || group.label === groupFilter)
    .flatMap((group) => group.hosts.map((host) => ({
      host,
      groupLabel: group.label,
    }))), [groupFilter, subscriptionGroups]);

  const activeBandsHost =
    kind === "metricSubs" &&
    bandsHost &&
    rows.some((row) => row.host === bandsHost)
      ? bandsHost
      : undefined;
  if (activeBandsHost) lastBandsHostRef.current = activeBandsHost;
  const bandsPresence = usePresence(!!activeBandsHost, MOTION_MS.slow);
  const dockBandsHost = activeBandsHost ?? lastBandsHostRef.current;
  const hostHasCustomBands = !!(
    dockBandsHost && settings.hostResourceAlertBands[dockBandsHost]
  );
  const hostBands = dockBandsHost
    ? resolveAlertBands(dockBandsHost)
    : globalAlertBands(settings);
  const rowSelected = (host: string) =>
    focus?.host === host ||
    (kind === "metricSubs" &&
      bandsPresence.mounted &&
      dockBandsHost === host);

  return (
    <Page heading={false} flush>
      <NotifyWorkspace title={source === "metric" ? "主机系统 · 主机订阅" : "应用服务 · 应用订阅"}>
        <div className="flex shrink-0 flex-wrap items-center gap-4 px-6 pt-4 pb-2 @max-[641px]/notify-content:px-4">
          <Select
            aria-label="按主机分组筛选"
            value={groupFilter}
            onChange={setGroupFilter}
            options={groupButtons}
            className="w-44"
          />
        </div>
        {focus ? (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-4 px-6 pt-1 pb-2 text-[12px] text-muted @max-[641px]/notify-content:px-4">
            <span>
              当前定位：{focus.host} /{" "}
              {source === "metric"
                ? ALERT_RULES.find((rule) => rule.kind === focus.field)?.name ||
                  focus.field
                : focus.field}
            </span>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setFocus(undefined);
                setSubscriptionFocus(source);
              }}
            >
              取消定位
            </Button>
          </div>
        ) : null}
        <div className="flex min-h-0 min-w-0 flex-1">
          <div
            ref={tableRef}
            className="mt-2 ml-6 min-h-0 min-w-0 flex-1 overflow-auto [--notify-group-width:128px] @max-[641px]/notify-content:ml-4"
            onScroll={(event) => {
              if (!focus)
                setView({ ...view, scrollTop: event.currentTarget.scrollTop });
            }}
          >
            <Table className="min-w-[680px]">
              {/* z-20 压过分组、主机列的 z-10，纵向滚动时表头盖住吸左列 */}
              <TableHeader className="sticky top-0 z-20 bg-surface text-xs font-semibold text-muted">
                <TableRow className="h-table-head *:whitespace-nowrap">
                  <TableHead
                    className={cn(
                      "relative w-12 min-w-12 px-2 text-center font-semibold",
                      TH_STICKY_LINE,
                    )}
                  >
                    序
                  </TableHead>
                  <TableHead
                    className={cn(
                      "sticky left-0 z-10 w-(--notify-group-width) max-w-(--notify-group-width) min-w-(--notify-group-width) bg-surface px-3 text-center font-semibold",
                      TH_STICKY_LINE,
                    )}
                  >
                    分组
                  </TableHead>
                  <TableHead
                    className={cn(
                      "notify-sub-host sticky left-(--notify-group-width) min-w-[180px] z-10 bg-surface px-3 font-semibold",
                      TH_STICKY_LINE,
                    )}
                  >
                    主机
                  </TableHead>
                  {kind === "metricSubs" ? (
                    <>
                      {ALERT_RULES.map((rule) => (
                        <TableHead
                          key={rule.kind}
                          className={cn(
                            "relative min-w-[72px] px-3 text-center font-semibold",
                            TH_STICKY_LINE,
                          )}
                        >
                          {rule.name}
                        </TableHead>
                      ))}
                    </>
                  ) : (
                    <>
                    <TableHead className={cn("relative min-w-[72px] px-3 font-semibold", TH_STICKY_LINE)}>Java 组件</TableHead>
                    {WATCH_SERVICE_ORDER.map((svc) => (
                      <TableHead
                        key={svc}
                        className={cn(
                          "relative min-w-[72px] px-3 text-center font-semibold",
                          TH_STICKY_LINE,
                        )}
                      >
                        {serviceLabel(svc)}
                      </TableHead>
                    ))}
                    </>
                  )}
                  {kind === "metricSubs" ? (
                    <TableHead
                      className={cn(
                        "relative w-12 min-w-[72px] px-2 text-center font-semibold",
                        TH_STICKY_LINE,
                      )}
                    >
                      <span className="sr-only">操作</span>
                    </TableHead>
                  ) : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <TableRow className="h-table-row border-b border-line">
                    <TableCell
                      className="px-3 text-muted"
                      colSpan={
                        kind === "metricSubs"
                          ? ALERT_RULES.length + 4
                          : WATCH_SERVICE_ORDER.length + 4
                      }
                    >
                      没有匹配的主机
                    </TableCell>
                  </TableRow>
                ) : (
                  rows.map(({ host, groupLabel }, index) => {
                    const selected = rowSelected(host);
                    return (
                      <TableRow
                        key={host}
                        data-notify-host={host}
                        className={cn(
                          "h-table-row border-b border-line",
                          selected && "bg-item-selected",
                        )}
                      >
                        <TableCell className="px-2 text-center font-mono text-xs tabular-nums text-muted">
                          {index + 1}
                        </TableCell>
                        <TableCell
                          className={cn(
                            "sticky left-0 z-10 w-(--notify-group-width) max-w-(--notify-group-width) min-w-(--notify-group-width) border-r border-line px-3 text-center font-medium",
                            selected
                              ? "bg-item-selected text-item-selected-text"
                              : "bg-surface",
                          )}
                        >
                          <span
                            className="block max-w-[calc(var(--notify-group-width)-24px)] truncate"
                            title={groupLabel}
                          >
                            {groupLabel}
                          </span>
                        </TableCell>
                        <TableCell
                          className={cn(
                            "notify-sub-host sticky left-(--notify-group-width) min-w-[180px] z-20 px-3",
                            selected
                              ? "bg-item-selected text-item-selected-text"
                              : "bg-surface",
                          )}
                        >
                          {kind === "metricSubs" ? (
                            <>
                              <span>{host}</span>
                              {settings.hostResourceAlertBands[host] ? (
                                <span className="ml-2 text-xs text-muted">
                                  自定义阈值
                                </span>
                              ) : null}
                            </>
                          ) : (
                            host
                          )}
                        </TableCell>
                        {kind === "metricSubs" ? (
                          <>
                            {ALERT_RULES.map((rule) => (
                              <TableCell key={rule.kind} className="p-0">
                                <Checkbox
                                  variant="matrix"
                                  aria-label={`${host} ${rule.kind}`}
                                  checked={(
                                    settings.hostResourceNotifySubs[host] || []
                                  ).includes(rule.kind)}
                                  onChange={(checked) =>
                                    toggleResource(
                                      host,
                                      rule.kind,
                                      checked,
                                      settings.hostResourceNotifySubs,
                                    )
                                  }
                                />
                              </TableCell>
                            ))}
                            <TableCell className="px-2 text-center">
                              <Button
                                variant="icon"
                                type="button"
                                aria-label={`编辑 ${host} 预警阈值`}
                                data-tip="编辑预警阈值"
                                aria-pressed={
                                  bandsPresence.mounted &&
                                  dockBandsHost === host
                                }
                                className="aria-pressed:bg-item-selected aria-pressed:text-item-selected-text"
                                onClick={() => setBandsHost(host)}
                              >
                                <Pencil size={14} aria-hidden="true" />
                              </Button>
                            </TableCell>
                          </>
                        ) : (
                          <>
                          <TableCell className="max-w-72 px-3 text-xs" title="在组件监测的 Java 应用详情中管理">
                            {settings.javaSubscriptions.filter((r) => r.host === host).map((r) => r.name + " ≥ " + r.minimum).join("、") || "—"}
                          </TableCell>
                          {WATCH_SERVICE_ORDER.map((svc) => (
                            <TableCell key={svc} className="p-0">
                              <Checkbox
                                variant="matrix"
                                aria-label={`${host} ${svc}`}
                                disabled={settings.javaSubscriptions.some((r) => r.host === host && r.legacy === svc)}
                                checked={(
                                  settings.hostAppNotifySubs[host] || []
                                ).includes(svc)}
                                onChange={(checked) =>
                                  toggleAppService(
                                    host,
                                    svc,
                                    checked,
                                    settings.hostAppNotifySubs,
                                  )
                                }
                              />
                            </TableCell>
                          ))}
                          </>
                        )}
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </div>
        {kind === "metricSubs" &&
        bandsPresence.mounted &&
        dockBandsHost ? (
          <SheetLayer className="absolute inset-0 z-20 flex justify-end">
            <SheetOverlay
              data-open={bandsPresence.visible ? "true" : "false"}
              aria-label="关闭预警阈值"
              onClick={() => setBandsHost(undefined)}
            />
            <SheetPanel
              variant="dock"
              className="@max-[641px]/notify-content:w-[min(320px,46vw)]"
              data-open={bandsPresence.visible ? "true" : "false"}
              aria-label={`${dockBandsHost} 预警阈值`}
            >
              <div className="min-h-0 flex-1 overflow-auto px-5 pb-4 pt-5">
                <div className="host-form-heading mb-6 flex items-start gap-4">
                  <DistroBadge
                    osRelease={session.osRelease[dockBandsHost]}
                  />
                  <div className="min-w-0 flex-1 truncate text-lg font-semibold leading-tight text-ink">
                    {dockBandsHost}
                  </div>
                  <Button
                    variant="icon"
                    size="icon-lg"
                    type="button"
                    aria-label="关闭"
                    className="hover:text-muted"
                    onClick={() => setBandsHost(undefined)}
                  >
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M18 6L6 18" />
                      <path d="M6 6l12 12" />
                    </svg>
                  </Button>
                </div>
                <section className="mb-4 flex min-h-8 items-center justify-between gap-3 text-[14px] text-ink">
                  <span>使用全局默认</span>
                  <Switch
                    checked={!hostHasCustomBands}
                    aria-label={`${dockBandsHost} 使用全局默认`}
                    onChange={(useGlobal) => {
                      if (useGlobal) {
                        const next = { ...settings.hostResourceAlertBands };
                        delete next[dockBandsHost];
                        updateSettings({ hostResourceAlertBands: next });
                        return;
                      }
                      const g = globalAlertBands(settings);
                      updateSettings({
                        hostResourceAlertBands: {
                          ...settings.hostResourceAlertBands,
                          [dockBandsHost]: {
                            warn: g.warn,
                            danger: g.danger,
                            diskAvailWarnGb: g.warnGb,
                            diskAvailDangerGb: g.dangerGb,
                          },
                        },
                      });
                    }}
                  />
                </section>
                <section className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 text-[14px] text-ink">
                  <ThresholdField label="警告占比" layout="dock" unit="%">
                    <InputNumber
                      value={hostBands.warn}
                      min={ALERT_PERCENT_RANGE.min}
                      max={ALERT_PERCENT_RANGE.max}
                      disabled={!hostHasCustomBands}
                      onCommit={(warn) =>
                        patchHostBands(
                          dockBandsHost,
                          settings.hostResourceAlertBands,
                          { warn },
                        )
                      }
                      aria-label={`${dockBandsHost} 警告档占比`}
                      className="w-full"
                    />
                  </ThresholdField>
                  <ThresholdField label="危险占比" layout="dock" unit="%">
                    <InputNumber
                      value={hostBands.danger}
                      min={ALERT_PERCENT_RANGE.min}
                      max={ALERT_PERCENT_RANGE.max}
                      disabled={!hostHasCustomBands}
                      onCommit={(danger) =>
                        patchHostBands(
                          dockBandsHost,
                          settings.hostResourceAlertBands,
                          { danger },
                        )
                      }
                      aria-label={`${dockBandsHost} 危险档占比`}
                      className="w-full"
                    />
                  </ThresholdField>
                  <ThresholdField label="磁盘可用警告" layout="dock" unit="GB">
                    <InputNumber
                      value={hostBands.warnGb}
                      min={ALERT_DISK_AVAIL_GB_RANGE.min}
                      max={ALERT_DISK_AVAIL_GB_RANGE.max}
                      disabled={!hostHasCustomBands}
                      onCommit={(diskAvailWarnGb) =>
                        patchHostBands(
                          dockBandsHost,
                          settings.hostResourceAlertBands,
                          { diskAvailWarnGb },
                        )
                      }
                      aria-label={`${dockBandsHost} 磁盘可用警告 GB`}
                      className="w-full"
                    />
                  </ThresholdField>
                  <ThresholdField label="磁盘可用危险" layout="dock" unit="GB">
                    <InputNumber
                      value={hostBands.dangerGb}
                      min={ALERT_DISK_AVAIL_GB_RANGE.min}
                      max={ALERT_DISK_AVAIL_GB_RANGE.max}
                      disabled={!hostHasCustomBands}
                      onCommit={(diskAvailDangerGb) =>
                        patchHostBands(
                          dockBandsHost,
                          settings.hostResourceAlertBands,
                          { diskAvailDangerGb },
                        )
                      }
                      aria-label={`${dockBandsHost} 磁盘可用危险 GB`}
                      className="w-full"
                    />
                  </ThresholdField>
                </section>
              </div>
            </SheetPanel>
          </SheetLayer>
        ) : null}
      </NotifyWorkspace>
    </Page>
  );
}

function patchHostBands(
  host: string,
  current: Record<string, HostResourceAlertBands>,
  patch: Partial<HostResourceAlertBands>,
) {
  const base = current[host] || {
    warn: globalAlertBands().warn,
    danger: globalAlertBands().danger,
    diskAvailWarnGb: globalAlertBands().warnGb,
    diskAvailDangerGb: globalAlertBands().dangerGb,
  };
  updateSettings({
    hostResourceAlertBands: {
      ...current,
      [host]: { ...base, ...patch },
    },
  });
}

function toggleResource(
  host: string,
  kind: ResourceAlertKind,
  on: boolean,
  current: Record<string, ResourceAlertKind[]>,
) {
  const list = new Set(current[host] || []);
  if (on) list.add(kind);
  else list.delete(kind);
  updateSettings({ hostResourceNotifySubs: { ...current, [host]: [...list] } });
}

function toggleAppService(
  host: string,
  service: string,
  on: boolean,
  current: Record<string, string[]>,
) {
  const list = new Set(current[host] || []);
  if (on) list.add(service);
  else list.delete(service);
  updateSettings({ hostAppNotifySubs: { ...current, [host]: [...list] } });
}
