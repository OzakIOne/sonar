import { expect, test } from "vitest";
import { decodeScrobblerManifests } from "./scrobbler-loader.ts";

test("keeps the first of two services with the same id and drops an invalid one", () => {
  const first = { id: "koito", name: "Koito", description: "first", fields: ["token"] };
  const manifests = decodeScrobblerManifests([
    first,
    { ...first, description: "second" },
    { ...first, id: "Not An Id" },
  ]);
  expect(manifests).toEqual([first]);
});
