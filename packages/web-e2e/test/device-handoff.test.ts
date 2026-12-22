import { createClient } from "@sonar/api-client";
import { Effect } from "effect";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  HtmlLocator,
  Locator,
  OWNER_CREDENTIALS,
  makeCookieJarFetch,
  mountSonarApp,
  nth,
  startSonarBackend,
  type SonarBackend,
} from "./harness.ts";

let backend: SonarBackend;

beforeEach(async () => {
  backend = await startSonarBackend();
});

afterEach(async () => {
  await backend.dispose();
});

test("transfert d'écoute confirmé côté source (SSE grant + télécommande) et côté destination (SSE remote)", async () => {
  const sourceApp = await mountSonarApp(backend, { url: "/login" });
  const peerJar = makeCookieJarFetch(backend.handler);
  const peerApi = createClient({ baseUrl: "http://sonar.test", fetch: peerJar.fetch });
  await peerApi.auth.login(OWNER_CREDENTIALS);

  let initialTrackTitle = "";
  let initialTrackIds: ReadonlyArray<string> = [];
  try {
    await sourceApp.signIn();
    await sourceApp.goto("/library");
    const firstPlay = nth(HtmlLocator.role("button", { name: /Lire / }), 0);
    await sourceApp.waitFor(() => Effect.runPromise(sourceApp.play().expect(firstPlay).toExist()));
    await Effect.runPromise(sourceApp.play().click(firstPlay));

    const playerBar = Locator.className("player");
    const titleNode = Locator.inside(playerBar, Locator.className("player-title"));
    await sourceApp.waitFor(() => {
      expect(sourceApp.audio.mediaSession.playbackState).toBe("playing");
    });
    await Effect.runPromise(
      sourceApp
        .play()
        .click(nth(Locator.inside(playerBar, HtmlLocator.role("button", { name: "Pause" })), 0)),
    );
    expect(sourceApp.audio.mediaSession.playbackState).toBe("paused");
    initialTrackTitle = Locator.textOf(sourceApp.play().root.get(titleNode)).trim();
    expect(initialTrackTitle.length).toBeGreaterThan(0);

    await Effect.runPromise(
      sourceApp
        .play()
        .click(Locator.inside(playerBar, HtmlLocator.role("button", { name: "Appareils" }))),
    );
    await sourceApp.waitFor(() =>
      Effect.runPromise(
        sourceApp
          .play()
          .expect(HtmlLocator.role("region", { name: "Écouter sur un autre appareil" }))
          .toExist(),
      ),
    );
    await Effect.runPromise(
      sourceApp
        .play()
        .click(HtmlLocator.role("button", { name: "Envoyer vers un autre appareil" })),
    );
    await sourceApp.waitFor(() =>
      Effect.runPromise(
        sourceApp
          .play()
          .expect(HtmlLocator.role("button", { name: "En attente d'un autre appareil…" }))
          .toExist(),
      ),
    );

    const destPlayer = await peerApi.library.playback.registerPlayer({ name: "Dest CLI" });
    const offers = await peerApi.library.playback.listOffers(destPlayer.proof);
    const activeOffer = offers.items[0];
    expect(activeOffer).toBeDefined();
    if (activeOffer === undefined) throw new Error("Missing handoff offer");
    await peerApi.library.playback.requestHandoff({
      proof: destPlayer.proof,
      offerId: activeOffer.offerId,
      body: {
        controlVersion: activeOffer.controlVersion,
      },
    });

    await sourceApp.waitFor(() =>
      Effect.runPromise(sourceApp.play().expect(Locator.text("La musique joue sur")).toExist()),
    );
    expect(sourceApp.audio.mediaSession.playbackState).not.toBe("playing");

    const granted = await peerApi.library.playback.getOffer(destPlayer.proof, activeOffer.offerId);
    expect(granted.state).toBe("granted");
    if (granted.state === "granted") {
      initialTrackIds = granted.snapshot.trackIds;
      expect(initialTrackIds.length).toBeGreaterThanOrEqual(2);
    }

    await Effect.runPromise(
      sourceApp
        .play()
        .click(
          Locator.inside(
            Locator.className("handoff-remote-controls"),
            HtmlLocator.role("button", { name: "Suivant" }),
          ),
        ),
    );
  } finally {
    await sourceApp.dispose();
  }

  const destApp = await mountSonarApp(backend, { url: "/login" });
  try {
    await destApp.signIn();
    const remoteSource = await peerApi.library.playback.registerPlayer({ name: "Source CLI" });
    const offer = await peerApi.library.playback.createOffer(remoteSource.proof);

    await Effect.runPromise(
      destApp.play().click(HtmlLocator.role("button", { name: "Appareils" })),
    );
    const takeOver = nth(HtmlLocator.role("button", { name: "Écouter ici" }), 0);
    await destApp.waitFor(() => Effect.runPromise(destApp.play().expect(takeOver).toExist()));
    await Effect.runPromise(destApp.play().click(takeOver));

    let pendingOffer = await peerApi.library.playback.getOffer(remoteSource.proof, offer.offerId);
    await destApp.waitFor(async () => {
      pendingOffer = await peerApi.library.playback.getOffer(remoteSource.proof, offer.offerId);
      expect(pendingOffer.state).toBe("pending");
    });
    if (pendingOffer.state !== "pending") throw new Error("Expected pending offer");
    await peerApi.library.playback.confirmHandoff({
      proof: remoteSource.proof,
      offerId: offer.offerId,
      body: {
        requestId: pendingOffer.requestId,
        controlVersion: pendingOffer.controlVersion,
        snapshot: {
          trackIds: [...initialTrackIds],
          currentIndex: 0,
          positionMs: 0,
          wasPlaying: false,
        },
      },
    });

    const destTitle = Locator.inside(
      Locator.className("player"),
      Locator.className("player-title"),
    );
    await destApp.waitFor(() =>
      Effect.runPromise(destApp.play().expect(destTitle).toHaveText(initialTrackTitle)),
    );

    await peerApi.library.playback.sendCommand({
      proof: remoteSource.proof,
      offerId: offer.offerId,
      body: {
        action: "next",
      },
    });
    await destApp.waitFor(() => {
      expect(Locator.textOf(destApp.play().root.get(destTitle))).not.toBe(initialTrackTitle);
    });
  } finally {
    await destApp.dispose();
  }
});
