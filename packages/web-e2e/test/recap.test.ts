import { TrackList } from "@sonar/api-client/schemas";
import { Effect, Schema } from "effect";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  HtmlLocator,
  Locator,
  mountSonarApp,
  OWNER_CREDENTIALS,
  startSonarBackend,
  type AppSession,
  type SonarBackend,
} from "./harness.ts";

let backend: SonarBackend;
let app: AppSession;

beforeEach(async () => {
  backend = await startSonarBackend();
  app = await mountSonarApp(backend, { url: "/login" });
  await app.signIn();
});

afterEach(async () => {
  await app.dispose();
  await backend.dispose();
});

const scrobbleFirstTrackTwice = async (): Promise<string> => {
  const owner = await backend.csrfFor(OWNER_CREDENTIALS);
  const listing = await owner.jar.rawRequest("/api/v1/tracks?limit=1&sort=title");
  const [played] = Schema.decodeUnknownSync(TrackList)(await listing.json()).items;
  if (played === undefined) throw new Error("Recap needs a fixture track");
  for (const offsetMs of [0, 1_000]) {
    const scrobble = await owner.jar.rawRequest("/api/v1/scrobbles", {
      method: "POST",
      headers: { "content-type": "application/json", "x-sonar-csrf": owner.csrfToken },
      body: JSON.stringify({
        trackId: played.id,
        playedAt: new Date(Date.now() - offsetMs).toISOString(),
        durationPlayedMs: played.durationMs,
        source: "web",
      }),
    });
    expect(scrobble.status, await scrobble.clone().text()).toBe(201);
  }
  return played.title;
};

test("le récapitulatif annuel classe l'écoute et navigue vers une année vide", async () => {
  const playedTitle = await scrobbleFirstTrackTwice();
  const year = new Date().getFullYear();

  await app.goto("/history");
  const recapLink = HtmlLocator.role("link", { name: "Mon année" });
  await app.waitFor(() => Effect.runPromise(app.play().expect(recapLink).toExist()));
  const recapHref = app.play().root.get(recapLink).attrs?.["href"] ?? "";
  expect(recapHref).toBe("/recap");
  await app.goto(recapHref);

  const card = HtmlLocator.role("article", { name: `Carte du récapitulatif ${year}` });
  const topTracks = Locator.inside(card, HtmlLocator.role("region", { name: "Top morceaux" }));
  await app.waitFor(() =>
    Effect.runPromise(
      Effect.gen(function* () {
        yield* app
          .play()
          .expect(HtmlLocator.role("heading", { name: `Mon année ${year}` }))
          .toExist();
        yield* app.play().expect(topTracks).toHaveText(new RegExp(playedTitle));
      }),
    ),
  );

  const previousYear = HtmlLocator.role("link", { name: `Année précédente ${year - 1}` });
  const previousHref = app.play().root.get(previousYear).attrs?.["href"] ?? "";
  expect(previousHref).toBe(`/recap?year=${year - 1}`);
  await app.goto(previousHref);
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(Locator.text(`Aucune écoute en ${year - 1}`))
        .toExist(),
    ),
  );
});
