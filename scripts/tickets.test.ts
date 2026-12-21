import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ticketsDir = resolve(dirname(fileURLToPath(import.meta.url)), "../docs/tickets");
const featuresDir = resolve(dirname(fileURLToPath(import.meta.url)), "../docs/spec/features");
const statusLine = /^Statut : \S/mu;
const ticketPrefix = /^(S\d+-\d+)-/;
const citedCommit = /\b([0-9a-f]{8})\b/g;

interface Ticket {
  readonly prefix: string;
  readonly file: string;
}

const readTickets = (): ReadonlyArray<Ticket> => {
  const tickets: Array<Ticket> = [];
  for (const file of readdirSync(ticketsDir)) {
    const match = ticketPrefix.exec(file);
    if (match === null || match[1] === undefined) continue;
    tickets.push({ prefix: match[1], file });
  }
  return tickets;
};

const titleOf = (file: string): string =>
  readFileSync(join(ticketsDir, file), "utf8").split("\n")[0] ?? "";

const hasCommit = (args: ReadonlyArray<string>): boolean => {
  try {
    execFileSync("git", [...args], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

const gitOutput = (args: ReadonlyArray<string>): string | null => {
  try {
    return execFileSync("git", [...args], { encoding: "utf8" }).trim();
  } catch {
    return null;
  }
};

const shallowMarker = (): string | null => gitOutput(["rev-parse", "--is-shallow-repository"]);

const reachableFromHead = (hash: string): boolean =>
  hasCommit(["merge-base", "--is-ancestor", hash, "HEAD"]);

const statusLineOf = (file: string): string =>
  readFileSync(join(ticketsDir, file), "utf8")
    .split("\n")
    .find((line) => line.startsWith("Statut")) ?? "";

const citedHashesOf = (file: string): ReadonlyArray<string> =>
  [...statusLineOf(file).matchAll(citedCommit)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  );

describe("tickets", () => {
  const repository = shallowMarker();

  it("donne un numéro unique à chaque ticket", () => {
    const filesByPrefix = new Map<string, Array<string>>();
    for (const ticket of readTickets()) {
      filesByPrefix.set(ticket.prefix, [...(filesByPrefix.get(ticket.prefix) ?? []), ticket.file]);
    }
    const collisions = [...filesByPrefix].filter(([, files]) => files.length > 1);
    expect(collisions).toEqual([]);
  });

  it("nomme son numéro dans le titre du ticket", () => {
    const mismatched = readTickets().filter(
      (ticket) => !titleOf(ticket.file).includes(ticket.prefix),
    );
    expect(mismatched.map((ticket) => ticket.file)).toEqual([]);
  });

  it("ne partage un correctif qu'en le déclarant", () => {
    const ticketsByHash = new Map<string, ReadonlyArray<Ticket>>();
    for (const ticket of readTickets()) {
      for (const hash of citedHashesOf(ticket.file)) {
        ticketsByHash.set(hash, [...(ticketsByHash.get(hash) ?? []), ticket]);
      }
    }
    const undeclared = [...ticketsByHash].flatMap(([hash, tickets]) =>
      tickets
        .filter((ticket) =>
          tickets.some(
            (other) =>
              other.file !== ticket.file && !statusLineOf(ticket.file).includes(other.prefix),
          ),
        )
        .map((ticket) => `${ticket.file} -> ${hash}`),
    );
    expect(undeclared).toEqual([]);
  });

  it("déclare une ligne Statut dans chaque ticket et chaque spec", () => {
    const missing = [ticketsDir, featuresDir].flatMap((dir) =>
      readdirSync(dir)
        .filter((file) => file.endsWith(".md"))
        .filter((file) => !statusLine.test(readFileSync(join(dir, file), "utf8")))
        .map((file) => `${join(dir, file)}: ajouter « Statut : … » sous le titre`),
    );
    expect(missing).toEqual([]);
  });

  it.skipIf(repository === null)("cite un commit atteignable depuis HEAD", () => {
    expect(
      repository,
      "clone peu profond : les ancêtres manquent, relancer la vérification avec fetch-depth: 0",
    ).toBe("false");
    const broken = readTickets().flatMap((ticket) =>
      citedHashesOf(ticket.file)
        .filter((hash) => !reachableFromHead(hash))
        .map((hash) => `${ticket.file} -> ${hash}`),
    );
    expect(broken).toEqual([]);
  });
});
