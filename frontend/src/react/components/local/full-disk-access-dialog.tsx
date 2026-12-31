import { ConfirmDialog } from "@/react/components/ui/confirm-dialog";
import type { useLocalStorageScan } from "./use-local-storage-scan";

export function FullDiskAccessDialog({ scan }: { scan: ReturnType<typeof useLocalStorageScan> }) {
  const { flow, dialog } = scan;
  return (
    <ConfirmDialog
      kind="confirm"
      theme="info"
      open={dialog.phase === "prompt" || dialog.phase === "opening"}
      isBusy={dialog.phase === "opening"}
      title="允许 Andrew 访问整个磁盘？"
      body="在「隐私与安全」中为 Andrew 开启「完全磁盘访问权限」，或仅扫描当前可访问的目录。"
      cancelText="暂不授权"
      confirmText="打开系统设置"
      onClose={flow.decline}
      onConfirm={() => void flow.openSettings()}
    />
  );
}
