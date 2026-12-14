import { Predicate, type Schema } from "effect";

export type JsonInput = Schema.Json | undefined;

export type JsonRecord = Readonly<Record<string, Schema.Json>>;

const isJsonArray = (value: Schema.Json): value is Schema.JsonArray => Array.isArray(value);

export const asJsonObject = (value: JsonInput): JsonRecord | undefined =>
  value === undefined ||
  value === null ||
  isJsonArray(value) ||
  Predicate.isString(value) ||
  Predicate.isNumber(value) ||
  Predicate.isBoolean(value)
    ? undefined
    : value;

export const asJsonArray = (value: JsonInput): Schema.JsonArray =>
  value !== undefined && isJsonArray(value) ? value : [];
