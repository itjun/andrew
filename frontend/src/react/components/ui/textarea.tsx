import type { ComponentProps } from "react";
import { fieldClass, type FieldVariant } from "./input";

export function Textarea({ className, variant, ...props }: ComponentProps<"textarea"> & FieldVariant) {
  return <textarea data-slot="textarea" className={fieldClass({ variant, className })} {...props} />;
}
