import type { ComponentProps } from "solid-js";
import { splitProps } from "solid-js";
import { cx } from "./cx.ts";

type ButtonProps = ComponentProps<"button"> & {
  variant?: "default" | "outline" | "ghost";
};

export const Button = (props: ButtonProps) => {
  const [local, rest] = splitProps(props, ["class", "type", "variant"]);
  const variant = () => local.variant ?? "default";

  return (
    <button
      data-slot="button"
      data-variant={variant()}
      type={local.type ?? "button"}
      class={cx("ui-button", `ui-button--${variant()}`, local.class)}
      {...rest}
    />
  );
};
