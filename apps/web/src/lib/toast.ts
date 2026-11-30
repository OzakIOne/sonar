import { Command } from "@effect/ui";
import { Toaster } from "@effect/ui-kit";
import { Context, Effect, Layer, Ref, Schema, Stream, SubscriptionRef } from "effect";

export const ToastTone = Schema.Literals(["neutral", "success", "danger"]);
export type ToastTone = typeof ToastTone.Type;

export interface ToastAction {
  readonly label: string;
  readonly onAction: Effect.Effect<void>;
}

export interface ToastOptions {
  readonly message: string;
  readonly tone?: ToastTone;
  readonly action?: ToastAction;
}

export const ToastActionLabel = Schema.Struct({ id: Schema.String, label: Schema.String });
export type ToastActionLabel = typeof ToastActionLabel.Type;

const visibleLimit = 3;
const timeoutMs = 4000;

interface ShownToast {
  readonly id: string;
  readonly action: ToastAction | undefined;
}

export class Toasts extends Context.Service<
  Toasts,
  {
    readonly show: (options: ToastOptions) => Effect.Effect<string>;
    readonly runAction: (id: string) => Effect.Effect<void>;
    readonly forget: (id: string) => Effect.Effect<void>;
    readonly actionLabels: Stream.Stream<ReadonlyArray<ToastActionLabel>>;
  }
>()("sonar/Toasts") {
  static readonly layer: Layer.Layer<Toasts | Toaster> = Layer.effect(
    this,
    Effect.gen(function* () {
      const toaster = yield* Toaster;
      const counter = yield* Ref.make(0);
      const shown = yield* SubscriptionRef.make<ReadonlyArray<ShownToast>>([]);

      const forget = (id: string) =>
        SubscriptionRef.update(shown, (toasts) => toasts.filter((toast) => toast.id !== id));

      const show = Effect.fn("Toasts.show")(function* (options: ToastOptions) {
        const id = `toast-${yield* Ref.updateAndGet(counter, (value) => value + 1)}`;
        const toasts = yield* SubscriptionRef.get(shown);
        const kept = [{ id, action: options.action }, ...toasts];
        yield* SubscriptionRef.set(shown, kept.slice(0, visibleLimit));
        yield* toaster.add({
          id,
          title: options.message,
          type: options.tone ?? "neutral",
          timeout: timeoutMs,
        });
        yield* Effect.forEach(kept.slice(visibleLimit), (toast) => toaster.close(toast.id), {
          discard: true,
        });
        return id;
      });

      const runAction = Effect.fn("Toasts.runAction")(function* (id: string) {
        const toasts = yield* SubscriptionRef.get(shown);
        const toast = toasts.find((candidate) => candidate.id === id);
        yield* forget(id);
        yield* toaster.close(id);
        if (toast?.action !== undefined) yield* toast.action.onAction;
      });

      return Toasts.of({
        show,
        runAction,
        forget,
        actionLabels: SubscriptionRef.changes(shown).pipe(
          Stream.map((toasts) =>
            toasts.flatMap((toast) =>
              toast.action === undefined ? [] : [{ id: toast.id, label: toast.action.label }],
            ),
          ),
        ),
      });
    }),
  ).pipe(Layer.provideMerge(Toaster.layer));
}

export const showToast = (options: ToastOptions): Effect.Effect<string, never, Toasts> =>
  Toasts.use((toasts) => toasts.show(options));

export class ShowToast extends Command.Service<ShowToast>()("sonar/web/ShowToast", {
  args: { message: Schema.String, tone: ToastTone },
}) {
  static readonly layer = this.toLayer(
    Effect.map(Toasts, (toasts) => (options: ToastOptions) => toasts.show(options)),
  );
}

export const toastsLayer: Layer.Layer<Toasts | Toaster | ShowToast> = ShowToast.layer.pipe(
  Layer.provideMerge(Toasts.layer),
);
