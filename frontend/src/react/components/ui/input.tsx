import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/react/lib/utils";

// 尺寸由所在工具栏、抽屉或复合输入框指定，交互态跟随同一套表单 token。
const fieldVariants = cva("", {
  variants: {
    variant: {
      default: "motion-field",
      raised: "motion-field motion-field-on-raised",
      quiet: "motion-field motion-field-quiet",
      inline: "min-w-0 flex-1 bg-transparent text-ink outline-none",
      unstyled: null,
    },
  },
  defaultVariants: { variant: "default" },
});
export type FieldVariant = VariantProps<typeof fieldVariants>;

export function fieldClass({ variant, className }: FieldVariant & { className?: string }) {
  return variant === "unstyled" ? className : cn(fieldVariants({ variant }), className);
}

export function Input({ className, type, variant, ...props }: ComponentProps<"input"> & FieldVariant) {
  return <input type={type} data-slot="input" className={fieldClass({ variant, className })} {...props} />;
}
