import { useMutation } from "@tanstack/react-query";
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import { ArrowLeft } from "lucide-react";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { api } from "@/api";
import { handleMenuKey } from "@/react/components/ui/action-menu";
import { Notice, Page } from "@/react/components/page";
import {
  IncidentDetail,
  LevelTag,
  StatusLed,
} from "@/react/components/notify/incident-detail";
import { NotifyWorkspace } from "@/react/components/notify/page-header";
import {
  setSubscriptionFocus,
  INITIAL_MESSAGE_VIEW,
  messageViews,
  type MessageView,
  type StatusFilter,
} from "@/react/components/notify/view-state";
import { Button } from "@/react/components/ui/button";
import { Checkbox } from "@/react/components/ui/checkbox";
import { confirmDialog } from "@/react/components/ui/confirm-dialog";
import { MessageActionsMenu, type MessageAction, type MessageMenuTarget } from "@/react/components/notify/message-actions-menu";
import { Select } from "@/react/components/ui/select";
import {
  dayLabel,
  formatClock,
  formatDuration,
  formatDateTime,
  kindLabel,
  type Incident,
} from "@/react/lib/alert-incidents";
import {
  NOTIFY_SOURCE,
  messageSectionOf,
  notifySourceOf,
  sourceForSection,
  unreadEventIds,
  selectedIncident,
  messageListRows,
  type MessageSection,
} from "@/react/lib/notify-model";
import { useAlertFocus, useNotificationHistory } from "@/react/lib/use-notification-history";
import { submitOnce, useIsSubmitting } from "@/react/lib/submit-once";
import { useFlashMessage } from "@/react/lib/use-flash-message";
import { cn } from "@/react/lib/utils";
import { useSession } from "@/react/state/session";
import { useSettings } from "@/react/state/settings";
import { ALERT_RULES } from "@/utils/alerts";
import { formatErr } from "@/utils/format";
import { WATCH_SERVICE_ORDER } from "@/utils/watchServices";

const DAY_HEIGHT = 32;

export function MessagesPage({
  kind,
  focusAlertId,
  onFocusConsumed,
}: {
  kind: MessageSection;
  focusAlertId: string;
  onFocusConsumed: () => void;
}) {
  const source = sourceForSection(kind);
  const info = NOTIFY_SOURCE[source];
  const appPage = source === "app";
  const certPage = source === "cert";
  const session = useSession();
  const settings = useSettings(({ hostAppNotifySubs, hostResourceNotifySubs }) => ({ hostAppNotifySubs, hostResourceNotifySubs }));
  const flash = useFlashMessage();
  const query = useNotificationHistory();
  const { refetch } = query;
  const store = messageViews[kind];
  // 滚动位置只在返回列表时读取，滚动过程中无需刷新整个详情页。
  const view = useStore(store, useShallow(({ scrollTop: _offset, ...filters }) => filters));
  const setView = store.setState;
  const [now, setNow] = useState(Date.now);
  const [narrow, setNarrow] = useState(true);
  // 同一条告警可能被多次打开，告警和恢复也共用一个事件组。仅在收到新定位时重新滚动。
  const [focusRequest, setFocusRequest] = useState<{ id: string }>();
  const focusOverride = focusRequest?.id ?? "";
  const [menu, setMenu] = useState<MessageMenuTarget | null>(null);
  const actionKeys = ["alert-history-write"];
  const isBusy = useIsSubmitting(actionKeys);
  const isOperating = useRef(false);
  const layoutRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef(new Map<string, HTMLButtonElement>());
  const autoMarked = useRef(new Set<string>());
  const consumeFocus = useEffectEvent(onFocusConsumed);
  const followEvent = useEffectEvent((eventId: string, eventKind: string) => {
    const target = useAlertFocus.getState().target;
    if (target?.isLocatingRow && target.eventId === eventId) session.setNotifySection(messageSectionOf(eventKind), eventId);
  });
  useLayoutEffect(() => {
    const node = layoutRef.current;
    if (!node) return;
    const resize = () => setNarrow(node.clientWidth < 900);
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const pageIncidents = useMemo(
    () => query.incidents.filter((inc) => notifySourceOf(inc.kind) === source),
    [query.incidents, source],
  );
  const { visible, inScope, unreadCount, clearable } = useMemo(() => {
    const visible: Incident[] = [];
    const inScope: Incident[] = [];
    const clearable: Incident[] = [];
    let unreadCount = 0;
    for (const inc of pageIncidents) {
      const isKind = view.kindFilter === "all" || (certPage ? inc.host : inc.kind) === view.kindFilter;
      const isStatus = view.statusFilter === "all"
        || (view.statusFilter === "open" && (certPage ? !inc.up : inc.status === "active"))
        || (view.statusFilter === "closed" && (certPage ? !!inc.up : inc.status === "resolved"))
        || (view.statusFilter === "unclosed" && inc.status === "unclosed");
      const isMatch = isKind && isStatus;
      const isInScope = isMatch && (!view.unreadOnly || inc.unread);
      // 临时定位和自动已读后保留的详情只参与展示，不扩大批量操作范围。
      if (isInScope || inc.id === focusOverride || (isMatch && inc.id === view.selectedId)) visible.push(inc);
      if (!isInScope) continue;
      inScope.push(inc);
      if (inc.unread) unreadCount++;
      if (inc.status !== "active") clearable.push(inc);
    }
    return { visible, inScope, unreadCount, clearable };
  }, [pageIncidents, view.kindFilter, view.statusFilter, view.unreadOnly, view.selectedId, focusOverride, certPage]);
  const { rows, indexById } = useMemo(() => messageListRows(visible), [visible]);
  const isLocating = useAlertFocus(state => !!state.target) || !!focusAlertId;
  const selected = selectedIncident(visible, isLocating && !view.selectedId ? null : view.selectedId, focusOverride);
  const isListHidden = narrow && view.detailOpen && !!selected;
  const virtual = useVirtualizer<HTMLDivElement, HTMLElement>({
    count: rows.length,
    // 窄屏看详情时停止监听滚动，否则延迟到达的滚动结束事件会读到隐藏列表的 0。
    getScrollElement: () => isListHidden || !rows.length ? null : listRef.current,
    initialOffset: () => store.getState().scrollTop,
    useCachedMeasurements: isListHidden,
    getItemKey: useCallback((index: number) => rows[index].key, [rows]),
    estimateSize: index => "incident" in rows[index] ? 73 : DAY_HEIGHT,
    scrollPaddingStart: DAY_HEIGHT,
    overscan: 6,
    rangeExtractor: useCallback((range: Range) => {
      const indices = defaultRangeExtractor(range);
      const header = rows[range.startIndex].headerIndex;
      if (header < indices[0]) indices.unshift(header);
      return indices;
    }, [rows]),
  });
  const items = virtual.getVirtualItems();
  const hasActive = pageIncidents.some((inc) => inc.status === "active");
  const statuses: { value: StatusFilter; label: string }[] = certPage
    ? [
        { value: "all", label: "全部状态" },
        { value: "open", label: "到期提醒" },
        { value: "closed", label: "已续期" },
      ]
    : [
        { value: "all", label: "全部状态" },
        { value: "open", label: appPage ? "异常中" : "进行中" },
        { value: "closed", label: "已恢复" },
        { value: "unclosed", label: "未记录恢复" },
      ];
  const kindOptions = useMemo(() => {
    if (certPage)
      return [
        { value: "all", label: "全部主机" },
        ...[...new Set([...pageIncidents.map((inc) => inc.host), ...(view.kindFilter === "all" ? [] : [view.kindFilter])])].map((host) => ({
          value: host,
          label: host,
        })),
      ];
    const options = appPage
      ? WATCH_SERVICE_ORDER.map((service) => ({
          value: `app:${service}`,
          label: service as string,
        }))
      : ALERT_RULES.map((rule) => ({
          value: rule.kind as string,
          label: rule.name as string,
        }));
    for (const inc of pageIncidents)
      if (!options.some((option) => option.value === inc.kind))
        options.push({ value: inc.kind, label: kindLabel(inc.kind) });
    if (view.kindFilter !== "all" && !options.some((option) => option.value === view.kindFilter))
      options.push({ value: view.kindFilter, label: kindLabel(view.kindFilter) });
    const kinds = new Set(pageIncidents.map((inc) => inc.kind));
    return [
      { value: "all", label: appPage ? "全部服务" : "全部指标" },
      ...options.filter((option) => option.value === view.kindFilter || kinds.has(option.value)),
    ];
  }, [pageIncidents, certPage, appPage, view.kindFilter]);
  // 一级栏和列表共用 alerts 查询。写入后回读一次即可，失败时也要同步部分已保存的结果。
  const mark = useMutation({
    networkMode: "always",
    mutationFn: (ids: string[]) => api.markAlertsRead(ids),
    onSettled: () => refetch(),
  });
  const remove = useMutation({
    networkMode: "always",
    mutationFn: (ids: string[]) => api.deleteAlertHistory(ids),
    onSettled: () => refetch(),
  });
  function runAction(action: () => Promise<unknown>) {
    return submitOnce(isOperating, async () => {
      flash.clearError();
      try {
        await action();
      } catch (error) {
        flash.showError(formatErr(error));
      }
    }, actionKeys)();
  }
  function markRead(incidents: Incident[]) {
    const ids = unreadEventIds(incidents, query.data || []);
    if (ids.length) void runAction(() => mark.mutateAsync(ids));
  }
  const menuIncident = menu?.incidentId
    ? visible.find((inc) => inc.id === menu.incidentId)
    : undefined;
  useEffect(() => {
    if (menu && (!menu.anchor.isConnected || (menu.incidentId && !menuIncident)))
      setMenu(null);
  }, [menu, menuIncident, items]);
  function openMenu(incidentId: string, anchor: HTMLElement, point?: { x: number; y: number }) {
    setMenu({ incidentId, anchor, point });
  }
  function openContextMenu(incident: Incident, event: MouseEvent<HTMLElement>) {
    event.preventDefault();
    const anchor = itemRefs.current.get(incident.id);
    if (anchor) openMenu(incident.id, anchor, { x: event.clientX, y: event.clientY });
  }
  useEffect(() => {
    if (!hasActive) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasActive]);
  useEffect(() => {
    // 通知定位完成前保留当前选择。首次进入时不能先预览并读掉列表第一条。
    if (isLocating) {
      if (view.selectedId === "") setView({ selectedId: null });
      return;
    }
    if (!selected && (view.selectedId || focusOverride) && query.isSuccess && !isBusy) {
      setFocusRequest(undefined);
      setView({ selectedId: null, detailOpen: false });
      return;
    }
    if (!selected?.unread || (narrow && !view.detailOpen) || menu || isBusy || isOperating.current) return;
    const ids = unreadEventIds([selected], query.data || []);
    const key = ids.join("|");
    if (!key || autoMarked.current.has(key)) return;
    autoMarked.current.add(key);
    if (!view.selectedId && !focusOverride)
      setView({ selectedId: selected.id });
    void runAction(() => mark.mutateAsync(ids));
  }, [selected, narrow, view.detailOpen, view.selectedId, query.data, query.isSuccess, isBusy, menu, isLocating, focusOverride, setView]);
  useLayoutEffect(() => {
    if (!query.data || isListHidden || !focusRequest) return;
    const index = indexById.get(focusRequest.id);
    if (index !== undefined) virtual.scrollToIndex(index, { align: "center" });
  }, [query.data, isListHidden, focusRequest, virtual]);
  useEffect(() => {
    const id = focusAlertId.trim();
    if (!id || !query.data) return;
    const target = query.incidents.find(inc => inc.eventIds.includes(id));
    if (!target) return;
    if (notifySourceOf(target.kind) !== source) {
      followEvent(id, target.kind);
      return;
    }
    setFocusRequest({ id: target.id });
    setView({ detailOpen: true });
    consumeFocus();
  }, [focusAlertId, query.incidents, query.data, source]);
  function cancelFocus() {
    setMenu(null);
    setFocusRequest(undefined);
    if (isLocating) {
      useAlertFocus.setState({ target: undefined });
      onFocusConsumed();
    }
  }
  function changeFilter(patch: Partial<MessageView>) {
    cancelFocus();
    setView({
      ...patch,
      selectedId: null,
      scrollTop: 0,
      detailOpen: false,
    });
    if (listRef.current) listRef.current.scrollTop = 0;
  }
  function select(id: string, focus = false) {
    cancelFocus();
    setView({ selectedId: id, detailOpen: true });
    const index = indexById.get(id);
    if (!focus || narrow || index === undefined) return;
    virtual.scrollToIndex(index, {
      onSettled: isReached => {
        if (isReached) itemRefs.current.get(id)?.focus({ preventScroll: true });
      },
    });
  }
  function onListKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (
      (event.key !== "ArrowDown" && event.key !== "ArrowUp") ||
      event.nativeEvent.isComposing ||
      !visible.length ||
      menu
    )
      return;
    event.preventDefault();
    const index = selected
      ? visible.findIndex((inc) => inc.id === selected.id)
      : -1;
    select(
      visible[
        Math.min(
          visible.length - 1,
          Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1)),
        )
      ].id,
      true,
    );
  }
  function openSubscriptions(incident?: Incident) {
    setSubscriptionFocus(source, incident);
    session.setNotifySection(info.subscriptions);
  }
  async function deleteIncident(incident: Incident) {
    const accepted = await confirmDialog({
      title: "删除这条消息？",
      body: `「${incident.host || info.label} / ${kindLabel(incident.kind)}」${formatDateTime(incident.startAt || incident.lastAt)} 的消息及关联记录将一起删除。${incident.status === "active" ? "事件仍在进行，之后的恢复记录会单独出现。" : ""}此操作不可撤销。`,
      theme: "danger",
      confirmText: "删除",
    });
    if (!accepted) return;
    await remove.mutateAsync(incident.eventIds);
    const index = visible.findIndex((item) => item.id === incident.id);
    const next = visible[index + 1] || visible[index - 1];
    setView((previous) => {
      if (previous.selectedId !== incident.id && (previous.selectedId || selected?.id !== incident.id)) return previous;
      return { selectedId: next && next.id !== incident.id ? next.id : "", detailOpen: !!next };
    });
    setFocusRequest(current => current?.id === incident.id ? undefined : current);
  }
  async function clearVisible() {
    if (!clearable.length) return;
    const kept = inScope.length - clearable.length;
    const accepted = await confirmDialog({
      title: `清理 ${clearable.length} 条历史消息？`,
      body: `仅删除「${info.label}」当前结果中的 ${clearable.length} 条历史消息。筛选：${kindOptions.find((option) => option.value === view.kindFilter)?.label || view.kindFilter}，${statuses.find((status) => status.value === view.statusFilter)?.label}${view.unreadOnly ? "，只看未读" : ""}。${kept ? `进行中的 ${kept} 条会保留。` : ""}此操作不可撤销。`,
      theme: "danger",
      confirmText: "清理",
    });
    if (!accepted) return;
    await remove.mutateAsync(clearable.flatMap((inc) => inc.eventIds));
    const removedIds = new Set(clearable.map((inc) => inc.id));
    setView((previous) => previous.selectedId && removedIds.has(previous.selectedId)
      ? { selectedId: "", detailOpen: false }
      : previous);
    setFocusRequest(current => current && removedIds.has(current.id) ? undefined : current);
  }
  const subscribed = appPage
    ? Object.values(settings.hostAppNotifySubs).some(
        (items) => items.length > 0,
      )
    : Object.values(settings.hostResourceNotifySubs).some(
        (items) => items.length > 0,
      );
  function incidentActions(incident: Incident): MessageAction[] {
    const isHostAvailable = !!incident.host && incident.host !== "本机";
    return [
      ...(incident.unread ? [{ label: "标记已读", isDisabled: isBusy, run: () => markRead([incident]) }] : []),
      ...(isHostAvailable ? [{ label: "打开主机", run: () => session.openHost(incident.host, "monitor") }] : []),
      ...(certPage || isHostAvailable ? [{ label: "调整订阅", run: () => openSubscriptions(incident) }] : []),
      { label: "删除消息", isDanger: true, isSeparated: true, isDisabled: isBusy, run: () => void runAction(() => deleteIncident(incident)) },
    ];
  }
  return (
    <Page
      heading={false}
      flush
      onRefresh={async () => {
        await refetch({ throwOnError: true });
        return true;
      }}
    >
      <NotifyWorkspace title={info.title}>
        <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line px-6 py-3 @max-[761px]/notify-content:items-start @max-[641px]/notify-content:px-4">
          <div className="flex min-w-0 flex-wrap items-center gap-3 @max-[761px]/notify-content:w-full">
          <Select
            aria-label={
              certPage ? "按主机筛选" : appPage ? "按服务筛选" : "按指标筛选"
            }
            value={view.kindFilter}
            onChange={(kindFilter) => changeFilter({ kindFilter })}
            options={kindOptions}
            className="w-32"
          />
          <Select
            aria-label="按状态筛选"
            value={view.statusFilter}
            onChange={(statusFilter) => changeFilter({ statusFilter })}
            options={statuses}
            className="w-32"
          />
          <Checkbox
            checked={view.unreadOnly}
            onChange={(unreadOnly) => changeFilter({ unreadOnly })}
          >
            只看未读
          </Checkbox>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2 @max-[761px]/notify-content:ml-0" role="group" aria-label="当前筛选结果操作">
            <Button
              aria-label={`当前结果全部已读（${unreadCount} 条）`}
              data-tip="将当前筛选结果中的未读消息标记为已读"
              disabled={isBusy || !unreadCount}
              onClick={() => markRead(inScope)}
            >
              全部已读
              <span className="font-mono text-xs text-muted tabular-nums">{unreadCount}</span>
            </Button>
            <Button
              variant="ghost"
              className="text-danger"
              aria-label={`清理当前结果历史（${clearable.length} 条）`}
              data-tip="清理当前筛选结果中的历史消息，保留进行中消息"
              disabled={isBusy || !clearable.length}
              onClick={() => void runAction(clearVisible)}
            >
              清理历史
              <span className="font-mono text-xs tabular-nums">{clearable.length}</span>
            </Button>
          </div>
        </div>
        {focusOverride ? (
          <div className="flex flex-wrap items-center justify-between gap-3 bg-raised px-6 py-2 text-[12px] text-muted">
            <span>通知定位：临时显示此消息，原筛选已保留。</span>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setFocusRequest(undefined)}
            >
              恢复原筛选
            </Button>
          </div>
        ) : null}
        {query.error ? (
          <div className="p-4">
            <Notice text={`消息读取失败：${formatErr(query.error)}`} />
            <Button size="sm" className="mt-2" onClick={() => void refetch()}>
              重试
            </Button>
          </div>
        ) : null}
        <div
          ref={layoutRef}
          className="flex min-h-0 flex-1 overflow-hidden"
        >
          <div
            ref={listRef}
            className={cn(
              "flex min-h-0 flex-col overflow-y-auto",
              !selected || narrow ? "flex-1" : "w-[clamp(280px,34%,400px)] shrink-0 border-r border-line",
              isListHidden && "hidden",
            )}
            aria-label={`${info.label}消息列表`}
            onKeyDown={onListKeyDown}
            onScroll={(event) => {
              const scrollTop = event.currentTarget.scrollTop;
              if (!isListHidden && !focusOverride)
                setView({ scrollTop });
            }}
          >
            {query.isPending ? (
              <p role="status" className="p-4 text-sm text-muted">
                正在读取消息…
              </p>
            ) : !rows.length && !query.error ? (
              <div className="flex flex-col items-start gap-3 p-4 text-sm leading-6 text-muted">
                <p>
                  {pageIncidents.length
                    ? "没有符合筛选条件的消息。"
                    : certPage
                      ? "暂无证书提醒。等待主机扫描结果；暂无记录不代表证书正常。"
                      : appPage
                        ? subscribed
                          ? "已订阅应用服务，暂无异常与恢复记录。"
                          : "尚未订阅应用服务，选择主机与服务后可接收探活消息。"
                        : subscribed
                          ? "已订阅主机指标，暂无告警与恢复记录。"
                          : "尚未订阅主机指标，选择需要接收告警的主机与指标。"}
                </p>
                <Button
                  size="sm"
                  onClick={() =>
                    pageIncidents.length
                      ? changeFilter(INITIAL_MESSAGE_VIEW)
                      : openSubscriptions()
                  }
                >
                  {pageIncidents.length
                    ? "重置筛选"
                    : certPage
                      ? "查看提醒规则"
                      : appPage
                        ? "订阅应用服务"
                        : "订阅主机指标"}
                </Button>
              </div>
            ) : (
              <ul className="relative shrink-0" style={{ height: virtual.getTotalSize() }}>
                {items.map(({ key, index, start }) => {
                  const row = rows[index];
                  if (!("incident" in row)) {
                    // 用当天最后一条消息的底边限制吸顶范围，让下一个日期自然顶走上一个。
                    const end = virtual.measurementsCache[index + row.count].end;
                    return (
                      <li key={key} role="presentation" className="pointer-events-none absolute inset-x-0"
                        style={{ top: start, height: end - start }}>
                        <h3 ref={virtual.measureElement} data-index={index}
                          className="pointer-events-auto sticky top-0 z-[1] flex h-8 items-center justify-between bg-surface px-4 text-xs text-muted">
                          <span>{dayLabel(row.day)}</span>
                          <span className="font-mono tabular-nums">{row.count}</span>
                        </h3>
                      </li>
                    );
                  }
                  const inc = row.incident;
                  return (
                    <li key={key} ref={virtual.measureElement} data-index={index}
                      aria-posinset={row.position} aria-setsize={visible.length}
                      className="absolute inset-x-0" style={{ top: start }}>
                      <IncidentRow
                        inc={inc}
                        now={now}
                        selected={selected?.id === inc.id}
                        appPage={appPage}
                        onClick={() => select(inc.id)}
                        isMenuOpen={menu?.incidentId === inc.id}
                        onContextMenu={(event) => openContextMenu(inc, event)}
                        onOpenMenu={(anchor) => openMenu(inc.id, anchor)}
                        buttonRef={node => {
                          if (node) itemRefs.current.set(inc.id, node);
                          else itemRefs.current.delete(inc.id);
                        }}
                      />
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {selected ? (
            <div className={cn(
              "min-h-0 min-w-0 flex-1 overflow-y-auto",
              narrow && (view.detailOpen ? "flex flex-col" : "hidden"),
            )}>
              {narrow ? (
                <div className="border-b border-line px-6 py-3">
                  <Button
                    variant="ghost"
                    onClick={() => setView({ detailOpen: false })}
                  >
                    <ArrowLeft size={16} strokeWidth={1.5} aria-hidden />
                    返回列表
                  </Button>
                </div>
              ) : null}
              <IncidentDetail
                incident={selected}
                all={pageIncidents}
                now={now}
                onSelect={(id) => select(id, true)}
                onOpenHost={(host) => session.openHost(host, "monitor")}
                onOpenSubs={() => openSubscriptions(selected)}
                onDelete={() => void runAction(() => deleteIncident(selected))}
                isBusy={isBusy}
              />
            </div>
          ) : null}
        </div>
      </NotifyWorkspace>
      {menu && menuIncident ? (
        <MessageActionsMenu
          target={menu}
          label={`${menuIncident.host} ${kindLabel(menuIncident.kind)} 消息操作`}
          items={incidentActions(menuIncident)}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </Page>
  );
}

function IncidentRow({
  inc,
  now,
  selected,
  appPage,
  onClick,
  isMenuOpen,
  onContextMenu,
  onOpenMenu,
  buttonRef,
}: {
  inc: Incident;
  now: number;
  selected: boolean;
  appPage: boolean;
  onClick: () => void;
  isMenuOpen: boolean;
  onContextMenu: (event: MouseEvent<HTMLElement>) => void;
  onOpenMenu: (anchor: HTMLElement) => void;
  buttonRef: (node: HTMLButtonElement | null) => void;
}) {
  const trigger = inc.escalation?.value || inc.down?.value || "";
  const summary =
    inc.status === "notice"
      ? (inc.down || inc.up)?.title
      : inc.status === "resolved"
        ? appPage
          ? `异常 ${formatDuration(inc.endAt - inc.startAt)}`
          : [
              inc.up?.peak ? `峰值 ${inc.up.peak}` : "",
              inc.up?.value ? `回落 ${inc.up.value}` : "",
              `持续 ${formatDuration(inc.endAt - inc.startAt)}`,
            ]
              .filter(Boolean)
              .join("，")
        : inc.status === "unclosed"
          ? trigger && `触发 ${trigger}`
          : `${trigger ? `触发 ${trigger}，` : ""}持续 ${formatDuration(now - inc.startAt)}`;
  return (
    <div
      className={cn("relative min-w-0", isMenuOpen && "outline-1 -outline-offset-1 outline-accent")}
      onContextMenu={onContextMenu}
      onKeyDown={(event) => handleMenuKey(event, onOpenMenu)}
    >
    <Button
      variant="row"
      ref={buttonRef}
      type="button"
      aria-current={selected || undefined}
      onClick={onClick}
      className={cn(
        "motion-colors flex-col items-stretch gap-1 border-b border-line px-4 py-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-focus",
        selected ? "bg-item-selected" : "hover:bg-item-hover",
      )}
    >
      <span className="flex min-h-6 items-center gap-2 text-sm">
        <span
          className={cn(
            "min-w-0 truncate",
            inc.unread && "font-semibold",
            selected && "text-item-selected-text",
          )}
        >
          {appPage ? inc.service || kindLabel(inc.kind) : inc.host || "—"}
        </span>
        <LevelTag inc={inc} />
        <span className="min-w-0 truncate text-muted">
          {appPage ? inc.host : kindLabel(inc.kind)}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-2">
          {inc.unread ? (
            <span
              aria-label="未读"
              className="size-1.5 rounded-tag bg-accent"
            />
          ) : null}
          <span className="font-mono text-xs text-muted tabular-nums">
            {formatClock(inc.startAt || inc.lastAt)}
          </span>
        </span>
      </span>
      <span className="flex min-h-5 min-w-0 items-center gap-2 text-xs leading-5 text-muted">
        <StatusLed inc={inc} />
        <span className="truncate">{summary}</span>
      </span>
    </Button>
    </div>
  );
}
