import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react";
import { Portal } from "@radix-ui/react-portal";
import { DismissableLayerBranch } from "@radix-ui/react-dismissable-layer";
import { animateSmooth, REDUCED_MOTION, SMOOTH, type SmoothFlight } from "@/react/lib/smooth";
import { cn } from "@/react/lib/utils";

/** 浮层离视口边缘至少留这么多 */
const VIEWPORT_MARGIN = 8;

export type Placement = "bottom" | "top" | "left" | "right";

const HIDDEN_STYLE: CSSProperties = {
  position: "fixed",
  top: 0,
  left: 0,
  visibility: "hidden",
};

type AnchorPositionOptions = {
  /** 优先放在哪一侧；该侧放不下且另一侧更宽裕时翻过去 */
  prefer?: Placement;
  /** 浮层与触发器之间的间距（px） */
  gap?: number;
  /** start：左边与触发器对齐；center：水平居中于触发器 */
  align?: "start" | "center";
  /** 浮层最小宽度跟随触发器宽度 */
  matchAnchorWidth?: boolean;
};

type AnchorPosition = {
  style: CSSProperties;
  placement: Placement;
  /** 触发器水平中心相对浮层左边的距离，给 Tooltip 画箭头用 */
  arrowLeft: number;
};

/**
 * 把一个 fixed 浮层贴到触发器旁边（Popup / Tooltip 共用）。
 *
 * - 在绘制前（useLayoutEffect）算好位置，首帧就在正确位置，不会闪到左上角。
 * - 优先侧放不下时翻到另一侧；左右越界时往里挪，保留视口边距。
 * - 打开期间跟随窗口大小变化和任意滚动容器滚动重算。
 */
export function useAnchorPosition(
  open: boolean,
  anchor: HTMLElement | null,
  panel: HTMLElement | null,
  { prefer = "bottom", gap = 4, align = "start", matchAnchorWidth = false }: AnchorPositionOptions = {},
): AnchorPosition {
  // 一开始就 fixed 定位，否则作为 body 里的块级元素会被量成整个视口宽
  const [position, setPosition] = useState<AnchorPosition>({
    style: HIDDEN_STYLE,
    placement: prefer,
    arrowLeft: 0,
  });

  useLayoutEffect(() => {
    if (!open || !anchor || !panel) return;
    const anchorEl = anchor;
    const panelEl = panel;

    function update() {
      const rect = anchorEl.getBoundingClientRect();
      // 先把最小宽度写上再量尺寸，否则第一次量到的是内容宽
      if (matchAnchorWidth) {
        panelEl.style.minWidth = `${rect.width}px`;
      }
      const panelHeight = panelEl.offsetHeight;
      const panelWidth = panelEl.offsetWidth;
      const viewportHeight = window.innerHeight;
      const viewportWidth = window.innerWidth;

      const spaceBelow = viewportHeight - rect.bottom - VIEWPORT_MARGIN;
      const spaceAbove = rect.top - VIEWPORT_MARGIN;
      let placement: Placement = prefer;
      if (prefer === "right" || prefer === "left") {
        const spaceRight = viewportWidth - rect.right - VIEWPORT_MARGIN;
        const spaceLeft = rect.left - VIEWPORT_MARGIN;
        if (prefer === "right" && panelWidth + gap <= spaceRight) placement = "right";
        else if (prefer === "left" && panelWidth + gap <= spaceLeft) placement = "left";
        else if (panelWidth + gap <= spaceRight) placement = "right";
        else if (panelWidth + gap <= spaceLeft) placement = "left";
        else placement = spaceBelow >= spaceAbove ? "bottom" : "top";
      }
      if (prefer === "bottom" && panelHeight + gap > spaceBelow && spaceAbove > spaceBelow) {
        placement = "top";
      }
      if (prefer === "top" && panelHeight + gap > spaceAbove && spaceBelow > spaceAbove) {
        placement = "bottom";
      }

      let top = rect.bottom + gap;
      if (placement === "top") {
        top = rect.top - gap - panelHeight;
      }

      let left = rect.left;
      if (align === "center") {
        left = rect.left + rect.width / 2 - panelWidth / 2;
      }
      if (placement === "right" || placement === "left") {
        left = placement === "right" ? rect.right + gap : rect.left - gap - panelWidth;
        top = rect.top + (rect.height - panelHeight) / 2;
      }
      if (prefer === "right" || prefer === "left") {
        top = Math.max(VIEWPORT_MARGIN, Math.min(top, viewportHeight - panelHeight - VIEWPORT_MARGIN));
      }
      if (left + panelWidth > viewportWidth - VIEWPORT_MARGIN) {
        left = viewportWidth - VIEWPORT_MARGIN - panelWidth;
      }
      if (left < VIEWPORT_MARGIN) {
        left = VIEWPORT_MARGIN;
      }

      const style: CSSProperties = {
        position: "fixed",
        top: Math.round(top),
        left: Math.round(left),
        visibility: "visible",
      };
      if (matchAnchorWidth) {
        style.minWidth = rect.width;
      }
      setPosition({
        style,
        placement,
        arrowLeft: Math.round(rect.left + rect.width / 2 - left),
      });
    }

    update();
    window.addEventListener("resize", update);
    // capture 阶段监听，任何滚动容器滚动都能触发
    window.addEventListener("scroll", update, true);
    const observer = new ResizeObserver(update);
    observer.observe(panelEl);
    observer.observe(anchorEl);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, anchor, panel, prefer, gap, align, matchAnchorWidth]);

  // 关闭后清掉上次的位置，下次打开先隐藏再定位，避免闪到旧位置
  useLayoutEffect(() => {
    if (!open) {
      setPosition({ style: HIDDEN_STYLE, placement: prefer, arrowLeft: 0 });
    }
  }, [open, prefer]);

  return position;
}

/**
 * 通用下拉浮层（Select / DateRangePicker 共用）。
 *
 * - 挂到 document.body，按触发器位置定位在下方 4px；下方空间不够时翻到上方。
 * - 点浮层外部、按 Esc 关闭；关闭后焦点还给触发器。
 * - 外观按 docs/design/specification.md §8.1：surface 底 + 1px line 描边 + panel 圆角，无阴影。
 */
export function Popup({
  open,
  anchorRef,
  onClose,
  className,
  matchAnchorWidth = false,
  prefer = "bottom",
  gap,
  children,
}: {
  open: boolean;
  /** 触发器元素，用来算位置、判断外点、归还焦点 */
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  className?: string;
  /** 浮层最小宽度是否跟随触发器宽度（Select 需要，日期面板不需要） */
  matchAnchorWidth?: boolean;
  /** 详情卡片可优先放在左右侧，空间不足时自动换边。 */
  prefer?: Placement;
  gap?: number;
  children: ReactNode;
}) {
  const [panel, setPanel] = useState<HTMLDivElement | null>(null);
  const flight = useRef<SmoothFlight | null>(null);
  const [isRetained, setRetained] = useState(false);
  const { style, placement } = useAnchorPosition(open || isRetained, anchorRef.current, panel, {
    matchAnchorWidth,
    prefer,
    gap,
  });

  const isPositioned = style.visibility === "visible";
  useLayoutEffect(() => {
    if (!panel || !isPositioned) return;
    const media = window.matchMedia(REDUCED_MOTION);
    function finish() {
      flight.current?.animation.cancel();
      flight.current = null;
      setRetained(open);
    }
    if (media.matches || !panel.animate) {
      finish();
      return;
    }
    if (open) setRetained(true);
    const motion = animateSmooth(panel, flight.current, open ? 0 : 1, open ? 1 : 0,
      open ? SMOOTH.popup : SMOOTH.dismiss, (progress) => ({
        opacity: Math.min(1, progress * 1.4),
        transform: `scale(${0.94 + 0.06 * progress})`,
      }));
    flight.current = motion;
    motion.animation.onfinish = finish;
    media.addEventListener("change", finish);
    return () => {
      motion.animation.onfinish = null;
      media.removeEventListener("change", finish);
    };
  }, [open, panel, isPositioned]);

  useLayoutEffect(() => () => flight.current?.animation.cancel(), []);

  // onClose 走 ref，调用方传内联函数时不必反复重绑监听
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Wails 的全局快捷键和外层 Dialog 也监听 Escape，先在 window 捕获。
  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target;
      if (!(target instanceof Node) || panel?.contains(target) || anchorRef.current?.contains(target)) return;
      onCloseRef.current();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      // 在 window 捕获阶段拦下，Esc 只关浮层，不会顺带关掉外层 Dialog
      event.stopPropagation();
      event.preventDefault();
      onCloseRef.current();
      anchorRef.current?.focus();
    }

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, panel, anchorRef]);

  if (!open && !isRetained) return null;

  return (
    <Portal asChild container={document.body}>
      <PopoverContent
        ref={setPanel}
        data-placement={placement}
        data-open={open}
        inert={!open}
        style={style}
        className={className}
      >
        {children}
      </PopoverContent>
    </Portal>
  );
}

// Portal 中的面板属于 Dialog 内部。用 Branch 标记点击范围，关闭时就把 Esc 交还给 Dialog，
// 避免退场动画保留的面板继续占用 Radix 最上层。
export function PopoverContent({ className, ...props }: ComponentProps<typeof DismissableLayerBranch>) {
  return (
    <DismissableLayerBranch
      data-slot="popover-content"
      className={cn(
        "react-popup motion-popup pointer-events-auto z-50 box-border rounded-panel border border-border bg-popover text-sm text-popover-foreground",
        className,
      )}
      {...props}
    />
  );
}
