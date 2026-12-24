import { Effect, Redacted, Schema } from "effect";
import { Reactivity } from "effect/reactivity";
import { Event, Machine, State } from "sigil/machine";
import { api } from "../lib/client.ts";
import { t } from "../lib/locale.ts";
import { showToast } from "../lib/toast.ts";
import { decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { Scrobbler } from "./schemas.ts";

const ServiceRef = Schema.Struct({
  pluginId: Schema.String,
  scrobblerId: Schema.String,
  name: Schema.String,
});

const Draft = Schema.Struct({
  address: Schema.NullOr(Schema.String),
  username: Schema.String,
  password: Schema.Redacted(Schema.String),
  token: Schema.Redacted(Schema.String),
});

const ConnectState = State({
  Closed: {},
  Editing: {
    service: ServiceRef,
    draft: Draft,
    errorCode: Schema.NullOr(Schema.String),
  },
  Connecting: { service: ServiceRef, draft: Draft },
});

const ConnectEvent = Event({
  Open: { service: ServiceRef, address: Schema.NullOr(Schema.String) },
  Edit: {
    field: Schema.Literals(["address", "username", "password", "token"]),
    value: Schema.String,
  },
  Submit: {},
  Close: {},
  $Connected: {},
  $Failed: { code: Schema.String },
});

const requestBody = (draft: typeof Draft.Type) => {
  const username = draft.username.trim();
  const password = Redacted.value(draft.password);
  const token = Redacted.value(draft.token).trim();
  return {
    ...(draft.address === null ? {} : { address: draft.address.trim() }),
    ...(username === "" ? {} : { username }),
    ...(password === "" ? {} : { password }),
    ...(token === "" ? {} : { token }),
  };
};

export const connectScrobblerMachine = Machine.make({
  name: "settings-scrobblers-connect",
  state: ConnectState,
  event: ConnectEvent,
  initial: () => ConnectState.Closed,
})
  .on([ConnectState.Closed, ConnectState.Editing], ConnectEvent.Open, ({ event }) =>
    ConnectState.Editing({
      service: event.service,
      draft: {
        address: event.address,
        username: "",
        password: Redacted.make(""),
        token: Redacted.make(""),
      },
      errorCode: null,
    }),
  )
  .on(ConnectState.Editing, ConnectEvent.Edit, ({ state, event }) =>
    ConnectState.Editing({
      service: state.service,
      draft: {
        address: event.field === "address" ? event.value : state.draft.address,
        username: event.field === "username" ? event.value : state.draft.username,
        password: event.field === "password" ? Redacted.make(event.value) : state.draft.password,
        token: event.field === "token" ? Redacted.make(event.value) : state.draft.token,
      },
      errorCode: null,
    }),
  )
  .on(ConnectState.Editing, ConnectEvent.Close, () => ConnectState.Closed)
  .on(ConnectState.Editing, ConnectEvent.Submit, ({ state }) =>
    state.draft.address?.trim() === ""
      ? ConnectState.Editing({
          service: state.service,
          draft: state.draft,
          errorCode: "scrobbler_address_required",
        })
      : ConnectState.Connecting({ service: state.service, draft: state.draft }),
  )
  .task(
    ConnectState.Connecting,
    ({ state }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        yield* fetchFailure(() =>
          api.scrobbles.connectService({
            pluginId: state.service.pluginId,
            scrobblerId: state.service.scrobblerId,
            body: requestBody(state.draft),
          }),
        ).pipe(Effect.flatMap(decodeInto(Scrobbler)));
        yield* reactivity.invalidate([sonarKeys("scrobbles")]);
        yield* showToast({
          message: t("settings.scrobblers.connectDone", { name: state.service.name }),
          tone: "success",
        });
      }).pipe(
        Effect.tapError((failure) =>
          failure.code === "not_found"
            ? Effect.gen(function* () {
                const reactivity = yield* Reactivity.Reactivity;
                yield* reactivity.invalidate([sonarKeys("scrobbles")]);
                yield* showToast({
                  message: t("settings.scrobblers.unavailable"),
                  tone: "danger",
                });
              })
            : Effect.void,
        ),
      ),
    {
      onSuccess: () => ConnectEvent.$Connected,
      onFailure: (failure) => ConnectEvent.$Failed({ code: failure.code }),
    },
  )
  .on(ConnectState.Connecting, ConnectEvent.$Connected, () => ConnectState.Closed)
  .on(ConnectState.Connecting, ConnectEvent.$Failed, ({ state, event }) =>
    event.code === "not_found"
      ? ConnectState.Closed
      : ConnectState.Editing({
          service: state.service,
          draft: state.draft,
          errorCode: event.code,
        }),
  );

const DisconnectState = State({
  Idle: { confirming: Schema.NullOr(ServiceRef) },
  Disconnecting: { service: ServiceRef },
});

const DisconnectEvent = Event({
  Request: { service: ServiceRef },
  Confirm: {},
  Cancel: {},
  $Done: {},
  $Failed: {},
});

export const disconnectScrobblerMachine = Machine.make({
  name: "settings-scrobblers-disconnect",
  state: DisconnectState,
  event: DisconnectEvent,
  initial: () => DisconnectState.Idle({ confirming: null }),
})
  .on(DisconnectState.Idle, DisconnectEvent.Request, ({ event }) =>
    DisconnectState.Idle({ confirming: event.service }),
  )
  .on(DisconnectState.Idle, DisconnectEvent.Cancel, () =>
    DisconnectState.Idle({ confirming: null }),
  )
  .on(DisconnectState.Idle, DisconnectEvent.Confirm, ({ state }) =>
    state.confirming === null
      ? state
      : DisconnectState.Disconnecting({ service: state.confirming }),
  )
  .task(
    DisconnectState.Disconnecting,
    ({ state }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        yield* fetchFailure(() =>
          api.scrobbles.disconnectService({
            pluginId: state.service.pluginId,
            scrobblerId: state.service.scrobblerId,
          }),
        );
        yield* reactivity.invalidate([sonarKeys("scrobbles")]);
        yield* showToast({ message: t("settings.scrobblers.disconnectDone"), tone: "success" });
      }).pipe(
        Effect.tapError(() =>
          showToast({ message: t("settings.scrobblers.disconnectFailed"), tone: "danger" }),
        ),
      ),
    {
      onSuccess: () => DisconnectEvent.$Done,
      onFailure: () => DisconnectEvent.$Failed,
    },
  )
  .on(DisconnectState.Disconnecting, DisconnectEvent.$Done, () =>
    DisconnectState.Idle({ confirming: null }),
  )
  .on(DisconnectState.Disconnecting, DisconnectEvent.$Failed, () =>
    DisconnectState.Idle({ confirming: null }),
  );
