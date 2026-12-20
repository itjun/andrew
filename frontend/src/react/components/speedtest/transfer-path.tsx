import type { ReactNode } from "react";
import { ArrowLeft, ArrowRight, Circle, Laptop, LoaderCircle, Server } from "lucide-react";
import { Progress } from "@/react/components/ui/progress";
import { cn } from "@/react/lib/utils";
import { endpointLabel, LOCAL_ID } from "./format";
import "./transfer-path.css";

export function TransferPath({ a, b, direction, phase, elapsed = 0, duration, status, action }: {
  a: string;
  b: string;
  direction: string;
  phase?: string;
  elapsed?: number;
  duration: number;
  status?: string;
  action?: ReactNode;
}) {
  const isRunning = phase === "running";
  const isPreparing = !!phase && ["prepare", "provision", "probe"].includes(phase);
  const progress = phase === "done" ? 100 : Math.min(99, Math.max(0, elapsed / Math.max(1, duration) * 100));
  const directions = direction === "bidir" ? ["forward", "reverse"] : ["forward", "reverse"].includes(direction) ? [direction] : [];
  return <div className="flex min-w-0 flex-col gap-5" aria-label="测速方向" data-phase={phase || "idle"}>
    <div className="grid grid-cols-[minmax(80px,180px)_minmax(100px,1fr)_minmax(80px,180px)] items-center gap-6 py-4 @max-[641px]/page-content:grid-cols-[80px_minmax(80px,1fr)_80px] @max-[641px]/page-content:gap-3">
      {[a, b].map((id, index) => {
        const Icon = id === LOCAL_ID ? Laptop : Server;
        return <div key={index} className={cn("row-start-1 flex min-w-0 flex-col items-center gap-2", index === 0 ? "col-start-1" : "col-start-3")}>
          <Icon aria-hidden className="size-10 text-muted" strokeWidth={1.5} />
          <span className="max-w-full break-words text-center text-sm">{index === 0 ? "A" : "B"} {id ? endpointLabel(id) : isRunning ? "待恢复" : "待选择"}</span>
        </div>;
      })}
      <div className="col-start-2 row-start-1 flex flex-col gap-6">
        {!directions.length ? <p className="text-center text-xs text-muted">正在恢复测速信息</p> : null}
        {directions.map((value) => {
          const isReverse = value === "reverse";
          const Arrow = isReverse ? ArrowLeft : ArrowRight;
          return <div key={value} className={cn("group flex flex-col items-center gap-3", !a || !b ? "text-muted" : isReverse ? "text-io-read" : "text-io-write")} data-direction={value} data-running={isRunning} data-ready={!!a && !!b}>
            <span className="text-xs font-medium group-data-[ready=true]:text-ink">{isReverse ? "B → A" : "A → B"}{status ? `　${status}` : ""}</span>
            <div className="relative h-5 w-full before:absolute before:inset-x-0.5 before:top-[9px] before:border-t-2 before:border-current group-data-[ready=false]:before:border-dashed" aria-hidden>
              <Arrow className={cn("absolute top-0 size-5", isReverse ? "-left-1" : "-right-1")} />
              {isRunning ? <Circle className="transfer-path-packet absolute top-1 left-0 size-3 motion-reduce:left-1/2" fill="currentColor" /> : null}
            </div>
          </div>;
        })}
      </div>
    </div>
    {phase ? <div className="flex flex-wrap items-center gap-3 text-xs text-muted" role="status">
      {isRunning || isPreparing ? <LoaderCircle aria-hidden className="size-4 animate-spin text-accent motion-reduce:animate-none" /> : null}
      <span>{status}</span>
      {duration > 0 && (isRunning || phase === "done") ? <>
        <span className="font-mono tabular-nums">已用 {Math.min(elapsed, duration).toFixed(0)} / {duration} 秒</span>
        <Progress
          variant="native"
          className="h-1.5 min-w-[100px] flex-1 appearance-none border-0 bg-line text-accent [&::-webkit-progress-bar]:bg-line [&::-webkit-progress-value]:bg-accent [&::-moz-progress-bar]:bg-accent"
          aria-label="测速进度"
          max={100}
          value={progress}
        />
      </> : null}
      {action ? <span className="ml-auto">{action}</span> : null}
    </div> : !b ? <p className="text-center text-xs text-muted">选择 B 端后识别路径</p> : null}
  </div>;
}
