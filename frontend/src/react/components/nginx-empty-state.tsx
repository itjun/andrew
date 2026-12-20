import { PackageSearch, RefreshCw } from "lucide-react";
import { Button } from "@/react/components/ui/button";
import { usePageRefresh } from "@/react/state/page-refresh";

/** 使用页面的刷新入口，让空状态按钮、右上角刷新与快捷键共用防重。 */
export function NginxEmptyState({ isLocal = false }: { isLocal?: boolean }) {
  const { busy: isChecking, run } = usePageRefresh();
  return (
    <div className="nginx-empty-state flex flex-1 min-h-0 overflow-auto pt-8 px-6 pb-[clamp(48px,12vh,144px)]">
      <div className="nginx-empty-state-content flex flex-none flex-col items-center gap-6 w-full max-w-96 m-auto text-center">
        <div className="nginx-empty-state-icon size-16 flex items-center justify-center rounded-control bg-warn-soft text-warn" aria-hidden>
          <PackageSearch size={32} strokeWidth={1.5} />
        </div>
        <div className="nginx-empty-state-message" role="status">
          <h2 className="m-0 text-base font-semibold text-ink">未检测到 Nginx</h2>
          <p className="mt-2 text-sm leading-[22px] text-pretty text-muted">{isLocal ? "在本机安装后，重新检查即可查看配置和日志。" : "在当前主机安装后，重新检查即可查看配置和日志。"}</p>
        </div>
        <Button variant="primary" disabled={isChecking} aria-busy={isChecking} onClick={() => void run()}>
          <RefreshCw size={16} className={isChecking ? "animate-spin motion-reduce:animate-none" : ""} aria-hidden />
          {isChecking ? "正在检查…" : "重新检查"}
        </Button>
      </div>
    </div>
  );
}
