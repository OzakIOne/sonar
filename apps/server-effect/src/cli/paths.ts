import { join, resolve } from "node:path";

export interface CliPaths {
  readonly dataDirectory: string;
  readonly dbPath: string;
}

export const resolveCliPaths = (): CliPaths => {
  const dataDirectory = resolve(process.env["SONAR_DATA_DIR"] ?? "./data");
  const dbPath = resolve(process.env["SONAR_DB_PATH"] ?? join(dataDirectory, "sonar.db"));
  return { dataDirectory, dbPath };
};
