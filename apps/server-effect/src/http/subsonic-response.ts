import { Predicate } from "effect";
import { HttpServerResponse } from "effect/http";
import type {
  SubsonicError,
  SubsonicObject,
  SubsonicParams,
  SubsonicScalar,
  SubsonicValue,
} from "../subsonic/model.ts";

const SUBSONIC_API_VERSION = "1.16.1";

type SubsonicFormat = "xml" | "json" | "jsonp";

export const subsonicFormatOf = (params: SubsonicParams): SubsonicFormat => {
  const requested = params.first("f");
  if (requested === "json") return "json";
  if (requested === "jsonp") return "jsonp";
  return "xml";
};

const isXmlCharacter = (character: string): boolean => {
  const code = character.codePointAt(0) ?? 0;
  if (code === 0x9 || code === 0xa || code === 0xd) return true;
  return code >= 0x20 && code !== 0xfffe && code !== 0xffff;
};

const escapeXml = (value: SubsonicScalar): string =>
  Array.from(String(value))
    .filter(isXmlCharacter)
    .join("")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

const isScalar = (value: SubsonicValue): value is SubsonicScalar =>
  Predicate.isString(value) || Predicate.isNumber(value) || Predicate.isBoolean(value);

const isList = (
  value: SubsonicValue,
): value is ReadonlyArray<SubsonicObject> | ReadonlyArray<SubsonicScalar> => Array.isArray(value);

const renderElement = (input: {
  readonly name: string;
  readonly node: SubsonicObject;
  readonly extraAttributes?: string;
}): string => {
  const name = input.name;
  let attributes = input.extraAttributes ?? "";
  let text = "";
  const children: Array<string> = [];
  for (const [key, value] of Object.entries(input.node)) {
    if (value === undefined) continue;
    if (isScalar(value)) {
      if (key === "value") text = escapeXml(value);
      else attributes += ` ${key}="${escapeXml(value)}"`;
    } else if (isList(value)) {
      for (const item of value) {
        children.push(
          isScalar(item)
            ? `<${key}>${escapeXml(item)}</${key}>`
            : renderElement({ name: key, node: item }),
        );
      }
    } else {
      children.push(renderElement({ name: key, node: value }));
    }
  }
  if (text.length === 0 && children.length === 0) return `<${name}${attributes}/>`;
  return `<${name}${attributes}>${text}${children.join("")}</${name}>`;
};

const envelopeOf = (input: {
  readonly serverVersion: string;
  readonly status: "ok" | "failed";
  readonly body: SubsonicObject;
}): SubsonicObject => ({
  status: input.status,
  version: SUBSONIC_API_VERSION,
  type: "sonar",
  serverVersion: input.serverVersion,
  openSubsonic: true,
  ...input.body,
});

const render = (input: {
  readonly format: SubsonicFormat;
  readonly envelope: SubsonicObject;
}): HttpServerResponse.HttpServerResponse => {
  const headers = { "cache-control": "private, no-store" };
  if (input.format === "xml") {
    return HttpServerResponse.text(
      `<?xml version="1.0" encoding="UTF-8"?>${renderElement({
        name: "subsonic-response",
        node: input.envelope,
        extraAttributes: ' xmlns="http://subsonic.org/restapi"',
      })}`,
      { contentType: "application/xml; charset=utf-8", headers },
    );
  }
  return HttpServerResponse.jsonUnsafe({ "subsonic-response": input.envelope }, { headers });
};

export const subsonicOk = (input: {
  readonly format: SubsonicFormat;
  readonly serverVersion: string;
  readonly body: SubsonicObject;
}): HttpServerResponse.HttpServerResponse =>
  render({
    format: input.format,
    envelope: envelopeOf({ serverVersion: input.serverVersion, status: "ok", body: input.body }),
  });

export const subsonicFailure = (input: {
  readonly format: SubsonicFormat;
  readonly serverVersion: string;
  readonly error: Pick<SubsonicError, "code" | "message">;
}): HttpServerResponse.HttpServerResponse =>
  render({
    format: input.format,
    envelope: envelopeOf({
      serverVersion: input.serverVersion,
      status: "failed",
      body: { error: { code: input.error.code, message: input.error.message } },
    }),
  });
