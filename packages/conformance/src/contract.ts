import { Option, Predicate, Schema } from "effect";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { parse } from "yaml";
import { isJsonObject } from "./json.ts";

export const contractPath = (): string =>
  process.env["SONAR_CONTRACT_PATH"] ??
  resolve(import.meta.dirname, "../../../docs/spec/contract/openapi.yaml");

const decodeContract = Schema.decodeUnknownOption(Schema.JsonObject);

export const loadContract = (): Schema.JsonObject =>
  Option.getOrThrowWith(
    decodeContract(parse(readFileSync(contractPath(), "utf8"))),
    () => new Error("contract is not an object"),
  );

const isCalendarDate = ({
  year,
  month,
  day,
}: {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}): boolean => {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
};

const datePattern = /^(\d{4})-(\d{2})-(\d{2})$/;
const dateTimePattern =
  /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:[Zz]|([+-])(\d{2}):(\d{2}))$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isValidDate = (value: string): boolean => {
  const match = datePattern.exec(value);
  if (match === null) return false;
  return isCalendarDate({
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  });
};

const isValidDateTime = (value: string): boolean => {
  const match = dateTimePattern.exec(value);
  if (match === null) return false;
  if (
    !isCalendarDate({
      year: Number(match[1]),
      month: Number(match[2]),
      day: Number(match[3]),
    })
  )
    return false;
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (hour > 23 || minute > 59 || second > 60) return false;
  if (match[7] !== undefined) {
    const offsetHour = Number(match[8]);
    const offsetMinute = Number(match[9]);
    if (offsetHour > 23 || offsetMinute > 59) return false;
  }
  return true;
};

const isValidUri = (value: string): boolean => !/\s/.test(value) && URL.canParse(value);

const isValidUriReference = (value: string): boolean =>
  !/\s/.test(value) && URL.canParse(value, "http://sonar.invalid");

const ajv = new Ajv2020({ strict: false, allErrors: true, allowUnionTypes: true });
ajv.addFormat("date", isValidDate);
ajv.addFormat("date-time", isValidDateTime);
ajv.addFormat("uuid", uuidPattern);
ajv.addFormat("uri", isValidUri);
ajv.addFormat("uri-reference", isValidUriReference);
ajv.addFormat("binary", () => true);
const contract = loadContract();
ajv.addSchema(contract, "contract");

const operations = (): ReadonlyArray<{
  readonly operationId: string;
  readonly path: string;
  readonly method: string;
}> => {
  const paths = contract["paths"];
  if (!isJsonObject(paths)) return [];
  const found: Array<{ operationId: string; path: string; method: string }> = [];
  for (const [path, item] of Object.entries(paths)) {
    if (!isJsonObject(item)) continue;
    for (const [method, operation] of Object.entries(item)) {
      if (!isJsonObject(operation)) continue;
      const operationId = operation["operationId"];
      if (Predicate.isString(operationId)) found.push({ operationId, path, method });
    }
  }
  return found;
};

const unescapePointer = (segment: string): string =>
  segment.replace(/~1/g, "/").replace(/~0/g, "~");

const resolveRef = (
  ref: string,
): { readonly target: Schema.JsonObject; readonly pointer: string } | undefined => {
  if (!ref.startsWith("#/")) return undefined;
  const pointer = ref.slice(1);
  let current: Schema.Json | undefined = contract;
  for (const part of pointer.slice(1).split("/")) {
    if (!isJsonObject(current)) return undefined;
    current = current[unescapePointer(part)];
  }
  return isJsonObject(current) ? { target: current, pointer } : undefined;
};

const pointerOf = ({
  operationId,
  status,
  contentType,
}: {
  readonly operationId: string;
  readonly status: number;
  readonly contentType: string;
}): string | undefined => {
  const operation = operations().find((candidate) => candidate.operationId === operationId);
  if (operation === undefined) return undefined;
  const paths = contract["paths"];
  if (!isJsonObject(paths)) return undefined;
  const pathItem = paths[operation.path];
  if (!isJsonObject(pathItem)) return undefined;
  const responses = pathItem[operation.method];
  if (!isJsonObject(responses)) return undefined;
  const response = responses["responses"];
  if (!isJsonObject(response)) return undefined;
  const rawEntry = response[String(status)];
  if (!isJsonObject(rawEntry)) return undefined;
  const escape = (value: string): string => value.replace(/~/g, "~0").replace(/\//g, "~1");
  let entry: Schema.JsonObject = rawEntry;
  let basePointer = `/paths/${escape(operation.path)}/${operation.method}/responses/${status}`;
  if (Predicate.isString(rawEntry["$ref"])) {
    const resolved = resolveRef(rawEntry["$ref"]);
    if (resolved === undefined) return undefined;
    entry = resolved.target;
    basePointer = resolved.pointer;
  }
  const content = entry["content"];
  if (!isJsonObject(content)) return undefined;
  const json = content[contentType];
  if (!isJsonObject(json)) return undefined;
  const schema = json["schema"];
  if (!isJsonObject(schema)) return undefined;
  return `${basePointer}/content/${escape(contentType)}/schema`;
};

export type ValidationResult =
  | { readonly kind: "missing_schema"; readonly message: string }
  | { readonly kind: "valid" }
  | { readonly kind: "invalid"; readonly errors: ReadonlyArray<string> };

export interface ResponseExpectation {
  readonly operationId: string;
  readonly status: number;
  readonly contentType?: string | undefined;
}

export const validateResponse = (
  { operationId, status, contentType = "application/json" }: ResponseExpectation,
  body: unknown,
): ValidationResult => {
  const pointer = pointerOf({ operationId, status, contentType });
  if (pointer === undefined) {
    return {
      kind: "missing_schema",
      message: `No schema defined in OpenAPI for ${operationId} ${status} (${contentType})`,
    };
  }
  const decoded = Schema.decodeUnknownOption(Schema.Json)(body);
  if (Option.isNone(decoded)) return { kind: "invalid", errors: ["(root) is not JSON"] };
  const validate = ajv.compile({ $ref: `contract#${pointer}` });
  const valid = validate(decoded.value);
  if (valid) return { kind: "valid" };
  const issues: ReadonlyArray<{ instancePath?: string; message?: string }> = validate.errors ?? [];
  const errors = issues.map(
    (error) => `${error.instancePath ?? "(root)"} ${error.message ?? "invalid"}`,
  );
  return { kind: "invalid", errors };
};
