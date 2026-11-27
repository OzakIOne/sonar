import { existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface BackupResult {
  readonly source: string;
  readonly destination: string;
  readonly bytes: number;
  readonly integrity: string;
}

export const backupDatabase = (input: {
  readonly source: string;
  readonly destination: string;
}): BackupResult => {
  if (!existsSync(input.source)) {
    throw new Error(`database not found: ${input.source}`);
  }
  if (existsSync(input.destination)) {
    throw new Error(`refusing to overwrite existing backup: ${input.destination}`);
  }
  mkdirSync(dirname(input.destination), { recursive: true });

  const database = new DatabaseSync(input.source);
  try {
    database.exec(`VACUUM INTO '${input.destination.replace(/'/g, "''")}'`);
  } finally {
    database.close();
  }

  const copy = new DatabaseSync(input.destination, { readOnly: true });
  try {
    const row = copy.prepare("PRAGMA integrity_check").get();
    const integrity = row === undefined ? "unknown" : String(Object.values(row)[0] ?? "unknown");
    if (integrity !== "ok") {
      throw new Error(`backup integrity check failed: ${integrity}`);
    }
    return {
      source: input.source,
      destination: input.destination,
      bytes: statSync(input.destination).size,
      integrity,
    };
  } finally {
    copy.close();
  }
};

if (import.meta.main) {
  const dataDirectory = resolve(process.env["SONAR_DATA_DIR"] ?? "./data");
  const source = resolve(process.env["SONAR_DB_PATH"] ?? join(dataDirectory, "sonar.db"));
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const destination = process.argv[2] ?? join(dataDirectory, "backups", `sonar-${timestamp}.db`);
  const result = backupDatabase({ source, destination });
  process.stdout.write(
    `backup ok: ${result.destination} (${result.bytes} bytes, integrity=${result.integrity})\n`,
  );
}
