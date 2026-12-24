import { Effect, Redacted, Schema } from "effect";
import { Reactivity } from "effect/reactivity";
import { Event, Machine, State, valueMachine } from "sigil/machine";
import { api } from "../lib/client.ts";
import { showToast } from "../lib/toast.ts";
import { decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { ApiTokenCreated, ApiTokenScope } from "./schemas.ts";
import { t } from "../lib/locale.ts";

const TokenLifetime = Schema.Literals(["30", "90", "365", "never"]);

const formFields = {
  name: Schema.String,
  scope: ApiTokenScope,
  lifetime: TokenLifetime,
};

const emptyForm = { name: "", scope: "read", lifetime: "90" } as const;

const FormState = State({
  Idle: {
    ...formFields,
    createdToken: Schema.NullOr(Schema.Redacted(Schema.String)),
    errorCode: Schema.NullOr(Schema.String),
  },
  Creating: formFields,
});

const FormEvent = Event({
  EditName: { value: Schema.String },
  SelectScope: { value: Schema.String },
  SelectLifetime: { value: Schema.String },
  Submit: {},
  CloseToken: {},
  $Created: { token: Schema.Redacted(Schema.String) },
  $Failed: { code: Schema.String },
});

const isScope = Schema.is(ApiTokenScope);
const isLifetime = Schema.is(TokenLifetime);

export const apiTokenFormMachine = Machine.make({
  name: "settings-api-token-form",
  state: FormState,
  event: FormEvent,
  initial: () => FormState.Idle({ ...emptyForm, createdToken: null, errorCode: null }),
})
  .on(FormState.Idle, FormEvent.EditName, ({ state, event }) =>
    FormState.Idle({ ...state, name: event.value, errorCode: null }),
  )
  .on(FormState.Idle, FormEvent.SelectScope, ({ state, event }) =>
    FormState.Idle({ ...state, scope: isScope(event.value) ? event.value : state.scope }),
  )
  .on(FormState.Idle, FormEvent.SelectLifetime, ({ state, event }) =>
    FormState.Idle({
      ...state,
      lifetime: isLifetime(event.value) ? event.value : state.lifetime,
    }),
  )
  .on(FormState.Idle, FormEvent.CloseToken, ({ state }) =>
    FormState.Idle({ ...state, createdToken: null }),
  )
  .on(FormState.Idle, FormEvent.Submit, ({ state }) =>
    FormState.Creating({ name: state.name, scope: state.scope, lifetime: state.lifetime }),
  )
  .task(
    FormState.Creating,
    ({ state }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        const created = yield* fetchFailure(() =>
          api.apiTokens.create({
            name: state.name.trim(),
            scope: state.scope,
            expiresInDays: state.lifetime === "never" ? null : Number(state.lifetime),
          }),
        ).pipe(Effect.flatMap(decodeInto(ApiTokenCreated)));
        yield* reactivity.invalidate([sonarKeys("auth")]);
        yield* showToast({ message: t("settings.apiTokens.created"), tone: "success" });
        return Redacted.make(created.token);
      }),
    {
      onSuccess: (token) => FormEvent.$Created({ token }),
      onFailure: (failure) => FormEvent.$Failed({ code: failure.code }),
    },
  )
  .on(FormState.Creating, FormEvent.$Created, ({ event }) =>
    FormState.Idle({ ...emptyForm, createdToken: event.token, errorCode: null }),
  )
  .on(FormState.Creating, FormEvent.$Failed, ({ state, event }) =>
    FormState.Idle({
      name: state.name,
      scope: state.scope,
      lifetime: state.lifetime,
      createdToken: null,
      errorCode: event.code,
    }),
  );

const RevokeState = State({
  Idle: {
    confirming: Schema.NullOr(Schema.Struct({ tokenId: Schema.String, name: Schema.String })),
  },
  Revoking: { tokenId: Schema.String },
});

const RevokeEvent = Event({
  Request: { tokenId: Schema.String, name: Schema.String },
  Confirm: {},
  Cancel: {},
  $Done: {},
});

export const apiTokenRevokeMachine = Machine.make({
  name: "settings-api-token-revoke",
  state: RevokeState,
  event: RevokeEvent,
  initial: () => RevokeState.Idle({ confirming: null }),
})
  .on(RevokeState.Idle, RevokeEvent.Request, ({ event }) =>
    RevokeState.Idle({ confirming: { tokenId: event.tokenId, name: event.name } }),
  )
  .on(RevokeState.Idle, RevokeEvent.Cancel, () => RevokeState.Idle({ confirming: null }))
  .on(RevokeState.Idle, RevokeEvent.Confirm, ({ state }) =>
    state.confirming === null ? state : RevokeState.Revoking({ tokenId: state.confirming.tokenId }),
  )
  .task(
    RevokeState.Revoking,
    ({ state }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        yield* fetchFailure(() => api.apiTokens.revoke(state.tokenId));
        yield* reactivity.invalidate([sonarKeys("auth")]);
        yield* showToast({ message: t("settings.apiTokens.revoked"), tone: "success" });
      }).pipe(
        Effect.tapError(() =>
          showToast({ message: t("settings.apiTokens.revokeFailed"), tone: "danger" }),
        ),
      ),
    { onSuccess: () => RevokeEvent.$Done, onFailure: () => RevokeEvent.$Done },
  )
  .on(RevokeState.Revoking, RevokeEvent.$Done, () => RevokeState.Idle({ confirming: null }));

export const copyApiTokenMachine = valueMachine({
  name: "settings-api-token-copy",
  schema: Schema.Null,
  initial: null,
  task: {
    input: Schema.Redacted(Schema.String),
    success: Schema.Void,
    error: Schema.Never,
    run: ({ input: token }) =>
      Effect.tryPromise(() => navigator.clipboard.writeText(Redacted.value(token))).pipe(
        Effect.flatMap(() =>
          showToast({ message: t("settings.apiTokens.copied"), tone: "success" }),
        ),
        Effect.catch(() =>
          showToast({ message: t("settings.apiTokens.copyFailed"), tone: "danger" }),
        ),
        Effect.asVoid,
      ),
  },
});
