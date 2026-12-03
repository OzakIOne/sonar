import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { parse } from "yaml";

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const contractPath = (): string =>
  process.env["SONAR_CONTRACT_PATH"] ??
  resolve(import.meta.dirname, "../../../docs/spec/contract/openapi.yaml");

export const loadContract = (): JsonObject => {
  const parsed: unknown = parse(readFileSync(contractPath(), "utf8"));
  if (!isObject(parsed)) throw new Error("contract is not an object");
  return parsed;
};

const ajv = new Ajv2020({ strict: false, allErrors: true, allowUnionTypes: true });
const contract = loadContract();
ajv.addSchema(contract, "contract");

const operations = (): ReadonlyArray<{
  readonly operationId: string;
  readonly path: string;
  readonly method: string;
}> => {
  const paths = contract["paths"];
  if (!isObject(paths)) return [];
  const found: Array<{ operationId: string; path: string; method: string }> = [];
  for (const [path, item] of Object.entries(paths)) {
    if (!isObject(item)) continue;
    for (const [method, operation] of Object.entries(item)) {
      if (!isObject(operation)) continue;
      const operationId = operation["operationId"];
      if (typeof operationId === "string") found.push({ operationId, path, method });
    }
  }
  return found;
};

const pointerOf = (
  operationId: string,
  status: number,
  contentType: string,
): string | undefined => {
  const operation = operations().find((candidate) => candidate.operationId === operationId);
  if (operation === undefined) return undefined;
  const paths = contract["paths"];
  if (!isObject(paths)) return undefined;
  const pathItem = paths[operation.path];
  if (!isObject(pathItem)) return undefined;
  const responses = pathItem[operation.method];
  if (!isObject(responses)) return undefined;
  const response = responses["responses"];
  if (!isObject(response)) return undefined;
  const entry = response[String(status)];
  if (!isObject(entry)) return undefined;
  const content = entry["content"];
  if (!isObject(content)) return undefined;
  const json = content[contentType];
  if (!isObject(json)) return undefined;
  const schema = json["schema"];
  if (!isObject(schema)) return undefined;
  const escape = (value: string): string => value.replace(/~/g, "~0").replace(/\//g, "~1");
  return `/paths/${escape(operation.path)}/${operation.method}/responses/${status}/content/${escape(contentType)}/schema`;
};

export type ValidationResult =
  | { readonly kind: "missing_schema"; readonly message: string }
  | { readonly kind: "valid" }
  | { readonly kind: "invalid"; readonly errors: ReadonlyArray<string> };

export const validateResponse = (
  operationId: string,
  status: number,
  body: unknown,
  contentType = "application/json",
): ValidationResult => {
  const pointer = pointerOf(operationId, status, contentType);
  if (pointer === undefined) {
    return {
      kind: "missing_schema",
      message: `No schema defined in OpenAPI for ${operationId} ${status} (${contentType})`,
    };
  }
  const validate = ajv.compile({ $ref: `contract#${pointer}` });
  const valid = validate(body);
  if (valid) return { kind: "valid" };
  const issues: ReadonlyArray<{ instancePath?: string; message?: string }> = validate.errors ?? [];
  const errors = issues.map(
    (error) => `${error.instancePath ?? "(root)"} ${error.message ?? "invalid"}`,
  );
  return { kind: "invalid", errors };
};
