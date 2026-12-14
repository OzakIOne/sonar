import { Option, Predicate, Schema } from "effect";

const decodeJsonText = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

export const decodeJson = Schema.decodeUnknownSync(Schema.Json);

export const parseJsonText = (text: string): Schema.Json => Option.getOrNull(decodeJsonText(text));

export const isJsonObject = Schema.is(Schema.JsonObject);

export const asRecord = (value: Schema.Json | undefined): Schema.JsonObject =>
  isJsonObject(value) ? value : {};

export const asArray = (value: Schema.Json | undefined): Schema.JsonArray =>
  Array.isArray(value) ? value : [];

export const asString = (value: Schema.Json | undefined): string =>
  Predicate.isString(value) ? value : "";

export const assert: (condition: boolean, message: string) => asserts condition = (
  condition,
  message,
) => {
  if (!condition) throw new Error(message);
};

export const jsonText = (value: Schema.Json | undefined): string => {
  if (Array.isArray(value)) {
    return value.map((element) => (element === null ? "" : jsonText(element))).join(",");
  }
  if (isJsonObject(value)) return "[object Object]";
  return String(value);
};
