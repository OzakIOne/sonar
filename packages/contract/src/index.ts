import { fileURLToPath } from "node:url";

export const SCHEMA_PATH = fileURLToPath(new URL("../db/schema.sql", import.meta.url));
