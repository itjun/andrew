import { useLayoutEffect, type RefObject } from "react";
import { createPortal } from "react-dom";

export type DragPoint = { x: number; y: number };
export type HostDragItem = {
  name: string;
  sectionId: string;
  kind: "host" | "group";
};

/** Position updates are frame-batched by usePointerDrag, without rendering the rack. */
export function positionHostDragPreview(element: HTMLDivElement | null, point: DragPoint) {
  if (!element) return;
  const { offsetWidth: width, offsetHeight: height } = element;
  const x = point.x + width + 20 < window.innerWidth ? point.x + 16 : point.x - width - 16;
  const y = point.y + height + 20 < window.innerHeight ? point.y + 16 : point.y - height - 16;
  element.style.transform = `translate3d(${Math.max(8, x)}px, ${Math.max(8, y)}px, 0)`;
}

export function HostDragPreview({ item, elementRef, pointRef }: {
  item: HostDragItem;
  elementRef: RefObject<HTMLDivElement | null>;
  pointRef: RefObject<DragPoint>;
}) {
  useLayoutEffect(() => {
    positionHostDragPreview(elementRef.current, pointRef.current);
  });

  return createPortal(
    <div ref={elementRef} className="host-drag-preview fixed top-0 left-0 z-110 w-max max-w-[min(var(--host-rack-column),calc(100vw_-_16px))] pointer-events-none select-none will-change-transform" aria-hidden="true">
      <div className="host-drag-label truncate py-0 px-3 rounded-control bg-accent-soft text-ink leading-10 opacity-75">{item.name}</div>
    </div>,
    document.body,
  );
}
