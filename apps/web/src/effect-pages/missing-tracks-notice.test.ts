// @vitest-environment happy-dom
import { createTranslator } from "@sonar/i18n";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { Scene, role } from "sigil/test";
import { test } from "vitest";
import { MissingTracksNotice } from "./missing-tracks-notice.ts";

const t = createTranslator("fr");

const sceneFor = (hidden: number) => Scene.make(MissingTracksNotice({ count: () => hidden }));

test("missing-tracks-notice: tells why tracks are hidden and stays silent otherwise", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const none = yield* sceneFor(0);
        yield* none.expect(role("status")).toBeAbsent;

        const one = yield* sceneFor(1);
        yield* one.expect(role("status")).toHaveText(t("home.missingOne"));

        const many = yield* sceneFor(42);
        yield* many.expect(role("status")).toHaveText(t("home.missingMany", { count: "42" }));
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
