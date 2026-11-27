import { fileURLToPath } from "node:url";

export const CONTRACT_VERSION = "1.0.0";
export const CONTRACT_PATH = "docs/spec/contract/openapi.yaml";
export const SCHEMA_PATH = fileURLToPath(new URL("../db/schema.sql", import.meta.url));
