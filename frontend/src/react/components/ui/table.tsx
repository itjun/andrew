import type { ComponentProps } from "react";
import { cn } from "@/react/lib/utils";

// Andrew 的滚动视口属于工作台，原生 table 必须直接留在该视口内，供吸顶、拖列与虚拟行测量。
type TableVariant = { variant?: "default" | "compact" | "unstyled" };

export function Table({ className, variant, ...props }: ComponentProps<"table"> & TableVariant) {
  return (
    <table
      data-slot="table"
      className={variant === "unstyled" ? className : cn("w-full border-collapse text-left text-sm", variant === "compact" && "text-xs", className)}
      {...props}
    />
  );
}

export function TableHeader({ variant, className, ...props }: ComponentProps<"thead"> & TableVariant) {
  return <thead data-slot="table-header" className={cn(variant === "compact" && "text-xs text-muted", className)} {...props} />;
}

export function TableBody({ variant, className, ...props }: ComponentProps<"tbody"> & TableVariant) {
  return <tbody data-slot="table-body" className={cn(variant === "compact" && "divide-y divide-line", className)} {...props} />;
}

export function TableFooter({ variant, className, ...props }: ComponentProps<"tfoot"> & TableVariant) {
  return <tfoot data-slot="table-footer" className={cn(variant === "compact" && "border-t border-line text-muted", className)} {...props} />;
}

export function TableRow({ variant, className, ...props }: ComponentProps<"tr"> & TableVariant) {
  return <tr data-slot="table-row" className={cn(variant === "compact" && "h-8 hover:bg-item-hover data-[state=selected]:bg-item-selected", className)} {...props} />;
}

export function TableHead({ variant, className, ...props }: ComponentProps<"th"> & TableVariant) {
  return <th data-slot="table-head" className={cn(variant === "compact" && "h-8 px-3 align-middle font-normal whitespace-nowrap text-muted", className)} {...props} />;
}

export function TableCell({ variant, className, ...props }: ComponentProps<"td"> & TableVariant) {
  return <td data-slot="table-cell" className={cn(variant === "compact" && "px-3 py-1 align-middle whitespace-nowrap", className)} {...props} />;
}

export function TableCaption({ variant, className, ...props }: ComponentProps<"caption"> & TableVariant) {
  return <caption data-slot="table-caption" className={cn(variant === "compact" && "text-xs text-muted", className)} {...props} />;
}
