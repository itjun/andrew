import { cn } from "@/react/lib/utils";
import { overviewLayout } from "@/react/components/overview/overview-layout";
import { Button } from "@/react/components/ui/button";
import { X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Popup } from "@/react/components/ui/popup";

const detailLayout = cn(
  "local-summary-details relative max-h-[min(520px,100vh-32px)] overflow-y-auto overscroll-contain px-4.5 pt-3.5 pb-4 text-[14px] outline-none",
  "[&_h2]:flex [&_h2]:items-center [&_h2]:gap-2 [&_h2]:border-b [&_h2]:border-line",
  "[&_h2]:pr-7 [&_h2]:pb-(--gap-card) [&_h2]:text-[15px] [&_h2]:font-semibold [&_h2]:wrap-anywhere",
  "[&_h2+p]:text-muted [&_h2+p]:wrap-anywhere",
  "[&_dl]:mt-3 [&_dl]:flex [&_dl]:flex-col [&_dl]:gap-[9px] [&_h2+:is(p,dl)]:mt-(--gap-card)",
);

/** 概览的点击详情：沿用浮层定位、外点和 Esc 关闭，不在悬停时遮挡读数。 */
export function OverviewDetails({ label, trigger, children, className = "", popupClassName = "" }: {
  label: string;
  trigger: ReactNode;
  children: ReactNode;
  className?: string;
  popupClassName?: string;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!isOpen) return;
    const frame = requestAnimationFrame(() => content.current?.focus({ preventScroll: true }));
    function closeOnFocusOutside(event: FocusEvent) {
      const target = event.target as Node | null;
      if (target && !anchor.current?.contains(target) && !content.current?.contains(target)) setIsOpen(false);
    }
    window.addEventListener("focusin", closeOnFocusOutside);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("focusin", closeOnFocusOutside);
    };
  }, [isOpen]);

  return <>
    <Button variant="plain" ref={anchor} className={`${overviewLayout.trigger} ${className}`}
      aria-label={label} aria-expanded={isOpen} aria-haspopup="dialog" aria-controls={isOpen ? id : undefined}
      onClick={() => setIsOpen(value => !value)}>
      {trigger}
    </Button>
    <Popup open={isOpen} anchorRef={anchor} onClose={() => setIsOpen(false)} prefer="right" gap={10} className={`local-summary-popup w-[clamp(272px,25vw,320px)] max-w-[calc(100vw-16px)] ${popupClassName}`}>
      <div ref={content} id={id} role="dialog" aria-label={label} tabIndex={-1}
        className={detailLayout} onKeyDown={event => {
          if (event.key === "Tab") {
            const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], [tabindex="0"]'));
            const isAtStart = document.activeElement === event.currentTarget || document.activeElement === controls[0];
            const isAtEnd = !controls.length || document.activeElement === controls[controls.length - 1];
            if ((event.shiftKey && isAtStart) || (!event.shiftKey && isAtEnd)) {
              if (event.shiftKey) event.preventDefault();
              setIsOpen(false);
              anchor.current?.focus();
            }
          }
        }}>
        <Button variant="unstyled" size="icon" className="overview-details-close absolute top-[11px] right-3 grid cursor-pointer place-items-center rounded-control text-muted hover:bg-item-hover" aria-label="关闭详情" onClick={() => {
          setIsOpen(false);
          anchor.current?.focus();
        }}><X size={17} aria-hidden /></Button>
        {children}
      </div>
    </Popup>
  </>;
}

export function DetailFact({ label, children }: { label: string; children: ReactNode }) {
  return <div className="local-summary-fact flex items-baseline justify-between gap-3 [&>dt]:max-w-[44%] [&>dt]:shrink-0 [&>dt]:wrap-anywhere [&>dt]:text-muted [&>dd]:min-w-0 [&>dd]:text-right [&>dd]:wrap-anywhere [&>dd]:tabular-nums"><dt>{label}</dt><dd>{children}</dd></div>;
}
