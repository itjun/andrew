import { useQuery } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { api } from "@/api";
import { Notice } from "@/react/components/page";
import { formatErr } from "@/utils/format";
import { Card, CardContent } from "@/react/components/ui/card";
import { Badge } from "@/react/components/ui/badge";
import { cn } from "@/react/lib/utils";
import { hostAlertPayload } from "@/utils/alertNotify";
import { LEVEL_LABEL } from "@/utils/alerts";
import type { NotifyMessage } from "@/utils/notifyMessage";

type PreviewChannelState = {
  system: boolean;
  inApp: boolean;
  wecom: boolean;
  /** 企业微信开关开着但没填地址 */
  wecomMissingWebhook: boolean;
};

export type PreviewRow = {
  key: string;
  /** 类型名，如「CPU」「应用探活」 */
  name: string;
  host: string;
  kind: string;
  state: "down" | "up";
  /** 行标签，缺省按 state 写「告警」「恢复」；升级行写「升级」 */
  stage?: string;
  message: NotifyMessage;
  /** 非空表示这一行的消息不会发送，写明原因 */
  muted?: string;
};

/** A category's alert or recovery examples, with the three delivery channels side by side. */
export function PreviewMatrix({
  rows,
  channels,
}: {
  rows: PreviewRow[];
  channels: PreviewChannelState;
}) {
  const columns = [
    { key: "system", title: "桌面通知", off: !channels.system },
    { key: "inApp", title: "应用内消息", off: !channels.inApp },
    { key: "wecom", title: "企业微信", off: !channels.wecom },
  ];
  return (
    <div className="flex flex-col gap-6">
      {rows.map((row) => (
        <article key={row.key} aria-label={`${row.name} / ${row.stage || (row.state === "up" ? "恢复" : "告警")}`}>
          {row.stage || row.muted ? (
            <div className="mb-3 flex items-center gap-3 text-sm leading-6">
              {row.stage ? <h5 className="font-semibold">{row.stage}</h5> : null}
              {row.muted ? <span className="text-muted">{row.muted}</span> : null}
            </div>
          ) : null}
          <div className="grid grid-cols-3 gap-4 @max-[901px]/settings:grid-cols-1">
            {columns.map((column, index) => (
              <section className="flex min-w-0 flex-col gap-3" key={column.key} aria-label={column.title}>
                <header className="flex min-h-6 flex-wrap items-center gap-2">
                  <h5 className="text-sm leading-6 font-semibold">{column.title}</h5>
                  <span className="text-[12px] text-muted">{column.off ? "未开启" : "已开启"}</span>
                  {column.key === "wecom" && channels.wecomMissingWebhook ? <Badge variant="warn" className="text-muted">未填写地址</Badge> : null}
                </header>
                <Cell off={!!row.muted || column.off}>
                  {index === 0 ? <SystemCard message={row.message} /> : index === 1 ? <InAppCard row={row} /> : <WecomCard row={row} />}
                </Cell>
              </section>
            ))}
          </div>
        </article>
      ))}
    </div>
  );
}

function Cell({ off, children }: { off: boolean; children: ReactNode }) {
  return <div className={cn("min-w-0 flex-1", off && "opacity-50")}>{children}</div>;
}

function SystemCard({ message }: { message: NotifyMessage }) {
  return (
    <Card variant="plain" className="flex h-full gap-2 rounded-panel bg-raised p-3">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-control bg-accent text-on-accent">
        <Bell size={16} strokeWidth={1.5} aria-hidden />
      </span>
      <CardContent className="flex-1">
        <p className="text-sm font-semibold leading-5 text-ink">
          {message.title}
        </p>
        <p className="text-xs leading-5 text-ink">{message.body}</p>
      </CardContent>
    </Card>
  );
}

function statusWord(row: PreviewRow): string {
  const app = row.kind.startsWith("app:");
  if (row.state === "up") return app ? "已恢复" : "已回落";
  if (app) return "探活异常";
  return row.message.level ? LEVEL_LABEL[row.message.level] : "超阈值";
}

function statusTone(row: PreviewRow): "ok" | "warn" | "danger" {
  if (row.state === "up") return "ok";
  return row.message.level === "warn" ? "warn" : "danger";
}

function InAppCard({ row }: { row: PreviewRow }) {
  const { message } = row;
  return (
    <Card variant="plain" className="flex h-full flex-col gap-1 rounded-panel bg-raised p-3">
      <div className="flex items-start gap-2">
        <Badge variant={statusTone(row)}>{statusWord(row)}</Badge>
        <span className="min-w-0 text-sm font-semibold leading-5 text-ink">
          {message.title}
        </span>
      </div>
      {message.lines.length ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-xs leading-5">
          {message.lines.map((line) => (
            <Fragment key={line.label}>
              <dt className="text-muted">{line.label}</dt>
              <dd className="min-w-0 font-mono tabular-nums text-ink">
                {line.value}
              </dd>
            </Fragment>
          ))}
        </dl>
      ) : (
        <p className="text-xs text-muted">没有勾选读数，只显示标题</p>
      )}
    </Card>
  );
}

function WecomCard({ row }: { row: PreviewRow }) {
  const payload = hostAlertPayload({
    webhook: "",
    host: row.host,
    kind: row.kind,
    state: row.state,
    message: row.message,
  });
  const markdown = useQuery({
    queryKey: ["wecom-preview", payload],
    queryFn: () => api.previewHostAlertMarkdown(payload),
    networkMode: "always", retry: false, staleTime: Infinity,
  });
  return (
    <Card variant="plain" className="h-full rounded-panel bg-raised p-3">
      {markdown.isError ? <Notice text={formatErr(markdown.error)} /> :
        markdown.isPending ? <p className="text-xs text-muted">正在生成预览…</p> :
          <WecomMarkdown text={markdown.data} />}
    </Card>
  );
}

const WECOM_COLOR: Record<string, string> = {
  red: "text-danger",
  warning: "text-warn",
  info: "text-success-text",
  comment: "text-muted",
};

/** 企微群机器人 markdown 的一个子集：### 标题、<font color>、>引用行 */
function WecomMarkdown({ text }: { text: string }) {
  const rows = text.split("\n").filter((line) => line.trim());
  if (!rows.length) return <Notice text="未能生成预览" />;
  return (
    <div className="flex flex-col gap-0.5 text-xs leading-5">
      {rows.map((row, index) => {
        if (row.startsWith("### ")) {
          return (
            <p
              key={index}
              className="mb-0.5 text-sm font-semibold leading-5 text-ink"
            >
              <FontText text={row.slice(4)} />
            </p>
          );
        }
        if (row.startsWith(">")) {
          const body = row.slice(1);
          const colon = body.indexOf(": ");
          return (
            <p
              key={index}
              className="border-l-2 border-line-strong pl-2 break-all text-muted"
            >
              {colon > 0 ? (
                <>
                  {body.slice(0, colon)}：
                  <span className="text-ink">{body.slice(colon + 2)}</span>
                </>
              ) : (
                body
              )}
            </p>
          );
        }
        return (
          <p key={index} className="text-ink">
            {row}
          </p>
        );
      })}
    </div>
  );
}

function FontText({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  const re = /<font color="(\w+)">(.*?)<\/font>/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    parts.push(
      <span key={match.index} className={WECOM_COLOR[match[1]] || "text-ink"}>
        {match[2]}
      </span>,
    );
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}
