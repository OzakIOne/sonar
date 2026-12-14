import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import { Component } from "effect/ui";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { ShowToast } from "../lib/toast.ts";
import { ApiFailure } from "./queries.ts";
import { ReleasesPage, ReleasesPageMessage, RequestRelease, requestFailure } from "./releases.ts";

const artist = {
  id: "ar1",
  name: "QB9",
  sortName: "QB9",
  mbid: null,
  imageId: null,
  trackCount: 3,
  albumCount: 1,
  addedAt: "",
};

const follows = {
  items: [{ artist, followedAt: "2026-12-01T00:00:00Z" }],
  total: 1,
  limit: 200,
  offset: 0,
};

const release = (input: {
  readonly providerId: string;
  readonly title: string;
  readonly upcoming: boolean;
  readonly albumId: string | null;
}) => ({
  provider: "lidarr" as const,
  providerId: input.providerId,
  title: input.title,
  releaseType: "album",
  releaseDate: input.upcoming ? "2027-01-15" : "2026-11-20",
  upcoming: input.upcoming,
  artist: { id: "ar1", name: "QB9" },
  owned: input.albumId !== null,
  albumId: input.albumId,
});

test("releases: upcoming and recent sections, owned link and request button", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ReleasesPage, {});
        s.loaded("follows", follows)
          .loaded("releases", {
            from: "2026-09-15",
            to: "2027-03-14",
            items: [
              release({ providerId: "next", title: "Demain", upcoming: true, albumId: null }),
              release({ providerId: "owned", title: "Hier", upcoming: false, albumId: "al1" }),
            ],
            artists: [
              { artistId: "ar1", name: "QB9", tracked: true },
              { artistId: "ar2", name: "Fantôme", tracked: false },
            ],
          })
          .expect(HtmlLocator.role("heading", { name: "À venir" }))
          .toExist()
          .expect(HtmlLocator.role("heading", { name: "Sorties récentes" }))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Demander Demain" }))
          .toExist()
          .expect(Locator.attr("href", "/albums/al1"))
          .toExist()
          .expect(Locator.text("15 janvier 2027"))
          .toExist()
          .expect(Locator.text("Introuvables ou homonymes dans Lidarr : Fantôme"))
          .toExist();
      }),
    ),
  );
});

test("releases: without Lidarr the page explains and lists followed artists", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ReleasesPage, {});
        s.loaded("follows", follows)
          .loadFailed(
            "releases",
            new ApiFailure({ code: "provider_unavailable", detail: "", status: 503 }),
          )
          .expect(
            Locator.text(
              "Lidarr n'est pas configuré ou ne répond pas : les nouvelles sorties sont indisponibles. Tes suivis restent enregistrés.",
            ),
          )
          .toExist()
          .expect(Locator.attr("href", "/artists/ar1"))
          .toExist();
      }),
    ),
  );
});

test("releases: no follow yet shows how to follow an artist", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ReleasesPage, {});
        s.loaded("follows", { items: [], total: 0, limit: 200, offset: 0 })
          .loaded("releases", { from: "2026-09-15", to: "2027-03-14", items: [], artists: [] })
          .expect(
            Locator.text(
              "Tu ne suis encore aucun artiste. Ouvre la page d'un artiste et clique sur Suivre.",
            ),
          )
          .toExist();
      }),
    ),
  );
});

test("releases: a member asking for a release learns only the owner can", async () => {
  const forbidden = requestFailure(new ApiFailure({ code: "forbidden", detail: "", status: 403 }));
  expect(forbidden).toEqual(ReleasesPageMessage.FailedRequest({ ownerOnly: true }));
  expect(
    requestFailure(new ApiFailure({ code: "provider_unavailable", detail: "", status: 503 })),
  ).toEqual(ReleasesPageMessage.FailedRequest({ ownerOnly: false }));
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(ReleasesPage, {});
        s.loaded("follows", follows).loaded("releases", {
          from: "2026-09-15",
          to: "2027-03-14",
          items: [release({ providerId: "next", title: "Demain", upcoming: true, albumId: null })],
          artists: [{ artistId: "ar1", name: "QB9", tracked: true }],
        });
        s.send(ReleasesPageMessage.ClickedRequest({ providerId: "next" })).expectExact(
          RequestRelease,
        );
        s.resolve(RequestRelease, forbidden);
        s.expectExact(ShowToast);
        expect(s.pending[0]?.command.args).toMatchObject({
          message: "Seul le propriétaire du serveur peut demander une sortie.",
          tone: "danger",
        });
        s.resolve(ShowToast, Component.noop);
        expect(s.model.busy).toBe("");
      }),
    ),
  );
});
