import { Effect, Redacted, Schema } from "effect";
import { Reactivity } from "effect/reactivity";
import { Event, Machine, State, valueMachine } from "sigil/machine";
import { api } from "../lib/client.ts";
import { showToast } from "../lib/toast.ts";
import { decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { FederationGrantCreated, FederationPeer } from "./schemas.ts";
import { t } from "../lib/locale.ts";

const libraryKeys = () => [
  sonarKeys("library"),
  sonarKeys("albums"),
  sonarKeys("artists"),
  sonarKeys("playlists"),
  sonarKeys("tags"),
];

const PeerFormState = State({
  Idle: {
    name: Schema.String,
    url: Schema.String,
    token: Schema.Redacted(Schema.String),
    errorCode: Schema.NullOr(Schema.String),
  },
  Adding: {
    name: Schema.String,
    url: Schema.String,
    token: Schema.Redacted(Schema.String),
  },
});

const PeerFormEvent = Event({
  Edit: {
    field: Schema.Literals(["name", "url", "token"]),
    value: Schema.String,
  },
  Submit: {},
  $Added: {},
  $Failed: { code: Schema.String },
});

export const peerFormMachine = Machine.make({
  name: "settings-federation-peer-form",
  state: PeerFormState,
  event: PeerFormEvent,
  initial: () =>
    PeerFormState.Idle({ name: "", url: "", token: Redacted.make(""), errorCode: null }),
})
  .on(PeerFormState.Idle, PeerFormEvent.Edit, ({ state, event }) =>
    PeerFormState.Idle({
      name: event.field === "name" ? event.value : state.name,
      url: event.field === "url" ? event.value : state.url,
      token: event.field === "token" ? Redacted.make(event.value) : state.token,
      errorCode: null,
    }),
  )
  .on(PeerFormState.Idle, PeerFormEvent.Submit, ({ state }) =>
    PeerFormState.Adding({ name: state.name, url: state.url, token: state.token }),
  )
  .task(
    PeerFormState.Adding,
    ({ state }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        yield* fetchFailure(() =>
          api.federation.addPeer({
            name: state.name.trim(),
            url: state.url.trim(),
            token: Redacted.value(state.token).trim(),
          }),
        ).pipe(Effect.flatMap(decodeInto(FederationPeer)));
        yield* reactivity.invalidate([sonarKeys("federation")]);
        yield* showToast({ message: t("settings.federation.peerAdded"), tone: "success" });
      }),
    {
      onSuccess: () => PeerFormEvent.$Added,
      onFailure: (failure) => PeerFormEvent.$Failed({ code: failure.code }),
    },
  )
  .on(PeerFormState.Adding, PeerFormEvent.$Added, () =>
    PeerFormState.Idle({ name: "", url: "", token: Redacted.make(""), errorCode: null }),
  )
  .on(PeerFormState.Adding, PeerFormEvent.$Failed, ({ state, event }) =>
    PeerFormState.Idle({
      name: state.name,
      url: state.url,
      token: state.token,
      errorCode: event.code,
    }),
  );

const GrantFormState = State({
  Idle: {
    name: Schema.String,
    createdToken: Schema.NullOr(Schema.Redacted(Schema.String)),
    failed: Schema.Boolean,
  },
  Creating: { name: Schema.String },
});

const GrantFormEvent = Event({
  EditName: { value: Schema.String },
  Submit: {},
  CloseToken: {},
  $Created: { token: Schema.Redacted(Schema.String) },
  $Failed: {},
});

export const grantFormMachine = Machine.make({
  name: "settings-federation-grant-form",
  state: GrantFormState,
  event: GrantFormEvent,
  initial: () => GrantFormState.Idle({ name: "", createdToken: null, failed: false }),
})
  .on(GrantFormState.Idle, GrantFormEvent.EditName, ({ state, event }) =>
    GrantFormState.Idle({ name: event.value, createdToken: state.createdToken, failed: false }),
  )
  .on(GrantFormState.Idle, GrantFormEvent.Submit, ({ state }) =>
    GrantFormState.Creating({ name: state.name }),
  )
  .on(GrantFormState.Idle, GrantFormEvent.CloseToken, ({ state }) =>
    GrantFormState.Idle({ name: state.name, createdToken: null, failed: state.failed }),
  )
  .task(
    GrantFormState.Creating,
    ({ state }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        const created = yield* fetchFailure(() =>
          api.federation.createGrant({ name: state.name.trim() }),
        ).pipe(Effect.flatMap(decodeInto(FederationGrantCreated)));
        yield* reactivity.invalidate([sonarKeys("federation")]);
        yield* showToast({ message: t("settings.federation.grantCreated"), tone: "success" });
        return Redacted.make(created.token);
      }),
    {
      onSuccess: (token) => GrantFormEvent.$Created({ token }),
      onFailure: () => GrantFormEvent.$Failed,
    },
  )
  .on(GrantFormState.Creating, GrantFormEvent.$Created, ({ event }) =>
    GrantFormState.Idle({ name: "", createdToken: event.token, failed: false }),
  )
  .on(GrantFormState.Creating, GrantFormEvent.$Failed, ({ state }) =>
    GrantFormState.Idle({ name: state.name, createdToken: null, failed: true }),
  );

const PeerActionsState = State({
  Idle: {
    confirming: Schema.NullOr(Schema.Struct({ peerId: Schema.String, name: Schema.String })),
  },
  Syncing: { peerId: Schema.String },
  Removing: { peerId: Schema.String },
});

const PeerActionsEvent = Event({
  Sync: { peerId: Schema.String },
  RequestRemove: { peerId: Schema.String, name: Schema.String },
  ConfirmRemove: {},
  Cancel: {},
  $Synced: {},
  $SyncFailed: {},
  $Removed: {},
  $RemoveFailed: {},
});

export const peerActionsMachine = Machine.make({
  name: "settings-federation-peer-actions",
  state: PeerActionsState,
  event: PeerActionsEvent,
  initial: () => PeerActionsState.Idle({ confirming: null }),
})
  .on(PeerActionsState.Idle, PeerActionsEvent.Sync, ({ event }) =>
    PeerActionsState.Syncing({ peerId: event.peerId }),
  )
  .on(PeerActionsState.Idle, PeerActionsEvent.RequestRemove, ({ event }) =>
    PeerActionsState.Idle({
      confirming: { peerId: event.peerId, name: event.name },
    }),
  )
  .on(PeerActionsState.Idle, PeerActionsEvent.ConfirmRemove, ({ state }) =>
    state.confirming === null
      ? state
      : PeerActionsState.Removing({ peerId: state.confirming.peerId }),
  )
  .on(PeerActionsState.Idle, PeerActionsEvent.Cancel, () =>
    PeerActionsState.Idle({ confirming: null }),
  )
  .task(
    PeerActionsState.Syncing,
    ({ state }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        yield* fetchFailure(() => api.federation.syncPeer(state.peerId)).pipe(
          Effect.flatMap(decodeInto(FederationPeer)),
        );
        yield* reactivity.invalidate([sonarKeys("federation"), ...libraryKeys()]);
        yield* showToast({ message: t("settings.federation.syncDone"), tone: "success" });
      }).pipe(
        Effect.tapError(() =>
          showToast({ message: t("settings.federation.syncFailed"), tone: "danger" }),
        ),
      ),
    {
      onSuccess: () => PeerActionsEvent.$Synced,
      onFailure: () => PeerActionsEvent.$SyncFailed,
    },
  )
  .on(PeerActionsState.Syncing, PeerActionsEvent.$Synced, () =>
    PeerActionsState.Idle({ confirming: null }),
  )
  .on(PeerActionsState.Syncing, PeerActionsEvent.$SyncFailed, () =>
    PeerActionsState.Idle({ confirming: null }),
  )
  .task(
    PeerActionsState.Removing,
    ({ state }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        yield* fetchFailure(() => api.federation.removePeer(state.peerId));
        yield* reactivity.invalidate([sonarKeys("federation"), ...libraryKeys()]);
        yield* showToast({ message: t("settings.federation.removed"), tone: "success" });
      }).pipe(
        Effect.tapError(() =>
          showToast({ message: t("settings.federation.removeFailed"), tone: "danger" }),
        ),
      ),
    {
      onSuccess: () => PeerActionsEvent.$Removed,
      onFailure: () => PeerActionsEvent.$RemoveFailed,
    },
  )
  .on(PeerActionsState.Removing, PeerActionsEvent.$Removed, () =>
    PeerActionsState.Idle({ confirming: null }),
  )
  .on(PeerActionsState.Removing, PeerActionsEvent.$RemoveFailed, () =>
    PeerActionsState.Idle({ confirming: null }),
  );

const GrantActionsState = State({
  Idle: {
    confirming: Schema.NullOr(Schema.Struct({ grantId: Schema.String, name: Schema.String })),
  },
  Revoking: { grantId: Schema.String },
});

const GrantActionsEvent = Event({
  RequestRevoke: { grantId: Schema.String, name: Schema.String },
  ConfirmRevoke: {},
  Cancel: {},
  $Revoked: {},
  $RevokeFailed: {},
});

export const grantActionsMachine = Machine.make({
  name: "settings-federation-grant-actions",
  state: GrantActionsState,
  event: GrantActionsEvent,
  initial: () => GrantActionsState.Idle({ confirming: null }),
})
  .on(GrantActionsState.Idle, GrantActionsEvent.RequestRevoke, ({ event }) =>
    GrantActionsState.Idle({
      confirming: { grantId: event.grantId, name: event.name },
    }),
  )
  .on(GrantActionsState.Idle, GrantActionsEvent.ConfirmRevoke, ({ state }) =>
    state.confirming === null
      ? state
      : GrantActionsState.Revoking({ grantId: state.confirming.grantId }),
  )
  .on(GrantActionsState.Idle, GrantActionsEvent.Cancel, () =>
    GrantActionsState.Idle({ confirming: null }),
  )
  .task(
    GrantActionsState.Revoking,
    ({ state }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        yield* fetchFailure(() => api.federation.revokeGrant(state.grantId));
        yield* reactivity.invalidate([sonarKeys("federation")]);
        yield* showToast({ message: t("settings.federation.grantRevoked"), tone: "success" });
      }).pipe(
        Effect.tapError(() =>
          showToast({ message: t("settings.federation.grantRevokeFailed"), tone: "danger" }),
        ),
      ),
    {
      onSuccess: () => GrantActionsEvent.$Revoked,
      onFailure: () => GrantActionsEvent.$RevokeFailed,
    },
  )
  .on(GrantActionsState.Revoking, GrantActionsEvent.$Revoked, () =>
    GrantActionsState.Idle({ confirming: null }),
  )
  .on(GrantActionsState.Revoking, GrantActionsEvent.$RevokeFailed, () =>
    GrantActionsState.Idle({ confirming: null }),
  );

export const copyTokenMachine = valueMachine({
  name: "settings-federation-copy",
  schema: Schema.Null,
  initial: null,
  task: {
    input: Schema.Redacted(Schema.String),
    success: Schema.Void,
    error: Schema.Never,
    run: ({ input: token }) =>
      Effect.tryPromise(() => navigator.clipboard.writeText(Redacted.value(token))).pipe(
        Effect.flatMap(() =>
          showToast({ message: t("settings.federation.copied"), tone: "success" }).pipe(
            Effect.asVoid,
          ),
        ),
        Effect.catch(() =>
          showToast({ message: t("settings.federation.copyFailed"), tone: "danger" }).pipe(
            Effect.asVoid,
          ),
        ),
      ),
  },
});
