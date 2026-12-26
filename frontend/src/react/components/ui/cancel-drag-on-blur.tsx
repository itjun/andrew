import { useDndMonitor } from "@dnd-kit/core";
import { memo, useLayoutEffect, useRef } from "react";

// 指针按下后，达到距离阈值之前也有活跃的传感器。失焦和卸载时都交回 dnd kit 取消。
export const CancelDragOnBlur = memo(function CancelDragOnBlur() {
  const isActive = useRef(false);
  const start = () => { isActive.current = true; };
  const stop = () => { isActive.current = false; };
  useDndMonitor({
    onDragPending: start, onDragStart: start,
    onDragAbort: stop, onDragCancel: stop, onDragEnd: stop,
  });
  useLayoutEffect(() => {
    function cancel() {
      if (!isActive.current) return;
      isActive.current = false;
      document.dispatchEvent(new PointerEvent("pointercancel"));
    }
    window.addEventListener("blur", cancel);
    window.addEventListener("pagehide", cancel);
    return () => {
      window.removeEventListener("blur", cancel);
      window.removeEventListener("pagehide", cancel);
      cancel();
    };
  }, []);
  return null;
});
