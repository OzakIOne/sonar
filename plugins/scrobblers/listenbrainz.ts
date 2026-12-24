import type {
  PluginScrobble,
  PluginScrobbler,
  PluginScrobblerContext,
} from "../../packages/contract/src/plugin.ts";
import { isSuccess, send, unixSeconds } from "./http.ts";

interface ListenbrainzService {
  readonly defaultAddress?: string;
  readonly path: string;
  readonly duration: "seconds" | "milliseconds";
  readonly duplicateStatus?: number;
}

const apiRoot = (service: ListenbrainzService, context: PluginScrobblerContext): string => {
  const address = context.address ?? service.defaultAddress;
  if (address === undefined) throw new Error("address is missing");
  const base = address.replace(/\/+$/u, "").replace(/\/1$/u, "");
  return base.endsWith(service.path) ? base : `${base}${service.path}`;
};

const listenOf = (scrobble: PluginScrobble, service: ListenbrainzService, version: string) => ({
  listened_at: unixSeconds(scrobble.playedAt),
  track_metadata: {
    artist_name: scrobble.artist,
    track_name: scrobble.title,
    release_name: scrobble.album ?? undefined,
    additional_info: {
      submission_client: "Sonar",
      submission_client_version: version,
      ...(service.duration === "seconds"
        ? { duration: Math.round(scrobble.durationMs / 1000) }
        : { duration_ms: scrobble.durationMs }),
      recording_mbid: scrobble.recordingMbid ?? undefined,
      release_mbid: scrobble.releaseMbid ?? undefined,
      artist_mbids: scrobble.artistMbids.length === 0 ? undefined : scrobble.artistMbids,
    },
  },
});

export const listenbrainzScrobbler = (service: ListenbrainzService): PluginScrobbler => ({
  connect: async (fields, context) => {
    const token = fields.token ?? "";
    const { status, body } = await send({
      url: `${apiRoot(service, context)}/1/validate-token`,
      method: "GET",
      headers: { authorization: `Token ${token}` },
      context,
    });
    if (status === 401 || status === 403 || body["valid"] === false) return { status: "refused" };
    if (!isSuccess(status) || body["valid"] !== true) {
      throw new Error(`unexpected validate-token answer (${status})`);
    }
    const username = body["user_name"];
    return {
      status: "connected",
      username: typeof username === "string" && username !== "" ? username : null,
      credentials: { token },
    };
  },
  submit: async ({ credentials, scrobble }, context) => {
    const { status, isPage, body } = await send({
      url: `${apiRoot(service, context)}/1/submit-listens`,
      method: "POST",
      headers: {
        authorization: `Token ${credentials["token"] ?? ""}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        listen_type: "single",
        payload: [listenOf(scrobble, service, context.version)],
      }),
      context,
    });
    if (status === service.duplicateStatus) return;
    const rejected = isPage || Boolean(body["error"]) || body["status"] === "error";
    if (isSuccess(status) && !rejected) return;
    throw new Error(`submit-listens answered ${status}`);
  },
});
