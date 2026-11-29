import type { ComponentProps } from "solid-js";
import { splitProps } from "solid-js";
import { Dynamic } from "solid-js/web";
import { cx } from "./cx.ts";

type CardProps = ComponentProps<"div">;

export const Card = (props: CardProps) => {
  const [local, rest] = splitProps(props, ["class"]);

  return <div data-slot="card" class={cx("ui-card", local.class)} {...rest} />;
};

type CardHeaderProps = ComponentProps<"div">;

export const CardHeader = (props: CardHeaderProps) => {
  const [local, rest] = splitProps(props, ["class"]);

  return <div data-slot="card-header" class={cx("ui-card-header", local.class)} {...rest} />;
};

type CardTitleLevel = "h1" | "h2" | "h3" | "h4" | "h5" | "h6";

type CardTitleProps = ComponentProps<"h2"> & {
  as?: CardTitleLevel;
};

export const CardTitle = (props: CardTitleProps) => {
  const [local, rest] = splitProps(props, ["class", "as"]);

  return (
    <Dynamic
      component={local.as ?? "h2"}
      data-slot="card-title"
      class={cx("ui-card-title", local.class)}
      {...rest}
    />
  );
};

type CardDescriptionProps = ComponentProps<"p">;

export const CardDescription = (props: CardDescriptionProps) => {
  const [local, rest] = splitProps(props, ["class"]);

  return (
    <p data-slot="card-description" class={cx("ui-card-description", local.class)} {...rest} />
  );
};

type CardContentProps = ComponentProps<"div">;

export const CardContent = (props: CardContentProps) => {
  const [local, rest] = splitProps(props, ["class"]);

  return <div data-slot="card-content" class={cx("ui-card-content", local.class)} {...rest} />;
};
