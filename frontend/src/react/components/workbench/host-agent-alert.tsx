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
    <motion.div className="remote-agent-slot" inert={!isPresent}
      initial={isReduced ? false : { height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={isReduced ? { duration: 0 } : {
        height: cardSpring, opacity: { duration: MOTION_MS.base / 1000, ease: [0, 0, 0.15, 1] },
      }}>
      <motion.section className="remote-agent-info" aria-label="Agent 版本"
        initial={isReduced ? false : { y: 12 }} animate={{ y: 0 }}
        transition={isReduced ? { duration: 0 } : cardSpring}>
        <h2>Agent</h2>
        <dl>
          <div><dt>当前版本</dt><dd>{version || "—"}</dd></div>
          <div><dt>内置版本</dt><dd>{latest || "—"}</dd></div>
        </dl>
        <span role="status">{issue}</span>
        <Button className="border border-line bg-surface" disabled={isInstalling} onClick={onCheck}>
          <ShieldCheck size={16} strokeWidth={1.5} aria-hidden />
          检查 Agent
        </Button>
      </motion.section>
    </motion.div>
  );
}
