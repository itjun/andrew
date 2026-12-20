import type { ComponentProps } from "react";
import { fieldClass, type FieldVariant } from "./input";

export function NativeSelect({ className, variant = "unstyled", ...props }: ComponentProps<"select"> & FieldVariant) {
  return <select data-slot="native-select" className={fieldClass({ variant, className })} {...props} />;
}

export function NativeSelectOption(props: ComponentProps<"option">) {
  return <option data-slot="native-select-option" {...props} />;
}

export function NativeSelectOptGroup(props: ComponentProps<"optgroup">) {
  return <optgroup data-slot="native-select-optgroup" {...props} />;
}
