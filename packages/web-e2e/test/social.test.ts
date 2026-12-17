import { randomUUID } from "node:crypto";
import { createClient } from "@sonar/api-client";
import { TrackList } from "@sonar/api-client/schemas";
import { Effect, Schema } from "effect";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  HtmlLocator,
  Locator,
  OWNER_CREDENTIALS,
  makeCookieJarFetch,
  makeGate,
  makeMemoryStorage,
  mountSonarApp,
  nth,
  startSonarBackend,
  type AppSession,
  type CookieJarFetch,
  type SonarBackend,
} from "./harness.ts";

let backend: SonarBackend;

beforeEach(async () => {
  backend = await startSonarBackend();
});

afterEach(async () => {
  await backend.dispose();
});

const createMember = async (
  app: AppSession,
  member: { readonly username: string; readonly displayName: string; readonly password: string },
) => {
  await app.goto("/settings");
  const family = HtmlLocator.role("region", { name: "Famille" });
  await app.waitFor(() => Effect.runPromise(app.play().expect(family).toExist()));
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app
        .play()
        .type(Locator.inside(family, HtmlLocator.label("Identifiant")), member.username);
      yield* app
        .play()
        .type(
          Locator.inside(family, HtmlLocator.label("Nom affiché (facultatif)")),
          member.displayName,
        );
      yield* app
        .play()
        .type(
          Locator.inside(family, HtmlLocator.label("Mot de passe provisoire")),
          member.password,
        );
      yield* app
        .play()
        .click(Locator.inside(family, HtmlLocator.role("button", { name: "Créer le compte" })));
    }),
  );
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(Locator.text(`Compte de ${member.displayName} créé.`))
        .toExist(),
    ),
  );
};

const roomQueueTitles = (app: AppSession): ReadonlyArray<string> =>
  app
    .play()
    .root.all(
      Locator.inside(
        Locator.className("room-queue-row"),
        Locator.inside(Locator.className("room-queue-track"), Locator.tag("strong")),
      ),
    )
    .map((node) => Locator.textOf(node));

const personalQueueTitles = async (app: AppSession): Promise<ReadonlyArray<string>> => {
  await app.goto("/queue");
  const titles = Locator.className("queue-row-title");
  await app.waitFor(() => {
    expect(app.play().root.all(titles).length).toBeGreaterThan(0);
  });
  return app
    .play()
    .root.all(titles)
    .map((node) => Locator.textOf(node));
};

const socialStorageKeys = (app: AppSession): ReadonlyArray<string> =>
  Array.from(app.storage.data.keys()).filter((key) =>
    /room|salon|blend|fusion|invitation/i.test(key),
  );

const favoriteTracksApi = async (jar: CookieJarFetch, trackIds: ReadonlyArray<string>) => {
  const csrf = jar.cookies.get("sonar_csrf");
  if (csrf === undefined) throw new Error("missing csrf cookie");
  for (const trackId of trackIds) {
    const response = await jar.rawRequest(`/sonar-api/api/v1/tracks/${trackId}/favorite`, {
      method: "PUT",
      headers: { "x-sonar-csrf": csrf },
    });
    expect(response.ok).toBe(true);
  }
};

test(
  "deux comptes coéditent la file d'un salon, le son reste chez l'hôte",
  { timeout: 15_000 },
  async () => {
    const guest = {
      username: `sam-salon-${Date.now().toString(36)}`,
      displayName: "Sam",
      password: "mot de passe salon",
    };
    const hostJar = makeCookieJarFetch(backend.handler);
    const hostStorage = makeMemoryStorage();
    const guestJar = makeCookieJarFetch(backend.handler);
    const guestStorage = makeMemoryStorage();

    let invitationId = "";
    let hostRoomPath = "";
    let hostRoomId = "";

    const hostApp = await mountSonarApp(backend, {
      url: "/login",
      jar: hostJar,
      storage: hostStorage,
    });
    try {
      await hostApp.signIn();
      await createMember(hostApp, guest);

      await hostApp.goto("/library");
      const search = HtmlLocator.role("searchbox", { name: "Recherche" });
      await hostApp.waitFor(() => Effect.runPromise(hostApp.play().expect(search).toExist()));
      await Effect.runPromise(appTypeAndPlay(hostApp, "nuit", "Lire Nuit Blanche (Remix)"));
      const hostPlayer = Locator.className("player");
      await hostApp.waitFor(() =>
        Effect.runPromise(
          hostApp
            .play()
            .expect(Locator.inside(hostPlayer, Locator.className("player-title")))
            .toHaveText("Nuit Blanche (Remix)"),
        ),
      );
      await Effect.runPromise(
        hostApp
          .play()
          .click(nth(Locator.inside(hostPlayer, HtmlLocator.role("button", { name: "Pause" })), 0)),
      );

      await hostApp.goto("/rooms");
      const accountField = HtmlLocator.label("Nom de compte");
      await hostApp.waitFor(() => Effect.runPromise(hostApp.play().expect(accountField).toExist()));
      await Effect.runPromise(
        Effect.gen(function* () {
          yield* hostApp.play().type(accountField, guest.username);
          yield* hostApp.play().click(HtmlLocator.role("button", { name: "Ouvrir le salon" }));
        }),
      );

      const created = Locator.className("social-created");
      await hostApp.waitFor(() => Effect.runPromise(hostApp.play().expect(created).toExist()));
      invitationId = Locator.textOf(
        hostApp.play().root.get(Locator.inside(created, Locator.className("invitation-share-id"))),
      ).trim();
      expect(invitationId).toMatch(/^[0-9a-f-]{36}$/);
      const openLink = Locator.inside(
        created,
        HtmlLocator.role("link", { name: "Ouvrir le salon" }),
      );
      hostRoomPath = hostApp.play().root.get(openLink).attrs?.["href"] ?? "";
      hostRoomId = hostRoomPath.replace(/^\/rooms\//, "");
      await hostApp.goto(hostRoomPath);
      await hostApp.waitFor(() =>
        Effect.runPromise(
          Effect.gen(function* () {
            yield* hostApp
              .play()
              .expect(HtmlLocator.role("heading", { name: /^Salon de / }))
              .toExist();
            yield* hostApp.play().expect(Locator.text("Vous animez ce salon.")).toExist();
          }),
        ),
      );
    } finally {
      await hostApp.dispose();
    }

    let guestPersonal: ReadonlyArray<string> = [];
    const guestApp = await mountSonarApp(backend, {
      url: "/login",
      jar: guestJar,
      storage: guestStorage,
    });
    try {
      await guestApp.signIn(guest);
      await guestApp.goto("/library");
      await Effect.runPromise(appTypeAndPlay(guestApp, "matin", "Lire Matin"));
      const guestPlayer = Locator.className("player");
      await guestApp.waitFor(() =>
        Effect.runPromise(
          guestApp
            .play()
            .expect(Locator.inside(guestPlayer, Locator.className("player-title")))
            .toHaveText("Matin"),
        ),
      );
      await Effect.runPromise(
        guestApp
          .play()
          .click(
            nth(Locator.inside(guestPlayer, HtmlLocator.role("button", { name: "Pause" })), 0),
          ),
      );
      guestPersonal = await personalQueueTitles(guestApp);

      await guestApp.goto("/rooms");
      await guestApp.waitFor(() =>
        Effect.runPromise(
          guestApp
            .play()
            .expect(HtmlLocator.role("heading", { name: "Invitations reçues" }))
            .toExist(),
        ),
      );
      await Effect.runPromise(
        Effect.gen(function* () {
          yield* guestApp.play().type(HtmlLocator.label("Identifiant reçu"), invitationId);
          yield* guestApp.play().click(HtmlLocator.role("button", { name: "Voir l'invitation" }));
        }),
      );
      await guestApp.waitFor(() =>
        Effect.runPromise(
          Effect.gen(function* () {
            yield* guestApp
              .play()
              .expect(Locator.text("Le son est joué uniquement chez"))
              .toExist();
            yield* guestApp
              .play()
              .expect(Locator.text("n'autorise aucun calcul de goûts"))
              .toExist();
          }),
        ),
      );
      await Effect.runPromise(
        guestApp.play().click(HtmlLocator.role("button", { name: "Rejoindre le salon" })),
      );
      await guestApp.waitFor(() =>
        Effect.runPromise(
          guestApp.play().expect(Locator.text("Vous êtes invité·e dans ce salon.")).toExist(),
        ),
      );
      await Effect.runPromise(
        guestApp
          .play()
          .expect(HtmlLocator.role("button", { name: "Lire la file du salon" }))
          .toBeAbsent(),
      );
    } finally {
      await guestApp.dispose();
    }

    const hostAddApp = await mountSonarApp(backend, {
      url: hostRoomPath,
      jar: hostJar,
      storage: hostStorage,
    });
    try {
      await hostAddApp.waitFor(() =>
        Effect.runPromise(hostAddApp.play().expect(Locator.text("Sam (invité·e)")).toExist()),
      );
      const hostSearch = HtmlLocator.label("Chercher un morceau à ajouter");
      await Effect.runPromise(hostAddApp.play().type(hostSearch, "nuit"));
      const addNuit = HtmlLocator.role("button", { name: "Ajouter Nuit Blanche" });
      await hostAddApp.waitFor(() =>
        Effect.runPromise(hostAddApp.play().expect(addNuit).toExist()),
      );
      await Effect.runPromise(hostAddApp.play().click(addNuit));
      await hostAddApp.waitFor(() => {
        expect(hostAddApp.play().root.all(Locator.className("room-queue-row"))).toHaveLength(1);
      });
      await Effect.runPromise(hostAddApp.play().click(addNuit));
      await hostAddApp.waitFor(() => {
        expect(hostAddApp.play().root.all(Locator.className("room-queue-row"))).toHaveLength(2);
      });
    } finally {
      await hostAddApp.dispose();
    }

    const guestRaceApp = await mountSonarApp(backend, {
      url: hostRoomPath,
      jar: guestJar,
      storage: guestStorage,
    });
    try {
      await guestRaceApp.waitFor(() => {
        expect(guestRaceApp.play().root.all(Locator.className("room-queue-row"))).toHaveLength(2);
      });
      await Effect.runPromise(
        guestRaceApp.play().type(HtmlLocator.label("Chercher un morceau à ajouter"), "remix"),
      );
      const addRemix = HtmlLocator.role("button", { name: "Ajouter Nuit Blanche (Remix)" });
      await guestRaceApp.waitFor(() =>
        Effect.runPromise(guestRaceApp.play().expect(addRemix).toExist()),
      );
      await Effect.runPromise(guestRaceApp.play().click(addRemix));
      await guestRaceApp.waitFor(() => {
        expect(roomQueueTitles(guestRaceApp)).toEqual([
          "Nuit Blanche",
          "Nuit Blanche",
          "Nuit Blanche (Remix)",
        ]);
      });

      const held = makeGate();
      const stopIntercept = guestRaceApp.jar.intercept(
        (url, method) => method === "PATCH" && url.pathname.startsWith("/api/v1/rooms/"),
        async (_request, proceed) => {
          await held.wait;
          return proceed();
        },
        { times: 1 },
      );

      const hostApi = createClient({ baseUrl: "http://sonar.test", fetch: hostJar.fetch });
      await hostApi.auth.me();
      const roomBefore = await hostApi.social.rooms.get(hostRoomId);
      const secondEntryId = roomBefore.queue[1]?.entryId ?? null;
      const thirdEntryId = roomBefore.queue[2]?.entryId ?? "";
      expect(thirdEntryId.length).toBeGreaterThan(0);

      try {
        await Effect.runPromise(
          guestRaceApp
            .play()
            .click(HtmlLocator.role("button", { name: "Descendre Nuit Blanche (n° 1)" })),
        );
        await hostApi.social.rooms.mutateQueue({
          roomId: hostRoomId,
          idempotencyKey: randomUUID(),
          body: {
            expectedVersion: roomBefore.queueVersion,
            edit: {
              kind: "move",
              entryId: thirdEntryId,
              beforeEntryId: secondEntryId,
            },
          },
        });
      } finally {
        held.open();
        stopIntercept();
      }

      await guestRaceApp.waitFor(() =>
        Effect.runPromise(
          guestRaceApp.play().expect(Locator.text("la file a changé entre-temps")).toExist(),
        ),
      );
      await guestRaceApp.waitFor(() => {
        expect(roomQueueTitles(guestRaceApp)).toEqual([
          "Nuit Blanche",
          "Nuit Blanche (Remix)",
          "Nuit Blanche",
        ]);
      });

      await Effect.runPromise(
        guestRaceApp
          .play()
          .click(HtmlLocator.role("button", { name: "Descendre Nuit Blanche (n° 1)" })),
      );
      const converged = ["Nuit Blanche (Remix)", "Nuit Blanche", "Nuit Blanche"];
      await guestRaceApp.waitFor(() => {
        expect(roomQueueTitles(guestRaceApp)).toEqual(converged);
      });
      await guestRaceApp.reload();
      await guestRaceApp.waitFor(() => {
        expect(roomQueueTitles(guestRaceApp)).toEqual(converged);
      });
      expect(socialStorageKeys(guestRaceApp)).toEqual([]);
    } finally {
      await guestRaceApp.dispose();
    }

    let queueAfterPlay: ReadonlyArray<string> = [];
    const hostPlayApp = await mountSonarApp(backend, {
      url: hostRoomPath,
      jar: hostJar,
      storage: hostStorage,
    });
    try {
      const hostPlayer = Locator.className("player");
      await hostPlayApp.waitFor(() =>
        Effect.runPromise(
          hostPlayApp
            .play()
            .expect(HtmlLocator.role("button", { name: "Lire la file du salon" }))
            .toExist(),
        ),
      );
      await Effect.runPromise(
        hostPlayApp.play().click(HtmlLocator.role("button", { name: "Lire la file du salon" })),
      );
      await hostPlayApp.waitFor(() => {
        expect(hostPlayApp.audio.mediaSession.playbackState).toBe("playing");
      });
      await Effect.runPromise(
        hostPlayApp
          .play()
          .click(nth(Locator.inside(hostPlayer, HtmlLocator.role("button", { name: "Pause" })), 0)),
      );
      await hostPlayApp.waitFor(() =>
        Effect.runPromise(
          Effect.gen(function* () {
            yield* hostPlayApp
              .play()
              .expect(Locator.text("Lecture de la file du salon : Nuit Blanche"))
              .toExist();
            yield* hostPlayApp
              .play()
              .expect(Locator.inside(hostPlayer, Locator.className("player-room-badge")))
              .toHaveText("File du salon");
          }),
        ),
      );
      await hostPlayApp.waitFor(() => {
        expect(roomQueueTitles(hostPlayApp).length).toBeLessThan(3);
      });
      queueAfterPlay = roomQueueTitles(hostPlayApp);

      await Effect.runPromise(
        hostPlayApp.play().click(HtmlLocator.role("button", { name: "Revenir à ma file" })),
      );
      await hostPlayApp.waitFor(() =>
        Effect.runPromise(
          Effect.gen(function* () {
            yield* hostPlayApp
              .play()
              .expect(Locator.inside(hostPlayer, Locator.className("player-title")))
              .toHaveText("Nuit Blanche (Remix)");
            yield* hostPlayApp
              .play()
              .expect(Locator.inside(hostPlayer, Locator.className("player-room-badge")))
              .toBeAbsent();
          }),
        ),
      );
      await hostPlayApp.reload();
      await hostPlayApp.waitFor(() =>
        Effect.runPromise(
          hostPlayApp
            .play()
            .expect(Locator.text("La lecture ne démarre que sur votre demande."))
            .toExist(),
        ),
      );
      expect(hostPlayApp.audio.mediaSession.playbackState).not.toBe("playing");

      await Effect.runPromise(
        hostPlayApp.play().click(HtmlLocator.role("button", { name: "Retirer l'invité·e" })),
      );
      const removeDialog = HtmlLocator.role("alertdialog");
      await hostPlayApp.waitFor(() =>
        Effect.runPromise(hostPlayApp.play().expect(removeDialog).toExist()),
      );
      await Effect.runPromise(
        hostPlayApp
          .play()
          .click(
            Locator.inside(
              removeDialog,
              HtmlLocator.role("button", { name: "Retirer l'invité·e" }),
            ),
          ),
      );
      await hostPlayApp.waitFor(() =>
        Effect.runPromise(
          hostPlayApp.play().expect(Locator.text("Aucun invité pour l'instant.")).toExist(),
        ),
      );

      await Effect.runPromise(
        hostPlayApp.play().click(HtmlLocator.role("button", { name: "Fermer le salon" })),
      );
      await hostPlayApp.waitFor(() =>
        Effect.runPromise(hostPlayApp.play().expect(removeDialog).toExist()),
      );
      await Effect.runPromise(
        hostPlayApp
          .play()
          .click(
            Locator.inside(removeDialog, HtmlLocator.role("button", { name: "Fermer le salon" })),
          ),
      );
      await hostPlayApp.waitFor(() => {
        expect(hostPlayApp.router().location().url).toMatch(/\/rooms$/);
      });
      await hostPlayApp.waitFor(() =>
        Effect.runPromise(
          hostPlayApp.play().expect(Locator.text("Aucun salon pour l'instant")).toExist(),
        ),
      );
    } finally {
      await hostPlayApp.dispose();
    }
    expect(queueAfterPlay.length).toBeLessThan(3);

    const guestAfterRemove = await mountSonarApp(backend, {
      url: hostRoomPath,
      jar: guestJar,
      storage: guestStorage,
    });
    try {
      await guestAfterRemove.waitFor(() =>
        Effect.runPromise(
          guestAfterRemove
            .play()
            .expect(HtmlLocator.role("heading", { name: "Salon indisponible" }))
            .toExist(),
        ),
      );
      expect(guestAfterRemove.audio.instances.every((item) => item.paused || item.muted)).toBe(
        true,
      );
      expect(await personalQueueTitles(guestAfterRemove)).toEqual(guestPersonal);
      expect(socialStorageKeys(guestAfterRemove)).toEqual([]);
    } finally {
      await guestAfterRemove.dispose();
    }
  },
);

const appTypeAndPlay = (app: AppSession, query: string, playName: string) =>
  Effect.gen(function* () {
    yield* app.play().type(HtmlLocator.role("searchbox", { name: "Recherche" }), query);
    yield* Effect.promise(() =>
      app.waitFor(() =>
        Effect.runPromise(
          app
            .play()
            .expect(HtmlLocator.role("button", { name: playName }))
            .toExist(),
        ),
      ),
    );
    yield* app.play().click(HtmlLocator.role("button", { name: playName }));
  });

test("une fusion de goûts exige deux consentements et disparaît à la révocation", async () => {
  const peer = {
    username: `noe-fusion-${Date.now().toString(36)}`,
    displayName: "Noé",
    password: "mot de passe fusion",
  };
  const ownerJar = makeCookieJarFetch(backend.handler);
  const ownerStorage = makeMemoryStorage();
  const peerJar = makeCookieJarFetch(backend.handler);
  const peerStorage = makeMemoryStorage();

  let blendPath = "";
  let trackIds: ReadonlyArray<string> = [];

  const ownerApp = await mountSonarApp(backend, {
    url: "/login",
    jar: ownerJar,
    storage: ownerStorage,
  });
  try {
    await ownerApp.signIn(OWNER_CREDENTIALS);
    await createMember(ownerApp, peer);
    const tracksResp = await ownerJar.rawRequest("/sonar-api/api/v1/tracks?limit=20");
    trackIds = Schema.decodeUnknownSync(TrackList)(await tracksResp.json()).items.map(
      (track) => track.id,
    );
    expect(trackIds.length).toBeGreaterThanOrEqual(8);
    await favoriteTracksApi(ownerJar, trackIds.slice(0, 6));

    await ownerApp.goto("/blends");
    await ownerApp.waitFor(() =>
      Effect.runPromise(
        ownerApp.play().expect(Locator.text("peuvent révéler vos préférences")).toExist(),
      ),
    );
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* ownerApp.play().type(HtmlLocator.label("Nom de compte"), peer.username);
        yield* ownerApp
          .play()
          .click(HtmlLocator.role("button", { name: "Inviter et autoriser le calcul" }));
      }),
    );
    await ownerApp.waitFor(() =>
      Effect.runPromise(
        ownerApp.play().expect(Locator.text("Cochez la case pour autoriser le calcul.")).toExist(),
      ),
    );
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* ownerApp
          .play()
          .click(HtmlLocator.label("J'autorise le calcul à partir de mes favoris"));
        yield* ownerApp
          .play()
          .click(HtmlLocator.role("button", { name: "Inviter et autoriser le calcul" }));
      }),
    );
    const openBlend = HtmlLocator.role("link", { name: "Ouvrir la fusion" });
    await ownerApp.waitFor(() => Effect.runPromise(ownerApp.play().expect(openBlend).toExist()));
    blendPath = ownerApp.play().root.get(openBlend).attrs?.["href"] ?? "";
    await ownerApp.goto(blendPath);
    await ownerApp.waitFor(() =>
      Effect.runPromise(
        ownerApp.play().expect(Locator.text("En attente de l'accord de l'autre compte")).toExist(),
      ),
    );
    await Effect.runPromise(
      ownerApp.play().expect(Locator.text("% de favoris en commun")).toBeAbsent(),
    );
  } finally {
    await ownerApp.dispose();
  }

  const peerApp = await mountSonarApp(backend, {
    url: "/login",
    jar: peerJar,
    storage: peerStorage,
  });
  try {
    await peerApp.signIn(peer);
    await favoriteTracksApi(peerJar, [...trackIds.slice(0, 3), ...trackIds.slice(6, 8)]);
    await peerApp.goto("/blends");
    const examine = HtmlLocator.role("link", { name: "Examiner" });
    await peerApp.waitFor(() => Effect.runPromise(peerApp.play().expect(examine).toExist()));
    await peerApp.goto(peerApp.play().root.get(examine).attrs?.["href"] ?? "/blends");
    await peerApp.waitFor(() =>
      Effect.runPromise(
        Effect.gen(function* () {
          yield* peerApp
            .play()
            .expect(Locator.text("vous propose de croiser vos favoris"))
            .toExist();
          yield* peerApp.play().expect(Locator.text("peuvent révéler vos préférences")).toExist();
          yield* peerApp.play().expect(Locator.text("% de favoris en commun")).toBeAbsent();
        }),
      ),
    );

    await Effect.runPromise(
      peerApp.play().click(HtmlLocator.role("button", { name: "Autoriser le calcul" })),
    );
    await peerApp.waitFor(() =>
      Effect.runPromise(
        peerApp.play().expect(Locator.text("Cochez la case pour autoriser le calcul.")).toExist(),
      ),
    );
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* peerApp
          .play()
          .click(HtmlLocator.label("J'autorise le calcul à partir de mes favoris"));
        yield* peerApp.play().click(HtmlLocator.role("button", { name: "Autoriser le calcul" }));
      }),
    );
    await peerApp.waitFor(() =>
      Effect.runPromise(peerApp.play().expect(Locator.text("38 % de favoris en commun")).toExist()),
    );
    expect(socialStorageKeys(peerApp)).toEqual([]);
  } finally {
    await peerApp.dispose();
  }

  const ownerRevokeApp = await mountSonarApp(backend, {
    url: blendPath,
    jar: ownerJar,
    storage: ownerStorage,
  });
  try {
    await ownerRevokeApp.waitFor(() =>
      Effect.runPromise(
        Effect.gen(function* () {
          yield* ownerRevokeApp.play().expect(Locator.text("38 % de favoris en commun")).toExist();
          yield* ownerRevokeApp.play().expect(Locator.text("Avec Noé")).toExist();
        }),
      ),
    );
    await Effect.runPromise(
      ownerRevokeApp.play().click(HtmlLocator.role("button", { name: "Retirer mon accord" })),
    );
    const dialog = HtmlLocator.role("alertdialog");
    await ownerRevokeApp.waitFor(() =>
      Effect.runPromise(ownerRevokeApp.play().expect(dialog).toExist()),
    );
    await Effect.runPromise(
      ownerRevokeApp
        .play()
        .click(Locator.inside(dialog, HtmlLocator.role("button", { name: "Retirer mon accord" }))),
    );
    await ownerRevokeApp.waitFor(() => {
      expect(ownerRevokeApp.router().location().url).toMatch(/\/blends$/);
    });
  } finally {
    await ownerRevokeApp.dispose();
  }

  const peerAfterRevoke = await mountSonarApp(backend, {
    url: blendPath,
    jar: peerJar,
    storage: peerStorage,
  });
  try {
    await peerAfterRevoke.waitFor(() =>
      Effect.runPromise(
        Effect.gen(function* () {
          yield* peerAfterRevoke
            .play()
            .expect(HtmlLocator.role("heading", { name: "Fusion indisponible" }))
            .toExist();
          yield* peerAfterRevoke.play().expect(Locator.text("% de favoris en commun")).toBeAbsent();
        }),
      ),
    );
    await peerAfterRevoke.goto("/blends");
    await peerAfterRevoke.waitFor(() =>
      Effect.runPromise(
        peerAfterRevoke.play().expect(Locator.text("Aucune fusion pour l'instant")).toExist(),
      ),
    );
  } finally {
    await peerAfterRevoke.dispose();
  }
});
