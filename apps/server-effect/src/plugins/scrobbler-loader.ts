import { Array as Arr, Option, Predicate, Schema } from "effect";
import type { LoadedScrobbler } from "./scrobbler-host.ts";
import type {
  PluginManifest,
  PluginModule,
  PluginScrobbler,
  PluginScrobblerManifest,
} from "./types.ts";

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,48}$/;

const ScrobblerManifestSchema = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(ID_PATTERN)),
  name: Schema.String.check(Schema.isBetweenLength(1, 64)),
  description: Schema.String.check(Schema.isMaxLength(400)),
  fields: Schema.Array(Schema.Literals(["username", "password", "token"])).check(
    Schema.isMinLength(1),
  ),
  selfHosted: Schema.optionalKey(Schema.Boolean),
});

const decodeScrobblerManifest = Schema.decodeUnknownOption(ScrobblerManifestSchema);

export const decodeScrobblerManifests = <Candidate>(
  candidates: ReadonlyArray<Candidate>,
): ReadonlyArray<PluginScrobblerManifest> =>
  Arr.dedupeWith(
    candidates.flatMap((candidate) => Option.toArray(decodeScrobblerManifest(candidate))),
    (left, right) => left.id === right.id,
  );

export const normalizeScrobblers = <Candidate>(
  candidate: Candidate,
): Record<string, PluginScrobbler> => {
  const scrobblers: Record<string, PluginScrobbler> = {};
  if (!Predicate.isObject(candidate)) return scrobblers;
  for (const [id, scrobbler] of Object.entries(candidate)) {
    if (!Predicate.isObject(scrobbler)) continue;
    const { connect, submit } = { connect: scrobbler["connect"], submit: scrobbler["submit"] };
    if (!Predicate.isFunction(connect) || !Predicate.isFunction(submit)) continue;
    scrobblers[id] = {
      connect: async (fields, context) => connect(fields, context),
      submit: async (input, context) => {
        await submit(input, context);
      },
    };
  }
  return scrobblers;
};

export const loadScrobblers = (input: {
  readonly manifest: PluginManifest;
  readonly module: PluginModule;
}): ReadonlyArray<LoadedScrobbler> =>
  (input.manifest.scrobblers ?? []).flatMap((declared) => {
    const handler = input.module.scrobblers?.[declared.id];
    return handler === undefined ? [] : [{ pluginId: input.manifest.id, declared, handler }];
  });
