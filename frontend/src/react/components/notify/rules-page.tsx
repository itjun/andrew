import { BellRing } from "lucide-react";
import { Page } from "@/react/components/page";
import { ThresholdField } from "@/react/components/notify/threshold-field";
import { NotifyWorkspace } from "@/react/components/notify/page-header";
import { ruleViews } from "@/react/components/notify/view-state";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/react/components/ui/table";
import { Button } from "@/react/components/ui/button";
import { Checkbox } from "@/react/components/ui/checkbox";
import { InputNumber } from "@/react/components/ui/input-number";
import { RadioGroup } from "@/react/components/ui/radio-group";
import { Switch } from "@/react/components/ui/switch";
import { Badge } from "@/react/components/ui/badge";
import type { NotifySource } from "@/react/lib/notify-model";
import { useSession } from "@/react/state/session";
import {
  ALERT_DISK_AVAIL_GB_RANGE,
  ALERT_PERCENT_RANGE,
  ALERT_REPEAT_RANGE,
  ALERT_SUSTAIN_RANGE,
  updateSettings,
  selectAlertBands,
  useSettings,
  type AlertContentKind,
} from "@/react/state/settings";
import {
  ALERT_RULES,
  LEVEL_LABEL,
  LOAD_WINDOW_LABEL,
  RESOURCE_POLL_MS,
  alertThresholdText,
  levelPercent,
  normalizeAlertLevels,
  type AlertStartLevel,
  type LoadWindow,
  type ResourceAlertKind,
} from "@/utils/alerts";
import { globalAlertBands, type AlertBands } from "@/utils/alert-bands";

const ruleFieldsClass = "mt-4 grid max-w-[820px] grid-cols-[110px_minmax(0,1fr)] items-center gap-4 text-[14px] @max-[641px]/notify-content:grid-cols-[90px_minmax(0,1fr)] @max-[641px]/notify-content:gap-3";

const LEVELS: AlertStartLevel[] = ["warn", "danger"];
function toggleNotifyKind(
  kind: AlertContentKind,
  enabled: boolean,
  current: AlertContentKind[],
) {
  updateSettings({
    alertContentKinds: enabled
      ? [...new Set([...current, kind])]
      : current.filter((value) => value !== kind),
  });
}

function threshold(kind: ResourceAlertKind, level: AlertStartLevel, bands: AlertBands) {
  return kind === "disk"
    ? `≥ ${levelPercent(level, bands)}% 或可用 ≤ ${level === "warn" ? bands.warnGb : bands.dangerGb} GB`
    : alertThresholdText(kind, level, undefined, bands).replace(`${LEVEL_LABEL[level]} `, "");
}

export function NotifyRulesPage({ source }: { source: NotifySource }) {
  const settings = useSettings(state => ({
    ...selectAlertBands(state),
    alertContentKinds: state.alertContentKinds,
    alertLevels: state.alertLevels,
    alertLoadWindow: state.alertLoadWindow,
    alertRepeatMinutes: state.alertRepeatMinutes,
    alertSustain: state.alertSustain,
    notifyRecoverEnabled: state.notifyRecoverEnabled,
  }));
  const session = useSession();
  const store = ruleViews[source];
  const bands = globalAlertBands(settings);
  const label =
    source === "metric"
      ? "主机系统 / 告警规则"
      : source === "app"
        ? "应用服务 / 告警规则"
        : "证书提醒 / 提醒规则";
  return (
    <Page heading={false} flush>
      <NotifyWorkspace title={label}>
        <div
          className="min-h-0 min-w-0 flex-1 overflow-auto p-6 @max-[641px]/notify-content:p-4"
          ref={(node) => {
            if (node && !node.dataset.restored) {
              node.scrollTop = store.getState().scrollTop;
              node.dataset.restored = "true";
            }
          }}
          onScroll={(event) =>
            store.setState({ scrollTop: event.currentTarget.scrollTop })
          }
        >
          {source === "metric" ? (
            <>
              <section>
                <div className="mb-4 flex flex-wrap items-center gap-3">
                  <h2 className="text-base font-semibold">告警规则</h2>
                  <Badge>默认阈值</Badge>
                </div>
                <div className="min-w-0 overflow-auto">
                  <Table className="min-w-[680px] text-[14px] leading-[inherit]">
                    <TableHeader>
                      <TableRow className="*:h-table-head *:border-b *:border-line *:px-4 *:py-2 *:text-[12px] *:font-semibold *:text-muted">
                        <TableHead>指标</TableHead>
                        <TableHead>启用</TableHead>
                        <TableHead>警告档</TableHead>
                        <TableHead>危险档</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {ALERT_RULES.map((rule) => {
                        const enabled = settings.alertContentKinds.includes(
                          rule.kind,
                        );
                        const levels = normalizeAlertLevels(
                          settings.alertLevels[rule.kind],
                        );
                        return (
                          <TableRow key={rule.kind} className="*:border-b *:border-line *:px-4 *:py-3 *:align-middle">
                            <TableCell className="w-[36%]">
                              <strong className="block font-semibold">{rule.name}</strong>
                            </TableCell>
                            <TableCell className="w-16">
                              <Checkbox
                                aria-label={`启用${rule.name}通知`}
                                checked={enabled}
                                onChange={(checked) =>
                                  toggleNotifyKind(
                                    rule.kind,
                                    checked,
                                    settings.alertContentKinds,
                                  )
                                }
                              />
                            </TableCell>
                            {LEVELS.map((level) => (
                              <TableCell key={level}>
                                <Checkbox
                                  aria-label={`${rule.name}${LEVEL_LABEL[level]}档`}
                                  checked={levels.includes(level)}
                                  disabled={
                                    !enabled ||
                                    (levels.includes(level) &&
                                      levels.length === 1)
                                  }
                                  data-tip={
                                    levels.includes(level) &&
                                    levels.length === 1
                                      ? "至少保留一档；可关闭该指标通知"
                                      : undefined
                                  }
                                  onChange={(checked) =>
                                    updateSettings({
                                      alertLevels: {
                                        ...settings.alertLevels,
                                        [rule.kind]: LEVELS.filter((item) =>
                                          item === level
                                            ? checked
                                            : levels.includes(item),
                                        ),
                                      },
                                    })
                                  }
                                >
                                  {threshold(rule.kind, level, bands)}
                                </Checkbox>
                              </TableCell>
                            ))}
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              </section>
              <section className="mt-6 border-t border-line pt-6">
                <h2 className="text-base font-semibold">默认分档</h2>
                <p className="text-xs text-muted mb-3">
                  未单独设置的主机跟这里走；可在主机订阅里按主机覆盖。
                </p>
                <div className={ruleFieldsClass}>
                  <ThresholdField label="警告占比" unit="%">
                    <InputNumber
                      value={settings.alertWarnPercent}
                      min={ALERT_PERCENT_RANGE.min}
                      max={ALERT_PERCENT_RANGE.max}
                      onCommit={(alertWarnPercent) =>
                        updateSettings({ alertWarnPercent })
                      }
                      aria-label="警告档占比"
                      className="w-28"
                    />
                  </ThresholdField>
                  <ThresholdField label="危险占比" unit="%">
                    <InputNumber
                      value={settings.alertDangerPercent}
                      min={ALERT_PERCENT_RANGE.min}
                      max={ALERT_PERCENT_RANGE.max}
                      onCommit={(alertDangerPercent) =>
                        updateSettings({ alertDangerPercent })
                      }
                      aria-label="危险档占比"
                      className="w-28"
                    />
                  </ThresholdField>
                  <ThresholdField label="磁盘可用警告" unit="GB（大分区）">
                    <InputNumber
                      value={settings.alertDiskAvailWarnGb}
                      min={ALERT_DISK_AVAIL_GB_RANGE.min}
                      max={ALERT_DISK_AVAIL_GB_RANGE.max}
                      onCommit={(alertDiskAvailWarnGb) =>
                        updateSettings({ alertDiskAvailWarnGb })
                      }
                      aria-label="磁盘可用警告 GB"
                      className="w-28"
                    />
                  </ThresholdField>
                  <ThresholdField label="磁盘可用危险" unit="GB（大分区）">
                    <InputNumber
                      value={settings.alertDiskAvailDangerGb}
                      min={ALERT_DISK_AVAIL_GB_RANGE.min}
                      max={ALERT_DISK_AVAIL_GB_RANGE.max}
                      onCommit={(alertDiskAvailDangerGb) =>
                        updateSettings({ alertDiskAvailDangerGb })
                      }
                      aria-label="磁盘可用危险 GB"
                      className="w-28"
                    />
                  </ThresholdField>
                </div>
              </section>
              <section className="mt-6 border-t border-line pt-6">
                <h2 className="text-base font-semibold">触发与重复</h2>
                <div className={ruleFieldsClass}>
                  <ThresholdField
                    label="连续采样"
                    unit={<>次（每次 {RESOURCE_POLL_MS / 1000} 秒，共{" "}
                      {(settings.alertSustain * RESOURCE_POLL_MS) / 1000} 秒）</>}
                  >
                    <InputNumber
                      value={settings.alertSustain}
                      min={ALERT_SUSTAIN_RANGE.min}
                      max={ALERT_SUSTAIN_RANGE.max}
                      onCommit={(alertSustain) =>
                        updateSettings({ alertSustain })
                      }
                      aria-label="连续采样次数"
                      className="w-28"
                    />
                  </ThresholdField>
                  <ThresholdField label="重复提醒" unit="分钟，0 为不重复">
                    <InputNumber
                      value={settings.alertRepeatMinutes}
                      min={ALERT_REPEAT_RANGE.min}
                      max={ALERT_REPEAT_RANGE.max}
                      step={5}
                      onCommit={(alertRepeatMinutes) =>
                        updateSettings({ alertRepeatMinutes })
                      }
                      aria-label="重复提醒间隔"
                      className="w-28"
                    />
                  </ThresholdField>
                  <ThresholdField label="负载窗口">
                    <RadioGroup
                      aria-label="负载平均窗口"
                      value={settings.alertLoadWindow}
                      onChange={(alertLoadWindow: LoadWindow) =>
                        updateSettings({ alertLoadWindow })
                      }
                      options={(["load1", "load5", "load15"] as const).map(
                        (value) => ({ value, label: LOAD_WINDOW_LABEL[value] }),
                      )}
                    />
                  </ThresholdField>
                </div>
              </section>
            </>
          ) : source === "app" ? (
            <>
              <section>
                <div className="mb-4 flex flex-wrap items-center gap-3">
                  <h2 className="text-base font-semibold">应用探活通知</h2>
                  <Badge>全局</Badge>
                </div>
                <Switch
                  checked={settings.alertContentKinds.includes("app")}
                  onCheckedChange={(checked) =>
                    toggleNotifyKind("app", checked, settings.alertContentKinds)
                  }
                >
                  启用应用探活通知
                </Switch>
              </section>
              <section className="mt-6 border-t border-line pt-6">
                <h2 className="text-base font-semibold">触发条件</h2>
                <ul className="my-4 flex list-disc flex-col gap-3 pl-5 text-[14px]">
                  <li>进程检查失败</li>
                  <li>健康检查失败</li>
                  <li>入口检查失败</li>
                </ul>
              </section>
              <Button onClick={() => session.setNotifySection("appSubs")}>
                <BellRing size={16} strokeWidth={1.5} aria-hidden />
                管理应用订阅
              </Button>
            </>
          ) : (
            <>
              <section>
                <div className="mb-4 flex flex-wrap items-center gap-3">
                  <h2 className="text-base font-semibold">证书到期提醒</h2>
                  <Badge>全局</Badge>
                </div>
                <Switch
                  checked={settings.alertContentKinds.includes("cert")}
                  onCheckedChange={(checked) =>
                    toggleNotifyKind(
                      "cert",
                      checked,
                      settings.alertContentKinds,
                    )
                  }
                >
                  启用证书到期提醒
                </Switch>
              </section>
              <section className="mt-6 border-t border-line pt-6">
                <h2 className="text-base font-semibold">检测与提醒方式</h2>
                <dl className="my-4 grid grid-cols-[120px_minmax(0,1fr)] gap-4 text-[14px] [&>dt]:text-muted">
                  <dt>检测范围</dt>
                  <dd>主机端支持检测的 /etc/nginx/cert 证书</dd>
                  <dt>扫描频率</dt>
                  <dd>每天 06:00，以主机端扫描结果为准</dd>
                  <dt>到期提醒</dt>
                  <dd>剩余不足 30 天或已过期时，每天提醒一次</dd>
                  <dt>续期提醒</dt>
                  <dd>续期后按全局“恢复时通知”设置发送</dd>
                </dl>
              </section>
            </>
          )}
          <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-line pt-6 text-[14px]">
            <span>
              恢复通知：{settings.notifyRecoverEnabled ? "已开启" : "已关闭"}
            </span>
            <Button
              variant="ghost"
              onClick={() => session.setNotifySection("setup")}
            >
              前往发送渠道查看
            </Button>
          </div>
        </div>
      </NotifyWorkspace>
    </Page>
  );
}
