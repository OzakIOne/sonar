import * as Schema from "effect/Schema";

const platformOf = (userAgent: string): string => {
  if (/iPhone/.test(userAgent)) return "iPhone";
  if (/iPad/.test(userAgent)) return "iPad";
  if (/Android/.test(userAgent)) return /Mobile/.test(userAgent) ? "Android" : "Tablette Android";
  if (/Macintosh|Mac OS X/.test(userAgent)) return "Mac";
  if (/Windows/.test(userAgent)) return "Windows";
  if (/Linux/.test(userAgent)) return "Linux";
  return "Web";
};

const browserOf = (userAgent: string): string => {
  if (/Edg\//.test(userAgent)) return "Edge";
  if (/Firefox\/|FxiOS\//.test(userAgent)) return "Firefox";
  if (/Chrome\/|CriOS\//.test(userAgent)) return "Chrome";
  if (/Safari\//.test(userAgent)) return "Safari";
  return "Sonar";
};

export const deviceNameOf = (userAgent: string): string =>
  `${platformOf(userAgent)} · ${browserOf(userAgent)}`;

export const defaultPlayerName = (): string =>
  typeof navigator === "undefined" ? "Sonar Web" : deviceNameOf(navigator.userAgent);

const REGISTRATION_KEY = "sonar.handoff.player";

const StoredRegistration = Schema.fromJsonString(
  Schema.Struct({ proof: Schema.String, playerId: Schema.String, name: Schema.String }),
);
const decodeStoredRegistration = Schema.decodeUnknownOption(StoredRegistration);

const tabStorage = (): Storage | null => {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
};

export const readStoredRegistration = () => {
  const raw = tabStorage()?.getItem(REGISTRATION_KEY) ?? null;
  if (raw === null) return null;
  const decoded = decodeStoredRegistration(raw);
  return decoded._tag === "Some" ? decoded.value : null;
};

export const storeRegistration = (registration: {
  readonly proof: string;
  readonly playerId: string;
  readonly name: string;
}): void => {
  tabStorage()?.setItem(REGISTRATION_KEY, JSON.stringify(registration));
};

const heldRegistration: { release: () => void } = { release: () => undefined };

export const holdRegistration = async (playerId: string): Promise<boolean> => {
  if (typeof navigator === "undefined" || !("locks" in navigator)) return true;
  return new Promise((resolve) => {
    navigator.locks
      .request(`${REGISTRATION_KEY}.${playerId}`, { ifAvailable: true }, async (lock) => {
        resolve(lock !== null);
        if (lock === null) return;
        await new Promise<void>((release) => {
          heldRegistration.release = release;
        });
      })
      .catch(() => resolve(true));
  });
};

export const forgetRegistration = (): void => {
  heldRegistration.release();
  tabStorage()?.removeItem(REGISTRATION_KEY);
};
