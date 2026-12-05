import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { expect, test } from "vitest";
import { parse } from "yaml";

const draftName = "p6-weekly-mix.draft.yaml";
const contractName = "openapi.yaml";
const baseUrl = "https://sonar.invalid/contracts/";
const readSchema = (name: string) => {
  const parsed: unknown = parse(
    readFileSync(new URL(`../../../docs/spec/contract/${name}`, import.meta.url), "utf8"),
  );
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Invalid OpenAPI document: ${name}`);
  }
  return parsed;
};

const validator = new Ajv2020({ strict: false, validateFormats: false });
validator.addSchema(readSchema(contractName), `${baseUrl}${contractName}`);
validator.addSchema(readSchema(draftName), `${baseUrl}${draftName}`);
const validateMix = validator.compile({
  $ref: `${baseUrl}${draftName}#/paths/~1api~1v1~1mixes~1weekly/get/responses/200/content/application~1json/schema`,
});

const weekStart = "2026-11-30T00:00:00Z";
const track = {
  id: "00000000-0000-7000-8000-000000000100",
  title: "Synthetic track",
  artistNames: ["Synthetic artist"],
  coverId: null,
  durationMs: 135000,
};

test("weekly mix draft accepts ready and distinguishable empty results", () => {
  expect(validateMix({ state: "ready", weekStart, items: [track] })).toBe(true);
  for (const reason of ["insufficient_signal", "no_candidate"]) {
    expect(validateMix({ state: "empty", weekStart, reason })).toBe(true);
  }
});

test("weekly mix draft rejects oversized or private response fields", () => {
  for (const body of [
    { state: "ready", weekStart, items: [] },
    { state: "ready", weekStart, items: Array.from({ length: 31 }, () => track) },
    { state: "ready", weekStart, items: [{ ...track, path: "/synthetic/private" }] },
    { state: "ready", weekStart, items: [{ ...track, lastPlayedAt: weekStart }] },
    { state: "ready", weekStart, items: [track], userId: track.id },
    { state: "empty", weekStart, reason: "no_candidate", items: [] },
  ]) {
    expect(validateMix(body)).toBe(false);
  }
});
