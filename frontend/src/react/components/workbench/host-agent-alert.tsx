import { overviewLayout } from "@/react/components/overview/overview-layout";
import { ShieldCheck } from "lucide-react";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import type { agentcli } from "@/api";
import { Button } from "@/react/components/ui/button";
import { cardSpring, useReducedMotionPreference } from "@/react/lib/card-motion";
import { MOTION_MS } from "@/react/lib/motion";
import { hostConnectionError } from "@/react/lib/host-connection-error";

export function agentIssue(agent: agentcli.Status | undefined, latest: string | undefined, error: unknown) {
  if (error) return "状态检查失败";
  if (!agent) return "";
  if (agent.notInstalled) return "未安装";
  if (!agent.ok) return agent.error ? hostConnectionError(agent.error).title : "不可用";
  if (latest && agent.version !== latest) return agent.version ? "版本不一致" : "版本未知";
  return "";
}

type AlertProps = {
  issue: string;
  version?: string;
  latest?: string;
  isInstalling: boolean;
  onCheck: () => void;
};

export function HostAgentAlert(props: AlertProps) {
  return (
    <AnimatePresence initial={false}>
      {props.issue && <AgentAlert key="agent" {...props} />}
    </AnimatePresence>
  );
}

function AgentAlert({ issue, version, latest, isInstalling, onCheck }: AlertProps) {
  const isPresent = useIsPresent();
  const isReduced = useReducedMotionPreference();
  return (
    <motion.div className="remote-agent-slot flow-root overflow-clip" inert={!isPresent}
      initial={isReduced ? false : { height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={isReduced ? { duration: 0 } : {
        height: cardSpring, opacity: { duration: MOTION_MS.base / 1000, ease: [0, 0, 0.15, 1] },
      }}>
      <motion.section className={`remote-agent-info ${overviewLayout.panel} ${overviewLayout.facts} mt-3 flex items-center gap-4.5 @min-[1100px]/local-summary:gap-6 @max-[800px]/local-summary:grid @max-[800px]/local-summary:grid-cols-[minmax(0,1fr)_auto] @max-[800px]/local-summary:gap-x-3.5 @max-[800px]/local-summary:gap-y-(--gap-card) @max-[351px]/local-summary:grid-cols-[1fr]`} aria-label="Agent 版本"
        initial={isReduced ? false : { y: 12 }} animate={{ y: 0 }}
        transition={isReduced ? { duration: 0 } : cardSpring}>
        <h2 className="text-[15px] font-semibold">Agent</h2>
        <dl className="flex min-w-0 items-baseline gap-6 @min-[1100px]/local-summary:gap-9 @max-[800px]/local-summary:flex-wrap @max-[800px]/local-summary:gap-x-3.5 @max-[800px]/local-summary:gap-y-1.5 @max-[800px]/local-summary:[grid-area:2/1] @max-[641px]/local-summary:flex-col [&_dt]:shrink-0">
          <div className="flex min-w-0 items-baseline gap-2.5 @max-[800px]/local-summary:gap-1.5"><dt>当前版本</dt><dd>{version || "—"}</dd></div>
          <div className="flex min-w-0 items-baseline gap-2.5 @max-[800px]/local-summary:gap-1.5"><dt>内置版本</dt><dd>{latest || "—"}</dd></div>
        </dl>
        <span role="status" className="ml-auto text-warn @max-[800px]/local-summary:[grid-area:1/2] @max-[351px]/local-summary:ml-0 @max-[351px]/local-summary:[grid-area:auto]">{issue}</span>
        <Button className="min-w-[114px] border border-line bg-surface @max-[800px]/local-summary:justify-self-end @max-[351px]/local-summary:justify-self-start" disabled={isInstalling} onClick={onCheck}>
          <ShieldCheck size={16} strokeWidth={1.5} aria-hidden />
          检查 Agent
        </Button>
      </motion.section>
    </motion.div>
  );
}
