import type { ComponentProps } from "solid-js";
import { splitProps } from "solid-js";
import { cx } from "./cx.ts";

export type InputProps = ComponentProps<"input">;

export const Input = (props: InputProps) => {
  const [local, rest] = splitProps(props, ["class"]);

  return <input data-slot="input" class={cx("ui-input", local.class)} {...rest} />;
};
