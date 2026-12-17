import type { CSSProperties, ReactNode } from "react";
import { OverviewRing, metricIcons } from "./overview-ring";
import { usageTone, type UsageBands, type UsageTone } from "@/react/lib/usage-tone";
import { DetailFact, OverviewDetails as DetailPopup } from "@/react/components/local/overview-details";
import "@/react/components/local/overview-page.css";
import "./device-overview.css";

export type OverviewMetric = {
  id: "cpu" | "memory" | "disk" | "load";
  label: string;
  text: string;
  detail?: string;
  secondary?: string;
  facts?: [string, string][];
  percent?: number;
  isUnavailable?: boolean;
};

const METRIC_ORDER = ["load", "cpu", "memory", "disk"] as const;
const STATUS_TIE = ["disk", "memory", "cpu", "load"] as const;

export type OverviewStatusTone = UsageTone | "unknown";

/** 主机名旁的状态。占比与圆环相同，走 usageTone（可注入该主机 bands）。 */
export function overviewStatusSentence(metrics: OverviewMetric[], options: {
  isLoading?: boolean;
  isUnavailable?: boolean;
  failureTitle?: string;
  bands?: UsageBands;
} = {}): { text: string; tone: OverviewStatusTone } {
  const toneOf = (pct: number) => usageTone(pct, options.bands);
  if (options.isUnavailable) return { text: options.failureTitle || "连接或采集失败", tone: "unknown" };
  if (options.isLoading) return { text: "采集中", tone: "unknown" };
  if (metrics.some(metric => metric.isUnavailable)) return { text: "部分采集异常", tone: "unknown" };
  const attention = metrics.filter(metric => Number.isFinite(metric.percent) && toneOf(metric.percent!) !== "ok");
  if (!attention.length) return { text: "运行正常", tone: "ok" };
  const ordered = [...attention].sort((a, b) => b.percent! - a.percent! || STATUS_TIE.indexOf(a.id) - STATUS_TIE.indexOf(b.id));
  const tone: OverviewStatusTone = ordered.some(metric => toneOf(metric.percent!) === "danger") ? "danger" : "warn";
  const text = ordered.map(metric => {
    if (metric.id === "disk" && toneOf(metric.percent!) === "danger") return "磁盘空间不多";
    const word = toneOf(metric.percent!) === "danger" ? "很高" : "偏高";
    return metric.id === "cpu" ? `CPU ${word}` : `${metric.label}${word}`;
  }).join("，");
  return { text, tone };
}

export function OverviewStatus({ text, tone }: { text: string; tone: OverviewStatusTone }) {
  return (
    <div className="device-overview-status remote-summary-status" role="status" data-tone={tone}>
      <span className="device-overview-status-dot" aria-hidden="true" />
      {text}
    </div>
  );
}

export function OverviewResources({ metrics, isUnavailable = false, isLoading = false, bands }: {
  metrics: OverviewMetric[];
  isUnavailable?: boolean;
  isLoading?: boolean;
  bands?: UsageBands;
}) {
  const ordered = [...metrics].sort((a, b) => METRIC_ORDER.indexOf(a.id) - METRIC_ORDER.indexOf(b.id));

  return (
    <section className="device-overview-resources" aria-label="资源状态" aria-busy={isLoading}>
      <div className="local-summary-resources remote-summary-resources" style={{ "--resource-count": ordered.length } as CSSProperties}>
        {ordered.map((metric) => {
          const Icon = metricIcons[metric.id];
          const isMetricUnavailable = isUnavailable || !!metric.isUnavailable;
          const metricTone = !isMetricUnavailable && Number.isFinite(metric.percent) && metric.percent! >= 0
            ? usageTone(metric.percent!, bands)
            : "unknown";
          return (
            <article className="local-summary-resource" key={metric.id} data-metric={metric.id} data-tone={metricTone}>
              <DetailPopup label={`${metric.label}详情`} trigger={
                <OverviewRing
                  metric={metric.id}
                  value={isMetricUnavailable ? undefined : metric.percent}
                  label={metric.label}
                  valueText={metric.text}
                  tone={metricTone === "unknown" ? undefined : metricTone}
                />
              }>
                <h2><Icon size={19} aria-hidden />{metric.label}</h2>
                {isMetricUnavailable ? <p className="device-overview-reading-error">{metric.text !== "—" ? "上次读数" : "暂无有效读数"}</p> : null}
                {metric.facts?.length ? (
                  <dl>{metric.facts.map(([label, value]) => <DetailFact key={label} label={label}>{value}</DetailFact>)}</dl>
                ) : <p>暂无明细数据</p>}
              </DetailPopup>
              <p data-tip={isMetricUnavailable ? undefined : metric.detail} data-tip-overflow="">{metric.detail || "暂无数据"}</p>
              {metric.secondary ? <p className="local-summary-secondary">{metric.secondary}</p> : null}
              {metric.isUnavailable && !isUnavailable ? <span className="device-overview-reading-error">采集异常</span> : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}

export function OverviewConnections({ privateIP, publicIP, isUnavailable = false }: {
  privateIP?: string;
  publicIP?: string;
  isUnavailable?: boolean;
}) {
  return (
    <section className="device-overview-connections" aria-label="当前连接">
      {isUnavailable ? <p className="device-overview-reading-error" role="status">网络采集异常</p> : null}
      <dl>
        <div><dt>内网</dt><dd>{privateIP || "—"}</dd></div>
        <div><dt>公网</dt><dd>{publicIP || "—"}</dd></div>
      </dl>
    </section>
  );
}

export function OverviewDetails({ children }: { children: ReactNode }) {
  return (
    <section className="device-overview-details" aria-label="系统信息">
      <div className="device-overview-details-body">{children}</div>
    </section>
  );
}
