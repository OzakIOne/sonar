import { Command, Component, Mount, Router, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Option, Queue, Schema, Stream } from "effect";
import { makeState } from "../lib/state.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";

const t = createTranslator("fr");

const heldDrafts = makeState<ReadonlyArray<string>>([]);
const discardRequests = makeState(0);
const attempts = makeState<{ readonly href: string; readonly sequence: number }>({
  href: "",
  sequence: 0,
});

const withoutOne = (keys: ReadonlyArray<string>, key: string): ReadonlyArray<string> => {
  const index = keys.indexOf(key);
  return index === -1 ? keys : [...keys.slice(0, index), ...keys.slice(index + 1)];
};

export const guardedBlock = <Msg>(options: {
  readonly key: string;
  readonly onDiscard: Msg;
}): Subscription.Subscription<Msg, Router.Router> =>
  Subscription.make("sonar/guarded-block", options.key, (key) =>
    Stream.unwrap(
      Router.Router.use((router) =>
        Effect.gen(function* () {
          yield* router.block(key);
          yield* Effect.acquireRelease(
            Effect.sync(() => heldDrafts.update((keys) => [...keys, key])),
            () => Effect.sync(() => heldDrafts.update((keys) => withoutOne(keys, key))),
          );
          const requested = discardRequests.get();
          return discardRequests.changes().pipe(
            Stream.filter((count) => count > requested),
            Stream.take(1),
            Stream.as(options.onDiscard),
          );
        }),
      ),
    ),
  );

export const confirmNavigation = (href: string): Effect.Effect<void> =>
  Effect.sync(() => attempts.update((attempt) => ({ href, sequence: attempt.sequence + 1 })));

const NavigationGuardMessage = UiSchema.TaggedEnum({
  AttemptedNavigation: { href: Schema.String },
  ClickedStay: {},
  ClickedLeave: {},
  SettledLeave: { outcome: Router.Outcome },
});

class LeaveDrafts extends Command.Service<LeaveDrafts>()("sonar/web/LeaveDrafts", {
  args: { href: Schema.String },
  success: NavigationGuardMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      Router.Router,
      (router) =>
        ({ href }: { readonly href: string }) =>
          Effect.gen(function* () {
            discardRequests.update((count) => count + 1);
            yield* heldDrafts.changes().pipe(
              Stream.filter((keys) => keys.length === 0),
              Stream.take(1),
              Stream.runDrain,
              Effect.timeoutOption("1 second"),
            );
            const outcome = yield* router.navigate(href);
            return NavigationGuardMessage.SettledLeave({ outcome });
          }),
    ),
  );
}

const followedHref = (event: MouseEvent, origin: string): Option.Option<string> => {
  if (event.defaultPrevented || event.button !== 0) return Option.none();
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return Option.none();
  const anchor = event
    .composedPath()
    .find(
      (node): node is HTMLAnchorElement =>
        node instanceof HTMLAnchorElement && node.hasAttribute("href"),
    );
  if (anchor === undefined || anchor.hasAttribute("download")) return Option.none();
  if (anchor.target !== "" && anchor.target !== "_self") return Option.none();
  let url: URL;
  try {
    url = new URL(anchor.href);
  } catch {
    return Option.none();
  }
  if (url.origin !== origin) return Option.none();
  return Option.some(`${url.pathname}${url.search}${url.hash}`);
};

const WatchBlockedLinks = Mount.makeStream("WatchBlockedLinks", {}, (node: HTMLElement) =>
  Stream.unwrap(
    Router.Router.use((router) =>
      Effect.succeed(
        Stream.callback<string>((queue) =>
          Effect.acquireRelease(
            Effect.sync(() => {
              const document = node.ownerDocument;
              const origin = document.location.origin;
              const listener = (event: MouseEvent) => {
                if (!router.blocked()) return;
                const href = followedHref(event, origin);
                if (Option.isSome(href)) Queue.offerUnsafe(queue, href.value);
              };
              document.addEventListener("click", listener, { capture: true });
              return () => document.removeEventListener("click", listener, { capture: true });
            }),
            (remove) => Effect.sync(remove),
          ),
        ),
      ),
    ),
  ),
);

const attemptedNavigations = [
  Subscription.make(
    "sonar/navigation-attempts",
    Stream.suspend(() => {
      const seen = attempts.get().sequence;
      return attempts.changes().pipe(
        Stream.filter((attempt) => attempt.sequence > seen),
        Stream.map(({ href }) => NavigationGuardMessage.AttemptedNavigation({ href })),
      );
    }),
  ),
];

const NavigationGuardNoDeps = Html.component({
  name: "NavigationGuard",
  model: Schema.Struct({ pending: Schema.NullOr(Schema.String), leaving: Schema.Boolean }),
  message: NavigationGuardMessage,
  restore: false,
}).make({
  init: () => ({ pending: null, leaving: false }),
  update: {
    AttemptedNavigation: ($, { href }) => ($.model.leaving ? $.model : $.evolve({ pending: href })),
    ClickedStay: ($) => ($.model.leaving ? $.model : $.evolve({ pending: null })),
    ClickedLeave: ($) =>
      $.model.pending === null || $.model.leaving
        ? $.model
        : $.evolve({ leaving: true }).run(LeaveDrafts.make({ href: $.model.pending })),
    SettledLeave: ($) => $.evolve({ pending: null, leaving: false }),
  },
  subscriptions: () => attemptedNavigations,
  view: (h, model) =>
    h.div
      .class("nav-guard")
      .onMount(
        WatchBlockedLinks().pipe(
          Mount.map((href) => NavigationGuardMessage.AttemptedNavigation({ href })),
        ),
      )
      .children(
        ConfirmDialog(h, {
          key: "unsaved-changes",
          open: model.pending !== null,
          title: t("ui.unsaved.title"),
          description: t("ui.unsaved.description"),
          confirmLabel: t("ui.unsaved.leave"),
          cancelLabel: t("ui.unsaved.stay"),
          tone: "danger",
          onConfirm: NavigationGuardMessage.ClickedLeave(),
          onCancel: NavigationGuardMessage.ClickedStay(),
        }),
      ),
});

export const NavigationGuard = NavigationGuardNoDeps.pipe(Component.provide(LeaveDrafts.layer));
