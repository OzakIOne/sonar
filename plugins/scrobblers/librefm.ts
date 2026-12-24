import { createHash } from "node:crypto";
import type {
  PluginScrobbler,
  PluginScrobblerContext,
} from "../../packages/contract/src/plugin.ts";
import { isRecord, isSuccess, send, unixSeconds } from "./http.ts";

const DEFAULT_ADDRESS = "https://libre.fm";
const AUTHENTICATION_FAILED = 4;

const md5 = (value: string): string => createHash("md5").update(value).digest("hex");

const API_KEY = md5("sonar");
const SHARED_SECRET = md5("sonar-shared-secret");

const call = (input: {
  readonly params: Readonly<Record<string, string>>;
  readonly context: PluginScrobblerContext;
}) => {
  const params: Record<string, string> = { ...input.params, api_key: API_KEY };
  const signed = Object.keys(params)
    .sort()
    .map((key) => `${key}${params[key] ?? ""}`)
    .join("");
  return send({
    url: `${input.context.address ?? DEFAULT_ADDRESS}/2.0/`,
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      ...params,
      api_sig: md5(`${signed}${SHARED_SECRET}`),
      format: "json",
    }).toString(),
    context: input.context,
  });
};

export const librefmScrobbler: PluginScrobbler = {
  connect: async (fields, context) => {
    const username = (fields.username ?? "").toLowerCase();
    const { status, body } = await call({
      params: {
        method: "auth.getMobileSession",
        username,
        authToken: md5(`${username}${md5(fields.password ?? "")}`),
      },
      context,
    });
    if (body["error"] === AUTHENTICATION_FAILED) return { status: "refused" };
    const session = body["session"];
    if (!isSuccess(status) || !isRecord(session) || typeof session["key"] !== "string") {
      throw new Error(`unexpected session answer (${status})`);
    }
    return {
      status: "connected",
      username: typeof session["name"] === "string" ? session["name"] : username,
      credentials: { sessionKey: session["key"] },
    };
  },
  submit: async ({ credentials, scrobble }, context) => {
    const { status, body } = await call({
      params: {
        method: "track.scrobble",
        artist: scrobble.artist,
        track: scrobble.title,
        timestamp: String(unixSeconds(scrobble.playedAt)),
        duration: String(Math.round(scrobble.durationMs / 1000)),
        sk: credentials["sessionKey"] ?? "",
        ...(scrobble.album === null ? {} : { album: scrobble.album }),
        ...(scrobble.recordingMbid === null ? {} : { mbid: scrobble.recordingMbid }),
      },
      context,
    });
    const accepted = Object.keys(body).length > 0 && body["error"] === undefined;
    if (isSuccess(status) && accepted) return;
    throw new Error(`track.scrobble answered ${status}: ${JSON.stringify(body["error"] ?? null)}`);
  },
};
