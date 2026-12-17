import { Effect, Option, Schema, Stream } from "effect";
import { normalizeEqualizerBands } from "./equalizer.ts";
import { hasStoredBackend, readStoredString, removeStoredKey, writeStoredString } from "./kvs.ts";
import { makeState } from "./state.ts";

export const EQUALIZER_PROFILES_KEY = "sonar.player.equalizer-profiles";
export const MAX_EQUALIZER_PROFILES = 20;
export const MAX_EQUALIZER_PROFILE_NAME = 60;

export const EqualizerProfileSchema = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1)),
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_EQUALIZER_PROFILE_NAME)),
  bands: Schema.Array(Schema.Number),
});
export type EqualizerProfile = typeof EqualizerProfileSchema.Type;

const EqualizerProfilesSchema = Schema.Array(EqualizerProfileSchema);
const ProfilesJson = Schema.fromJsonString(EqualizerProfilesSchema);
const decodeProfilesJson = Schema.decodeUnknownOption(ProfilesJson);
const encodeProfilesJson = Schema.encodeSync(ProfilesJson);

const normalizeProfileName = (raw: string): string =>
  raw.trim().slice(0, MAX_EQUALIZER_PROFILE_NAME);

const normalizeProfiles = (
  profiles: ReadonlyArray<EqualizerProfile>,
): ReadonlyArray<EqualizerProfile> => {
  const result: Array<EqualizerProfile> = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const profile of profiles) {
    const name = normalizeProfileName(profile.name);
    const nameKey = name.toLowerCase();
    if (profile.id.length === 0 || name.length === 0) continue;
    if (ids.has(profile.id) || names.has(nameKey)) continue;
    ids.add(profile.id);
    names.add(nameKey);
    result.push({ id: profile.id, name, bands: normalizeEqualizerBands(profile.bands) });
    if (result.length >= MAX_EQUALIZER_PROFILES) break;
  }
  return result;
};

export const decodeEqualizerProfiles = (raw: string | null): ReadonlyArray<EqualizerProfile> => {
  if (raw === null) return [];
  const decoded = decodeProfilesJson(raw);
  if (Option.isNone(decoded)) return [];
  return normalizeProfiles(decoded.value);
};

export const encodeEqualizerProfiles = (profiles: ReadonlyArray<EqualizerProfile>): string =>
  encodeProfilesJson(normalizeProfiles(profiles));

const nextProfileId = (): string => globalThis.crypto.randomUUID();

const readStored = (fallback: ReadonlyArray<EqualizerProfile>): ReadonlyArray<EqualizerProfile> => {
  if (!hasStoredBackend()) return fallback;
  return decodeEqualizerProfiles(readStoredString(EQUALIZER_PROFILES_KEY));
};

const state = makeState<ReadonlyArray<EqualizerProfile>>(readStored([]));
let writeFailed = false;

const currentProfiles = (): ReadonlyArray<EqualizerProfile> =>
  writeFailed ? state.get() : readStored(state.get());

export const equalizerProfiles = {
  get: state.get,
  changes: state.changes(),
};

export const syncEqualizerProfiles = Stream.unwrap(
  Effect.sync(() => {
    if (typeof window === "undefined") return Stream.empty;
    return Stream.fromEventListener<Event>(window, "storage").pipe(
      Stream.filter(
        (event) =>
          event instanceof StorageEvent &&
          (event.key === null || event.key === EQUALIZER_PROFILES_KEY),
      ),
      Stream.tap(() => Effect.sync(() => state.set(currentProfiles()))),
      Stream.drain,
    );
  }),
);

const save = (profiles: ReadonlyArray<EqualizerProfile>): void => {
  const normalized = normalizeProfiles(profiles);
  state.set(normalized);
  const ok =
    normalized.length === 0
      ? removeStoredKey(EQUALIZER_PROFILES_KEY)
      : writeStoredString(EQUALIZER_PROFILES_KEY, encodeEqualizerProfiles(normalized));
  writeFailed = !ok;
};

export const reloadEqualizerProfilesFromStorage = (): void => {
  writeFailed = false;
  state.set(readStored([]));
};

export type SaveEqualizerProfileResult =
  | { readonly kind: "saved"; readonly profile: EqualizerProfile }
  | { readonly kind: "invalid-name" }
  | { readonly kind: "limit" };

export const saveEqualizerProfile = (input: {
  readonly name: string;
  readonly bands: ReadonlyArray<number>;
}): SaveEqualizerProfileResult => {
  const name = normalizeProfileName(input.name);
  if (name.length === 0) return { kind: "invalid-name" };
  const profiles = currentProfiles();
  const bands = normalizeEqualizerBands(input.bands);
  const existingIndex = profiles.findIndex(
    (profile) => profile.name.toLowerCase() === name.toLowerCase(),
  );
  if (existingIndex >= 0) {
    const existing = profiles[existingIndex];
    if (existing === undefined) return { kind: "invalid-name" };
    const profile: EqualizerProfile = { ...existing, name, bands };
    save(profiles.map((item, index) => (index === existingIndex ? profile : item)));
    return { kind: "saved", profile };
  }
  if (profiles.length >= MAX_EQUALIZER_PROFILES) return { kind: "limit" };
  const profile: EqualizerProfile = { id: nextProfileId(), name, bands };
  save([...profiles, profile]);
  return { kind: "saved", profile };
};

export const deleteEqualizerProfile = (id: string): void => {
  save(currentProfiles().filter((profile) => profile.id !== id));
};
