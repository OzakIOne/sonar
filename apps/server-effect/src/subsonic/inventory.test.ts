import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import {
  emptySubsonicMethods,
  publicSubsonicMethods,
  refusedSubsonicMethods,
  subsonicMethods,
} from "./methods.ts";

interface InventoryRow {
  readonly method: string;
  readonly kind: "implemented" | "empty" | "refused";
  readonly refusedCode: number | null;
}

const parseInventory = (): ReadonlyArray<InventoryRow> => {
  const path = resolve(import.meta.dirname, "../../../../docs/spec/contract/subsonic.md");
  const text = readFileSync(path, "utf8");
  const start = text.indexOf("## Inventaire des méthodes");
  const end = text.indexOf("### Extensions annoncées", start);
  const section = text.slice(start, end);
  const rows: Array<InventoryRow> = [];
  for (const line of section.split("\n")) {
    const match = /^\| `([a-zA-Z0-9]+)` \| ([^|]+) \|/.exec(line);
    if (match === null) continue;
    const method = match[1] ?? "";
    const status = (match[2] ?? "").trim();
    if (status === "implémentée") {
      rows.push({ method, kind: "implemented", refusedCode: null });
    } else if (status === "vide") {
      rows.push({ method, kind: "empty", refusedCode: null });
    } else {
      const refused = /^refusée \((\d+)\)$/.exec(status);
      if (refused === null) throw new Error(`Unexpected inventory status for ${method}: ${status}`);
      rows.push({ method, kind: "refused", refusedCode: Number(refused[1]) });
    }
  }
  return rows;
};

const PENDING_NEXT_TICKETS = new Set([
  "getNowPlaying",
  "getStarred",
  "setRating",
  "getShares",
  "createShare",
  "updateShare",
  "deleteShare",
  "getInternetRadioStations",
  "createInternetRadioStation",
  "updateInternetRadioStation",
  "deleteInternetRadioStation",
  "getUsers",
  "createUser",
  "updateUser",
  "deleteUser",
  "changePassword",
  "getBookmarks",
  "createBookmark",
  "deleteBookmark",
  "getPlayQueue",
  "savePlayQueue",
  "getPlayQueueByIndex",
  "savePlayQueueByIndex",
  "getScanStatus",
  "startScan",
]);

describe("Subsonic contract inventory", () => {
  test("every served, empty, and refused method matches docs/spec/contract/subsonic.md", () => {
    const rows = parseInventory();
    expect(rows.length).toBe(87);
    const implemented = new Set([
      ...Object.keys(publicSubsonicMethods),
      ...Object.keys(subsonicMethods),
    ]);
    const empty = new Set(Object.keys(emptySubsonicMethods));
    const refused = new Set(Object.keys(refusedSubsonicMethods));
    const inventoryNames = new Set(rows.map((row) => row.method));

    for (const name of [...implemented, ...empty, ...refused]) {
      expect(inventoryNames.has(name), `Undocumented method: ${name}`).toBe(true);
    }

    for (const row of rows) {
      if (row.kind === "empty") {
        expect(empty.has(row.method), `Missing empty method: ${row.method}`).toBe(true);
      } else if (row.kind === "refused") {
        const entry = refusedSubsonicMethods[row.method];
        expect(entry, `Missing refused method: ${row.method}`).toBeDefined();
        expect(entry?.code).toBe(row.refusedCode);
      } else if (!PENDING_NEXT_TICKETS.has(row.method)) {
        expect(implemented.has(row.method), `Missing implemented method: ${row.method}`).toBe(true);
      }
    }
  });
});
