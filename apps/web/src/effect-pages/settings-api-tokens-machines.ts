import { Effect, Redacted, Schema } from "effect";
import { Reactivity } from "effect/reactivity";
import { Event, Machine, State, valueMachine } from "sigil/machine";
import { api } from "../lib/client.ts";
import { showToast } from "../lib/toast.ts";
import { decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { ApiTokenCreated, ApiTokenScope } from "./schemas.ts";
import { t } from "../lib/locale.ts";

const TokenLifetime = Schema.Literals(["30", "90", "365", "never"]);
const FormErrorField = Schema.Literals(["name", "password", "networks", "generic"]);
type FormErrorField = typeof FormErrorField.Type;

const FormError = Schema.Struct({
  field: FormErrorField,
  code: Schema.String,
  status: Schema.Number,
});

const formFields = {
  name: Schema.String,
  scope: ApiTokenScope,
  lifetime: TokenLifetime,
  networks: Schema.String,
  password: Schema.Redacted(Schema.String),
};

const emptyFields = () => ({
  name: "",
  scope: "read" as const,
  lifetime: "90" as const,
  networks: "",
  password: Redacted.make(""),
});

export const parseAllowedNetworks = (value: string): ReadonlyArray<string> =>
  value
    .split(/[\n,]+/u)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

const failureField = (input: {
  readonly scope: typeof ApiTokenScope.Type;
  readonly networks: string;
  readonly code: string;
  readonly status: number;
}): FormErrorField => {
  if (input.status === 401 && input.code === "invalid_credentials") return "password";
  if (input.status === 429) return input.scope === "full" ? "password" : "generic";
  if (input.status === 422 && input.code === "invalid_body") {
    return parseAllowedNetworks(input.networks).length > 0 ? "networks" : "name";
  }
  return "generic";
};

const FormState = State({
  Idle: {
    ...formFields,
    createdToken: Schema.NullOr(Schema.Redacted(Schema.String)),
    error: Schema.NullOr(FormError),
  },
  Creating: formFields,
});

const FormEvent = Event({
  EditName: { value: Schema.String },
  SelectScope: { value: Schema.String },
  SelectLifetime: { value: Schema.String },
  EditNetworks: { value: Schema.String },
  EditPassword: { password: Schema.Redacted(Schema.String) },
  Submit: {},
  CloseToken: {},
  $Created: { token: Schema.Redacted(Schema.String) },
  $Failed: { code: Schema.String, status: Schema.Number },
});

const isScope = Schema.is(ApiTokenScope);
const isLifetime = Schema.is(TokenLifetime);

export const apiTokenFormMachine = Machine.make({
  name: "settings-api-token-form",
  state: FormState,
  event: FormEvent,
  initial: () => FormState.Idle({ ...emptyFields(), createdToken: null, error: null }),
})
  .on(FormState.Idle, FormEvent.EditName, ({ state, event }) =>
    FormState.Idle({ ...state, name: event.value, error: null }),
  )
  .on(FormState.Idle, FormEvent.SelectScope, ({ state, event }) =>
    FormState.Idle({
      ...state,
      scope: isScope(event.value) ? event.value : state.scope,
      password: Redacted.make(""),
      error: null,
    }),
  )
  .on(FormState.Idle, FormEvent.SelectLifetime, ({ state, event }) =>
    FormState.Idle({
      ...state,
      lifetime: isLifetime(event.value) ? event.value : state.lifetime,
    }),
  )
  .on(FormState.Idle, FormEvent.EditNetworks, ({ state, event }) =>
    FormState.Idle({ ...state, networks: event.value, error: null }),
  )
  .on(FormState.Idle, FormEvent.EditPassword, ({ state, event }) =>
    FormState.Idle({ ...state, password: event.password, error: null }),
  )
  .on(FormState.Idle, FormEvent.CloseToken, ({ state }) =>
    FormState.Idle({ ...state, createdToken: null }),
  )
  .on(FormState.Idle, FormEvent.Submit, ({ state }) => {
    if (state.name.trim().length === 0) {
      return FormState.Idle({
        ...state,
        password: Redacted.make(""),
        error: { field: "name", code: "invalid_body", status: 0 },
      });
    }
    if (state.scope === "full" && Redacted.value(state.password).length === 0) {
      return FormState.Idle({
        ...state,
        password: Redacted.make(""),
        error: { field: "password", code: "missing_password", status: 0 },
      });
    }
    if (parseAllowedNetworks(state.networks).length > 20) {
      return FormState.Idle({
        ...state,
        password: Redacted.make(""),
        error: { field: "networks", code: "too_many_networks", status: 422 },
      });
    }
    return FormState.Creating({
      name: state.name,
      scope: state.scope,
      lifetime: state.lifetime,
      networks: state.networks,
      password: state.password,
    });
  })
  .task(
    FormState.Creating,
    ({ state }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        const allowedNetworks = parseAllowedNetworks(state.networks);
        const created = yield* fetchFailure(() =>
          api.apiTokens.create({
            name: state.name.trim(),
            scope: state.scope,
            expiresInDays: state.lifetime === "never" ? null : Number(state.lifetime),
            ...(allowedNetworks.length === 0 ? {} : { allowedNetworks }),
            ...(state.scope === "full" ? { currentPassword: Redacted.value(state.password) } : {}),
          }),
        ).pipe(Effect.flatMap(decodeInto(ApiTokenCreated)));
        yield* reactivity.invalidate([sonarKeys("auth")]);
        yield* showToast({ message: t("settings.apiTokens.created"), tone: "success" });
        return Redacted.make(created.token);
      }),
    {
      onSuccess: (token) => FormEvent.$Created({ token }),
      onFailure: (failure) => FormEvent.$Failed({ code: failure.code, status: failure.status }),
    },
  )
  .on(FormState.Creating, FormEvent.$Created, ({ event }) =>
    FormState.Idle({ ...emptyFields(), createdToken: event.token, error: null }),
  )
  .on(FormState.Creating, FormEvent.$Failed, ({ state, event }) =>
    FormState.Idle({
      name: state.name,
      scope: state.scope,
      lifetime: state.lifetime,
      networks: state.networks,
      password: Redacted.make(""),
      createdToken: null,
      error: {
        field: failureField({
          scope: state.scope,
          networks: state.networks,
          code: event.code,
          status: event.status,
        }),
        code: event.code,
        status: event.status,
      },
    }),
  );

const revokeTargetFields = {
  tokenId: Schema.String,
  name: Schema.String,
  dependentCount: Schema.Number,
};

const RevokeTarget = Schema.Struct(revokeTargetFields);

const RevokeState = State({
  Idle: {
    confirming: Schema.NullOr(RevokeTarget),
  },
  Revoking: { tokenId: Schema.String },
});

const RevokeEvent = Event({
  Request: revokeTargetFields,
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
    RevokeState.Idle({
      confirming: {
        tokenId: event.tokenId,
        name: event.name,
        dependentCount: event.dependentCount,
      },
    }),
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
