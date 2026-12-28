import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/react/lib/utils";

const control = "inline-flex box-border items-center justify-center gap-2 whitespace-nowrap rounded-control text-sm font-normal leading-none motion-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-50";
const menu = "flex h-8 w-full items-center px-3 text-left disabled:cursor-default disabled:text-muted";
const focus = "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-focus";

const toolbarHover = "[.shell-app-toolbar_&]:enabled:not-aria-pressed:hover:bg-item-hover";

const variants = cva("", {
  variants: {
    variant: {
      primary: [
        control, "bg-primary font-semibold text-primary-foreground hover:text-on-accent-hover active:bg-primary-active active:text-primary-foreground",
        "hover:not-active:outline-1 hover:not-active:-outline-offset-1 hover:not-active:outline-primary-hover dark:hover:not-active:bg-primary-hover",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
      ],
      secondary: [
        control, "bg-secondary text-secondary-foreground hover:bg-item-hover",
        "aria-pressed:bg-item-selected aria-pressed:font-semibold aria-pressed:text-item-selected-text aria-pressed:hover:bg-item-selected",
        "aria-checked:bg-item-selected aria-checked:font-semibold aria-checked:text-item-selected-text aria-checked:hover:bg-item-selected",
        "[.shell-app-toolbar_&]:not-aria-pressed:bg-surface", toolbarHover,
      ],
      danger: [control, "bg-danger-fill text-on-danger hover:outline-1 hover:outline-danger active:outline-2"],
      ghost: [control, "text-foreground hover:bg-item-hover", toolbarHover],
      menu: [menu, "text-ink enabled:hover:bg-item-hover"],
      "menu-danger": [menu, "text-danger enabled:hover:bg-danger-soft"],
      icon: [focus, "inline-flex shrink-0 items-center justify-center rounded-control text-muted motion-colors hover:bg-item-hover hover:text-ink"],
      plain: [focus, "inline-flex items-center justify-center"],
      row: "flex w-full items-center text-left",
      field: "motion-field rounded-control text-left text-sm text-ink disabled:cursor-not-allowed",
      stepper: "flex w-8 shrink-0 items-center justify-center text-muted motion-colors enabled:hover:bg-item-hover disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:text-muted",
      overlay: "absolute inset-0 bg-scrim",
      link: "text-link",
      unstyled: null,
    },
    size: {
      default: "h-8 px-3",
      sm: "h-7 px-2 text-xs",
      lg: "h-9 px-4",
      icon: "size-7",
      "icon-sm": "size-6",
      "icon-lg": "size-8",
      unstyled: null,
    },
  },
});

type ButtonVariantProps = VariantProps<typeof variants>;
export type ButtonProps = ComponentProps<"button"> & ButtonVariantProps & { asChild?: boolean };

// 同一按钮可能切到第二步或下一条确认。长按回车和双击都只能处理一次。
export const confirmationGuard: Pick<ButtonProps, "onKeyDown" | "onClickCapture"> = {
  onKeyDown(event) {
    if (event.key === "Enter" && (event.repeat || event.nativeEvent.isComposing)) event.preventDefault();
  },
  onClickCapture(event) {
    if (event.detail < 2) return;
    event.preventDefault();
    event.stopPropagation();
  },
};

function isControl(variant: ButtonVariantProps["variant"]) {
  return variant === "primary" || variant === "secondary" || variant === "danger" || variant === "ghost";
}

// 只有独立操作按钮有默认尺寸。导航行、日历格与菜单不继承表单按钮的高度和内边距。
export function buttonVariants({ variant = "secondary", size, className }: ButtonVariantProps & { className?: string } = {}) {
  const resolvedSize = size ?? (isControl(variant) ? "default" : variant === "icon" ? "icon" : "unstyled");
  if (variant === "unstyled" && resolvedSize === "unstyled") return className;
  return cn(variants({ variant, size: resolvedSize }), className);
}

export function Button({ className, variant = "secondary", size, asChild = false, type = "button", ...props }: ButtonProps) {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      type={asChild ? undefined : type}
      data-slot="button"
      data-variant={isControl(variant) ? variant : undefined}
      className={buttonVariants({ variant, size, className })}
      {...props}
    />
  );
}
