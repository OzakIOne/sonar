import { Effect, Layer } from "effect";
import { KeyValueStore } from "effect/persistence";

const storageFailure = <Cause>(method: string, cause: Cause): KeyValueStore.KeyValueStoreError =>
  new KeyValueStore.KeyValueStoreError({
    method,
    message: `${method} failed`,
    cause,
  });

const attempt = <Value>(method: string, run: () => Value) =>
  Effect.try({ try: run, catch: (cause) => storageFailure(method, cause) });

const storedKeys = (storage: Storage) => (): ReadonlyArray<string> => {
  const keys: Array<string> = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key !== null) keys.push(key);
  }
  return keys;
};

export const localStorageKvs = (storage: Storage): KeyValueStore.KeyValueStore =>
  KeyValueStore.makeStringOnly({
    get: (key) => attempt("getItem", () => storage.getItem(key) ?? undefined),
    set: (key, value) => attempt("setItem", () => storage.setItem(key, value)),
    remove: (key) => attempt("removeItem", () => storage.removeItem(key)),
    clear: attempt("clear", () => storage.clear()),
    size: attempt("length", () => storage.length),
    keys: attempt("keys", storedKeys(storage)),
  });

const memoryKvs = (): KeyValueStore.KeyValueStore => {
  const entries = new Map<string, string>();
  return KeyValueStore.makeStringOnly({
    get: (key) => Effect.sync(() => entries.get(key)),
    set: (key, value) =>
      Effect.sync(() => {
        entries.set(key, value);
      }),
    remove: (key) =>
      Effect.sync(() => {
        entries.delete(key);
      }),
    clear: Effect.sync(() => {
      entries.clear();
    }),
    size: Effect.sync(() => entries.size),
    keys: Effect.sync(() => Array.from(entries.keys())),
  });
};

const browserLocalStorage = () =>
  attempt("localStorage", () => globalThis.localStorage).pipe(
    Effect.flatMap((storage) =>
      storage === undefined
        ? Effect.fail(storageFailure("localStorage", "localStorage unavailable"))
        : Effect.succeed(storage),
    ),
  );

export const browserKeyValueStore: Layer.Layer<KeyValueStore.KeyValueStore> = Layer.unwrap(
  browserLocalStorage().pipe(
    Effect.map((storage) => Layer.succeed(KeyValueStore.KeyValueStore, localStorageKvs(storage))),
    Effect.catchTag("KeyValueStoreError", () =>
      Effect.succeed(Layer.succeed(KeyValueStore.KeyValueStore, memoryKvs())),
    ),
  ),
);

const currentLocalStorage = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

export const readStoredString = (key: string): string | null => {
  const storage = currentLocalStorage();
  if (storage === null) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
};

export const writeStoredString = (key: string, value: string): boolean => {
  const storage = currentLocalStorage();
  if (storage === null) return false;
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
};

export const removeStoredKey = (key: string): boolean => {
  const storage = currentLocalStorage();
  if (storage === null) return false;
  try {
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
};

export const hasStoredBackend = (): boolean => currentLocalStorage() !== null;
