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

const connectPeer = async (name: string) => {
  const jar = makeCookieJarFetch(backend.handler);
  const api = createClient({ baseUrl: "http://sonar.test", fetch: jar.fetch });
  await api.auth.login(OWNER_CREDENTIALS);
  const playback = api.library.playback;
  const { playerId, proof } = await playback.registerPlayer({ name });
  const stream = await playback.openEvents(proof);
  const tracks = await api.library.tracks({ limit: 2 });
  return { playback, playerId, proof, stream, tracks: tracks.items };
};

test("les appareils connectés du compte se passent la lecture dans les deux sens", async () => {
  const peer = await connectPeer("iPhone 5G");
  const track = peer.tracks[0];
  if (track === undefined) throw new Error("Missing seeded track");
  const snapshot = {
    trackIds: peer.tracks.map((item) => item.id),
    currentIndex: 0,
    positionMs: 0,
    wasPlaying: true,
  };
  await peer.playback.updatePresence({
    proof: peer.proof,
    body: { trackId: track.id, playing: true },
  });

  const app = await mountSonarApp(backend, { url: "/login" });
  const confirmPending = async (offerId: string): Promise<void> => {
    await app.waitFor(async () => {
      const handoff = await peer.playback.getOffer(peer.proof, offerId);
      if (handoff.state !== "pending") throw new Error(`Handoff is ${handoff.state}`);
      await peer.playback.confirmHandoff({
        proof: peer.proof,
        offerId,
        body: {
          requestId: handoff.requestId,
          controlVersion: handoff.controlVersion,
          snapshot,
        },
      });
    });
  };
  const waitForText = (text: string) =>
    app.waitFor(() => Effect.runPromise(app.play().expect(Locator.text(text)).toExist()));

  try {
    await app.signIn();
    await Effect.runPromise(app.play().click(HtmlLocator.role("button", { name: "Appareils" })));
    await waitForText(`Joue ${track.title}`);
    const appPlayer = (await peer.playback.listPlayers(peer.proof)).items[0];
    if (appPlayer === undefined) throw new Error("The app is not listed as connected");

    const events = peer.stream.body?.pipeThrough(new TextDecoderStream()).getReader();
    if (events === undefined) throw new Error("Expected an event stream");
    await Effect.runPromise(
      app.play().click(HtmlLocator.role("button", { name: "Écouter ici ce que joue iPhone 5G" })),
    );
    let frame = "";
    while (!frame.includes('"state":"pending"')) frame = (await events.read()).value ?? "";
    const offerId = /"offerId":"([^"]+)"/u.exec(frame)?.[1] ?? "";
    await confirmPending(offerId);
    const title = Locator.inside(Locator.className("player"), Locator.className("player-title"));
    await app.waitFor(() => Effect.runPromise(app.play().expect(title).toHaveText(track.title)));
    await app.waitFor(async () => {
      const listed = (await peer.playback.listPlayers(peer.proof)).items[0];
      expect(listed?.trackTitle).toBe(track.title);
    });

    const pulled = await peer.playback.startTransfer({
      proof: peer.proof,
      body: { sourcePlayerId: appPlayer.playerId, destinationPlayerId: peer.playerId },
    });
    await waitForText("La musique joue sur iPhone 5G");
    expect(app.audio.mediaSession.playbackState).not.toBe("playing");
    expect((await peer.playback.getOffer(peer.proof, pulled.offerId)).state).toBe("granted");

    const pushed = await peer.playback.startTransfer({
      proof: peer.proof,
      body: { sourcePlayerId: peer.playerId, destinationPlayerId: appPlayer.playerId },
    });
    await confirmPending(pushed.offerId);
    await waitForText("La lecture a repris sur cet appareil.");
  } finally {
    await app.dispose();
  }
});

test("la reprise aboutit même si la réponse du serveur se perd en route", async () => {
  const peer = await connectPeer("Mac maison");
  const track = peer.tracks[0];
  if (track === undefined) throw new Error("Missing seeded track");
  await peer.playback.updatePresence({
    proof: peer.proof,
    body: { trackId: track.id, playing: true },
  });
  let lostResponses = 0;
  const app = await mountSonarApp(
    {
      ...backend,
      handler: async (request) => {
        const isTransfer = request.url.endsWith("/api/v1/playback/transfers");
        const response = await backend.handler(request);
        if (!isTransfer || lostResponses > 0) return response;
        lostResponses += 1;
        const transfer = await response.json();
        await peer.playback.confirmHandoff({
          proof: peer.proof,
          offerId: transfer.offerId,
          body: {
            requestId: transfer.requestId,
            controlVersion: transfer.controlVersion,
            snapshot: { trackIds: [track.id], currentIndex: 0, positionMs: 0, wasPlaying: true },
          },
        });
        throw new TypeError("network lost");
      },
    },
    { url: "/login" },
  );
  try {
    await app.signIn();
    await Effect.runPromise(app.play().click(HtmlLocator.role("button", { name: "Appareils" })));
    const takeOver = HtmlLocator.role("button", { name: "Écouter ici ce que joue Mac maison" });
    await app.waitFor(() => Effect.runPromise(app.play().expect(takeOver).toExist()));
    await Effect.runPromise(app.play().click(takeOver));
    const title = Locator.inside(Locator.className("player"), Locator.className("player-title"));
    await app.waitFor(() => Effect.runPromise(app.play().expect(title).toHaveText(track.title)));
    expect(lostResponses).toBe(1);
  } finally {
    await app.dispose();
  }
});

test("la source reprend sa lecture quand le serveur refuse le transfert", async () => {
  const peer = await connectPeer("iPhone 5G");
  let refusals = 0;
  const app = await mountSonarApp(
    {
      ...backend,
      handler: async (request) => {
        if (!request.url.endsWith("/confirmation")) return backend.handler(request);
        refusals += 1;
        expect(app.audio.mediaSession.playbackState).not.toBe("playing");
        return Response.json(
          {
            type: "about:blank",
            title: "Unprocessable Entity",
            status: 422,
            code: "invalid_playback_snapshot",
            detail: "Missing track",
          },
          { status: 422, headers: { "content-type": "application/problem+json" } },
        );
      },
    },
    { url: "/login" },
  );
  try {
    await app.signIn();
    await app.goto("/library");
    const firstPlay = nth(HtmlLocator.role("button", { name: /Lire / }), 0);
    await app.waitFor(() => Effect.runPromise(app.play().expect(firstPlay).toExist()));
    await Effect.runPromise(app.play().click(firstPlay));
    await app.waitFor(() => expect(app.audio.mediaSession.playbackState).toBe("playing"));
    const source = (await peer.playback.listPlayers(peer.proof)).items[0];
    if (source === undefined) throw new Error("The app is not listed as connected");
    await peer.playback.startTransfer({
      proof: peer.proof,
      body: { sourcePlayerId: source.playerId, destinationPlayerId: peer.playerId },
    });
    await app.waitFor(() => {
      expect(refusals).toBe(1);
      expect(app.audio.mediaSession.playbackState).toBe("playing");
    });
  } finally {
    await app.dispose();
  }
});
