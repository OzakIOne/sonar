import type { StreamripConfig } from "./types.ts";

const mask = "***";

const redactQobuz = (credentials: NonNullable<StreamripConfig["qobuz"]>) => ({
  ...credentials,
  passwordOrToken: mask,
  secrets: credentials.secrets.map(() => mask),
});

const redactTidal = (credentials: NonNullable<StreamripConfig["tidal"]>) => ({
  ...credentials,
  accessToken: mask,
  refreshToken: mask,
});

const redactDeezer = (credentials: NonNullable<StreamripConfig["deezer"]>) => ({
  ...credentials,
  arl: credentials.arl.length === 0 ? "" : mask,
});

const redactSoundcloud = (credentials: NonNullable<StreamripConfig["soundcloud"]>) => ({
  ...credentials,
  clientId: mask,
});

export const redactConfig = (config: StreamripConfig) => ({
  ...config,
  qobuz: config.qobuz === undefined ? null : redactQobuz(config.qobuz),
  tidal: config.tidal === undefined ? null : redactTidal(config.tidal),
  deezer: config.deezer === undefined ? null : redactDeezer(config.deezer),
  soundcloud: config.soundcloud === undefined ? null : redactSoundcloud(config.soundcloud),
});
