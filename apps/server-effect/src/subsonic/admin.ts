import { Clock, Effect, Option } from "effect";
import type { HttpServerRequest } from "effect/http";
import type { ServerConfigShape } from "../auth/server-config.ts";
import { createMember, deleteMember, listAccounts, updateMember } from "../auth/members.ts";
import { launchLibraryScan } from "../background/scan-jobs.ts";
import { libraryStats } from "../library/read.ts";
import * as jobs from "../repositories/jobs.ts";
import * as playlists from "../repositories/playlists.ts";
import type { SecurityActor } from "../repositories/security-events.ts";
import * as shares from "../repositories/shares.ts";
import * as state from "../repositories/subsonic-state.ts";
import * as repository from "../repositories/subsonic.ts";
import * as users from "../repositories/users.ts";
import { toSubsonicUser } from "./annotation.ts";
import { loadChildren } from "./browse.ts";
import {
  notAuthorized,
  notFound,
  requiredParam,
  subsonicError,
  SubsonicErrorCode,
  type SubsonicParams,
} from "./model.ts";

interface AdminContext {
  readonly params: SubsonicParams;
  readonly user: users.UserRow;
  readonly config: ServerConfigShape;
  readonly request: HttpServerRequest.HttpServerRequest;
}

const sessionActor = (context: AdminContext): SecurityActor => ({
  kind: "session",
  tokenId: null,
  name: null,
  address: Option.getOrNull(context.request.remoteAddress),
});

const HEX_PATTERN = /^(?:[0-9a-f]{2})+$/i;
const SAFE_HOST_RE = /^[A-Za-z0-9.-]+(?::\d{1,5})?$/;
const MAX_SHARE_DAYS_MS = 365 * 86_400_000;
const MAX_DESCRIPTION_LENGTH = 500;
const MAX_RADIO_NAME_LENGTH = 200;
const MAX_RADIO_URL_LENGTH = 2048;

const requireOwner = (user: users.UserRow) =>
  user.role === "owner" ? Effect.void : notAuthorized("Only the owner can perform this operation");

const decodeSubsonicPassword = (raw: string) => {
  if (!raw.startsWith("enc:")) return Effect.succeed(raw);
  const hex = raw.slice(4);
  if (!HEX_PATTERN.test(hex)) {
    return subsonicError(SubsonicErrorCode.generic, "Invalid hex-encoded password");
  }
  return Effect.succeed(Buffer.from(hex, "hex").toString("utf8"));
};

const canonicalOriginOf = (input: {
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly trustForwarded: boolean;
}): string => {
  const rawProto = input.trustForwarded
    ? (input.headers["x-forwarded-proto"] ?? "").split(",")[0]?.trim().toLowerCase()
    : undefined;
  const proto = rawProto === "https" ? "https" : "http";
  const forwardedHost = input.trustForwarded
    ? ((input.headers["x-forwarded-host"] ?? "").split(",")[0]?.trim() ?? "")
    : "";
  const directHost = (input.headers["host"] ?? "").trim();
  const host = SAFE_HOST_RE.test(forwardedHost)
    ? forwardedHost
    : SAFE_HOST_RE.test(directHost)
      ? directHost
      : "sonar.local";
  return `${proto}://${host}`;
};

const parseShareExpires = (raw: string | undefined) =>
  Effect.gen(function* () {
    if (raw === undefined || raw.length === 0) return undefined;
    if (raw === "0") return null;
    const millis = Number(raw);
    const now = yield* Clock.currentTimeMillis;
    if (!Number.isInteger(millis) || millis <= now || millis > now + MAX_SHARE_DAYS_MS) {
      return yield* subsonicError(
        SubsonicErrorCode.generic,
        "Share expiration must be in the future and at most 365 days ahead",
      );
    }
    return new Date(millis).toISOString();
  });

const parseShareDescription = (raw: string | undefined) =>
  Effect.gen(function* () {
    if (raw === undefined) return undefined;
    if (raw.length > MAX_DESCRIPTION_LENGTH) {
      return yield* subsonicError(
        SubsonicErrorCode.generic,
        `Share description cannot exceed ${MAX_DESCRIPTION_LENGTH} characters`,
      );
    }
    return raw.length === 0 ? null : raw;
  });

const shareTrackIds = (input: {
  readonly share: shares.SubsonicShareRow;
  readonly userId: string;
}) =>
  Effect.gen(function* () {
    if (input.share.targetType === "track") return [input.share.targetId];
    if (input.share.targetType === "album") {
      return yield* repository.trackIdsForAlbum(input.share.targetId);
    }
    const resolved = yield* playlists.getResolved(input.userId, input.share.targetId);
    return Option.isNone(resolved) ? [] : resolved.value.items.map((item) => item.trackId);
  });

const formatShare = (input: {
  readonly share: shares.SubsonicShareRow;
  readonly user: users.UserRow;
  readonly origin: string;
}) =>
  Effect.gen(function* () {
    const trackIds = yield* shareTrackIds({ share: input.share, userId: input.user.id });
    const entry = yield* loadChildren({ trackIds, userId: input.user.id });
    return {
      id: input.share.id,
      url: `${input.origin}/share/${encodeURIComponent(input.share.token)}`,
      description: input.share.description ?? undefined,
      username: input.user.username,
      created: input.share.createdAt,
      expires: input.share.expiresAt ?? undefined,
      visitCount: 0,
      entry,
    };
  });

export const getShares = Effect.fn("Subsonic.getShares")(function* (context: AdminContext) {
  const origin = canonicalOriginOf({
    headers: context.request.headers,
    trustForwarded: context.config.trustedProxies.length > 0,
  });
  const rows = yield* shares.listShareLinksWithDescription(context.user.id);
  const formatted = yield* Effect.forEach(rows, (share) =>
    formatShare({ share, user: context.user, origin }),
  );
  return { shares: { share: formatted } };
});

const resolveShareTarget = (input: { readonly id: string; readonly userId: string }) =>
  Effect.gen(function* () {
    if ((yield* repository.existingTrackIds([input.id])).has(input.id)) {
      return "track" satisfies shares.ShareTargetType;
    }
    if ((yield* state.existingAlbumIds([input.id])).has(input.id)) {
      return "album" satisfies shares.ShareTargetType;
    }
    const playlist = yield* playlists.playlistById(input.userId, input.id);
    if (Option.isSome(playlist)) return "playlist" satisfies shares.ShareTargetType;
    return yield* notFound("Share target");
  });

export const createShare = Effect.fn("Subsonic.createShare")(function* (context: AdminContext) {
  const ids = context.params.all("id");
  if (ids.length === 0) yield* requiredParam(context.params, "id");
  if (ids.length > 1) {
    return yield* subsonicError(SubsonicErrorCode.generic, "Only one id is supported per share");
  }
  const targetId = ids[0] ?? "";
  const description = yield* parseShareDescription(context.params.first("description"));
  const expiresAt = yield* parseShareExpires(context.params.first("expires"));
  const targetType = yield* resolveShareTarget({ id: targetId, userId: context.user.id });
  const created = yield* shares.createShareLinkWithDescription({
    userId: context.user.id,
    targetType,
    targetId,
    expiresAt: expiresAt ?? null,
    description: description ?? null,
  });
  if (created === null) return yield* notFound("Share target");
  const formatted = yield* formatShare({
    share: created,
    user: context.user,
    origin: canonicalOriginOf({
      headers: context.request.headers,
      trustForwarded: context.config.trustedProxies.length > 0,
    }),
  });
  return { shares: { share: [formatted] } };
});

export const updateShare = Effect.fn("Subsonic.updateShare")(function* (context: AdminContext) {
  const shareId = yield* requiredParam(context.params, "id");
  const description = yield* parseShareDescription(context.params.first("description"));
  const expiresAt = yield* parseShareExpires(context.params.first("expires"));
  const updated = yield* shares.updateShareLink({
    userId: context.user.id,
    shareId,
    description,
    expiresAt,
  });
  if (!updated) return yield* notFound("Share");
  return {};
});

export const deleteShare = Effect.fn("Subsonic.deleteShare")(function* (context: AdminContext) {
  const shareId = yield* requiredParam(context.params, "id");
  const deleted = yield* shares.deleteShareLink({ userId: context.user.id, shareId });
  if (!deleted) return yield* notFound("Share");
  return {};
});

const hasControlChar = (value: string): boolean =>
  Array.from(value).some((char) => {
    const code = char.codePointAt(0) ?? 0;
    return code <= 0x1f || code === 0x7f;
  });

const validateRadioUrl = (raw: string, field: string) =>
  Effect.gen(function* () {
    const trimmed = raw.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_RADIO_URL_LENGTH || hasControlChar(trimmed)) {
      return yield* subsonicError(SubsonicErrorCode.generic, `Invalid ${field}`);
    }
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return yield* subsonicError(SubsonicErrorCode.generic, `Invalid ${field}`);
    }
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.username.length > 0 ||
      parsed.password.length > 0 ||
      parsed.hostname.length === 0
    ) {
      return yield* subsonicError(
        SubsonicErrorCode.generic,
        `${field} must be an http or https URL without credentials`,
      );
    }
    return parsed.href;
  });

const validateRadioPayload = (params: SubsonicParams) =>
  Effect.gen(function* () {
    const rawStreamUrl = yield* requiredParam(params, "streamUrl");
    const rawName = yield* requiredParam(params, "name");
    const name = rawName.trim();
    if (name.length === 0 || name.length > MAX_RADIO_NAME_LENGTH) {
      return yield* subsonicError(
        SubsonicErrorCode.generic,
        `Radio station name must be between 1 and ${MAX_RADIO_NAME_LENGTH} characters`,
      );
    }
    const streamUrl = yield* validateRadioUrl(rawStreamUrl, "streamUrl");
    const rawHomepage = params.first("homepageUrl") ?? params.first("homePageUrl");
    const homepageUrl =
      rawHomepage === undefined || rawHomepage.trim().length === 0
        ? null
        : yield* validateRadioUrl(rawHomepage, "homepageUrl");
    return { name, streamUrl, homepageUrl };
  });

export const getInternetRadioStations = Effect.fn("Subsonic.getInternetRadioStations")(
  function* () {
    const rows = yield* state.listRadioStations();
    return {
      internetRadioStations: {
        internetRadioStation: rows.map((station) => ({
          id: station.id,
          name: station.name,
          streamUrl: station.stream_url,
          homePageUrl: station.homepage_url ?? undefined,
        })),
      },
    };
  },
);

export const createInternetRadioStation = Effect.fn("Subsonic.createInternetRadioStation")(
  function* (context: AdminContext) {
    yield* requireOwner(context.user);
    const payload = yield* validateRadioPayload(context.params);
    yield* state.createRadioStation(payload);
    return {};
  },
);

export const updateInternetRadioStation = Effect.fn("Subsonic.updateInternetRadioStation")(
  function* (context: AdminContext) {
    yield* requireOwner(context.user);
    const id = yield* requiredParam(context.params, "id");
    const payload = yield* validateRadioPayload(context.params);
    const updated = yield* state.updateRadioStation({ id, ...payload });
    if (!updated) return yield* notFound("Internet radio station");
    return {};
  },
);

export const deleteInternetRadioStation = Effect.fn("Subsonic.deleteInternetRadioStation")(
  function* (context: AdminContext) {
    yield* requireOwner(context.user);
    const id = yield* requiredParam(context.params, "id");
    const deleted = yield* state.deleteRadioStation(id);
    if (!deleted) return yield* notFound("Internet radio station");
    return {};
  },
);

export const getUsers = Effect.fn("Subsonic.getUsers")(function* (context: AdminContext) {
  yield* requireOwner(context.user);
  const listed = yield* listAccounts({ limit: 1000, offset: 0 });
  return {
    users: {
      user: listed.items.map((account) =>
        toSubsonicUser({ username: account.username, role: account.role }),
      ),
    },
  };
});

export const createUser = Effect.fn("Subsonic.createUser")(function* (context: AdminContext) {
  yield* requireOwner(context.user);
  const username = yield* requiredParam(context.params, "username");
  const rawPassword = yield* requiredParam(context.params, "password");
  if (context.params.first("adminRole") === "true") {
    return yield* subsonicError(
      SubsonicErrorCode.generic,
      "Creating an admin account is not supported",
    );
  }
  const password = yield* decodeSubsonicPassword(rawPassword);
  yield* createMember({
    ownerId: context.user.id,
    actor: sessionActor(context),
    username,
    password,
    displayName: undefined,
  });
  return {};
});

const requireManagedMemberByUsername = (username: string) =>
  Effect.gen(function* () {
    const found = yield* users.findUserByUsername(username);
    if (Option.isNone(found)) return yield* notFound("User");
    if (found.value.role !== "member") {
      return yield* notAuthorized("The owner account cannot be modified via Subsonic");
    }
    return found.value;
  });

export const updateUser = Effect.fn("Subsonic.updateUser")(function* (context: AdminContext) {
  yield* requireOwner(context.user);
  const username = yield* requiredParam(context.params, "username");
  if (context.params.first("adminRole") === "true") {
    return yield* subsonicError(
      SubsonicErrorCode.generic,
      "Promoting a member to admin is not supported",
    );
  }
  const target = yield* requireManagedMemberByUsername(username);
  const rawPassword = context.params.first("password");
  if (rawPassword === undefined || rawPassword.length === 0) return {};
  const password = yield* decodeSubsonicPassword(rawPassword);
  yield* updateMember({
    ownerId: context.user.id,
    actor: sessionActor(context),
    userId: target.id,
    displayName: undefined,
    password,
  });
  return {};
});

export const deleteUser = Effect.fn("Subsonic.deleteUser")(function* (context: AdminContext) {
  yield* requireOwner(context.user);
  const username = yield* requiredParam(context.params, "username");
  const target = yield* requireManagedMemberByUsername(username);
  yield* deleteMember({
    ownerId: context.user.id,
    actor: sessionActor(context),
    userId: target.id,
  });
  return {};
});

export const changePassword = Effect.fn("Subsonic.changePassword")(function* (
  context: AdminContext,
) {
  yield* requireOwner(context.user);
  const username = yield* requiredParam(context.params, "username");
  const rawPassword = yield* requiredParam(context.params, "password");
  const target = yield* requireManagedMemberByUsername(username);
  const password = yield* decodeSubsonicPassword(rawPassword);
  yield* updateMember({
    ownerId: context.user.id,
    actor: sessionActor(context),
    userId: target.id,
    displayName: undefined,
    password,
  });
  return {};
});

const scanStatusPayload = (userId: string) =>
  Effect.gen(function* () {
    const running = yield* jobs.findRunningScan;
    const stats = yield* libraryStats(userId);
    return {
      scanStatus: {
        scanning: Option.isSome(running),
        count: stats.tracks,
        folderCount: 1,
        lastScan: stats.lastScanAt ?? undefined,
      },
    };
  });

export const getScanStatus = Effect.fn("Subsonic.getScanStatus")(function* (context: AdminContext) {
  return yield* scanStatusPayload(context.user.id);
});

export const startScan = Effect.fn("Subsonic.startScan")(function* (context: AdminContext) {
  yield* requireOwner(context.user);
  const launched = yield* launchLibraryScan({ full: context.params.first("fullScan") === "true" });
  if (Option.isNone(launched)) {
    return yield* scanStatusPayload(context.user.id);
  }
  const stats = yield* libraryStats(context.user.id);
  return {
    scanStatus: {
      scanning: true,
      count: stats.tracks,
      folderCount: 1,
      lastScan: stats.lastScanAt ?? undefined,
    },
  };
});
