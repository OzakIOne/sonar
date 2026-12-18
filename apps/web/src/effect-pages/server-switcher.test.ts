// @vitest-environment happy-dom
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { Scene, role } from "sigil/test";
import { afterEach, expect, test } from "vitest";
import {
  LOCAL_SERVER_ID,
  addRemoteServer,
  listRemoteServers,
  removeRemoteServer,
  setActiveServerId,
} from "../lib/servers.ts";
import { ServerSwitcher } from "./server-switcher.ts";

afterEach(() => {
  setActiveServerId(LOCAL_SERVER_ID);
  for (const entry of listRemoteServers()) removeRemoteServer(entry.id);
});

const dotIsRemote = (root: Element) =>
  root.querySelector(".server-dot")?.classList.contains("server-dot--remote");

test("server switcher: the dot marks the local server", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(ServerSwitcher());
      yield* scene.expect(role("button", { name: "Changer de serveur (Ce serveur)" })).toBeVisible;
      expect(dotIsRemote(scene.root)).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("server switcher: the dot marks a remote server once one is active", async () => {
  const remote = addRemoteServer({ label: "Salon", url: "https://salon.example" });
  expect(remote).not.toBeNull();
  setActiveServerId(remote?.id ?? LOCAL_SERVER_ID);
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(ServerSwitcher());
      yield* scene.expect(role("button", { name: "Changer de serveur (Salon)" })).toBeVisible;
      expect(dotIsRemote(scene.root)).toBe(true);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});
