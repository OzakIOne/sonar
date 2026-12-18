import { createTranslator } from "@sonar/i18n";
import { Effect } from "effect";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { component } from "sigil/render";
import { Router } from "sigil/router";
import { onCleanup, watch, type Accessor } from "sigil/signal";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { InternalLinks } from "./internal-links.ts";

const t = createTranslator("fr");

const activeDrafts = new Map<string, () => void>();

export const hasUnsavedDrafts = (): boolean => activeDrafts.size > 0;

export const registerUnsavedDraft = (key: string, onDiscard: () => void): (() => void) => {
  activeDrafts.set(key, onDiscard);
  return () => {
    if (activeDrafts.get(key) === onDiscard) {
      activeDrafts.delete(key);
    }
  };
};

export const useUnsavedGuard = (options: {
  readonly key: string;
  readonly dirty: Accessor<boolean>;
  readonly onDiscard: () => void;
}): void => {
  watch(() => {
    const dirty = options.dirty();
    if (dirty) {
      activeDrafts.set(options.key, options.onDiscard);
    } else if (activeDrafts.get(options.key) === options.onDiscard) {
      activeDrafts.delete(options.key);
    }
  });
  onCleanup(() => {
    if (activeDrafts.get(options.key) === options.onDiscard) {
      activeDrafts.delete(options.key);
    }
  });
};

const discardAllDrafts = (): void => {
  const callbacks = [...activeDrafts.values()];
  activeDrafts.clear();
  for (const discard of callbacks) {
    discard();
  }
};

const GuardState = State({
  Idle: {},
  Confirming: {},
  Leaving: {},
});

const GuardEvent = Event({
  Ask: {},
  Stay: {},
  Leave: {},
  Reset: {},
});

const guardMachine = Machine.make({
  name: "navigation-guard",
  state: GuardState,
  event: GuardEvent,
  initial: () => GuardState.Idle,
})
  .on(GuardState.Idle, GuardEvent.Ask, () => GuardState.Confirming)
  .on(GuardState.Confirming, GuardEvent.Stay, () => GuardState.Idle)
  .on(GuardState.Confirming, GuardEvent.Leave, () => GuardState.Leaving)
  .on(GuardState.Leaving, GuardEvent.Reset, () => GuardState.Idle);

export const NavigationGuard = component(() =>
  Effect.gen(function* () {
    const handle = yield* useMachine(guardMachine);

    yield* Router.block(() =>
      Effect.gen(function* () {
        if (!hasUnsavedDrafts()) return false;
        handle.send.Ask();
        const decided = yield* handle.until((state) => state._tag !== "Confirming");
        if (decided._tag === "Leaving") {
          discardAllDrafts();
          handle.send.Reset();
          return false;
        }
        return true;
      }),
    );

    const win = globalThis.window;
    if (win !== undefined) {
      const onBeforeUnload = (event: BeforeUnloadEvent) => {
        if (hasUnsavedDrafts()) {
          event.preventDefault();
        }
      };
      win.addEventListener("beforeunload", onBeforeUnload);
      onCleanup(() => {
        win.removeEventListener("beforeunload", onBeforeUnload);
      });
    }

    return h.div(
      { class: "nav-guard" },
      InternalLinks(),
      ConfirmDialog({
        open: () => handle.matches("Confirming"),
        title: t("ui.unsaved.title"),
        message: t("ui.unsaved.description"),
        confirmLabel: t("ui.unsaved.leave"),
        cancelLabel: t("ui.unsaved.stay"),
        danger: true,
        onConfirm: () => handle.send.Leave(),
        onCancel: () => handle.send.Stay(),
      }),
    );
  }),
);
