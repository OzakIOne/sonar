import { Context, Duration, Effect, Layer, Ref, Schema, Stream, SubscriptionRef } from "effect";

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

export interface ToastEntry {
  readonly id: string;
  readonly message: string;
  readonly tone: ToastTone;
  readonly actionLabel: string | undefined;
}

export const ToastActionLabel = Schema.Struct({ id: Schema.String, label: Schema.String });
export type ToastActionLabel = typeof ToastActionLabel.Type;

const visibleLimit = 3;
export const toastTimeoutMs = 4000;

interface StoredToast {
  readonly id: string;
  readonly message: string;
  readonly tone: ToastTone;
  readonly action: ToastAction | undefined;
}

const toEntry = (toast: StoredToast): ToastEntry => ({
  id: toast.id,
  message: toast.message,
  tone: toast.tone,
  actionLabel: toast.action?.label,
});

export class Toasts extends Context.Service<
  Toasts,
  {
    readonly show: (options: ToastOptions) => Effect.Effect<string>;
    readonly close: (id: string) => Effect.Effect<void>;
    readonly runAction: (id: string) => Effect.Effect<void>;
    readonly forget: (id: string) => Effect.Effect<void>;
    readonly entries: Stream.Stream<ReadonlyArray<ToastEntry>>;
    readonly actionLabels: Stream.Stream<ReadonlyArray<ToastActionLabel>>;
  }
>()("sonar/Toasts") {
  static readonly layer: Layer.Layer<Toasts> = Layer.effect(
    this,
    Effect.gen(function* () {
      const counter = yield* Ref.make(0);
      const shown = yield* SubscriptionRef.make<ReadonlyArray<StoredToast>>([]);

      const forget = (id: string) =>
        SubscriptionRef.update(shown, (toasts) => toasts.filter((toast) => toast.id !== id));

      const close = forget;

      const show = Effect.fn("Toasts.show")(function* (options: ToastOptions) {
        const id = `toast-${yield* Ref.updateAndGet(counter, (value) => value + 1)}`;
        const toasts = yield* SubscriptionRef.get(shown);
        const entry: StoredToast = {
          id,
          message: options.message,
          tone: options.tone ?? "neutral",
          action: options.action,
        };
        const kept = [entry, ...toasts].slice(0, visibleLimit);
        yield* SubscriptionRef.set(shown, kept);
        yield* Effect.forkDetach(
          Effect.sleep(Duration.millis(toastTimeoutMs)).pipe(Effect.andThen(forget(id))),
        );
        return id;
      });

      const runAction = Effect.fn("Toasts.runAction")(function* (id: string) {
        const toasts = yield* SubscriptionRef.get(shown);
        const toast = toasts.find((candidate) => candidate.id === id);
        yield* forget(id);
        if (toast?.action !== undefined) yield* toast.action.onAction;
      });

      return Toasts.of({
        show,
        close,
        runAction,
        forget,
        entries: SubscriptionRef.changes(shown).pipe(Stream.map((toasts) => toasts.map(toEntry))),
        actionLabels: SubscriptionRef.changes(shown).pipe(
          Stream.map((toasts) =>
            toasts.flatMap((toast) =>
              toast.action === undefined ? [] : [{ id: toast.id, label: toast.action.label }],
            ),
          ),
        ),
      });
    }),
  );
}

export const showToast = (options: ToastOptions): Effect.Effect<string, never, Toasts> =>
  Toasts.use((toasts) => toasts.show(options));

export const toastsLayer: Layer.Layer<Toasts> = Toasts.layer;
