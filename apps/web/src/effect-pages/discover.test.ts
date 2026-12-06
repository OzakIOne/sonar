import { Component, Query } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { ShowToast } from "../lib/toast.ts";
import { AcquireTrack, DiscoverPage, DiscoverPageMessage, SearchDiscover } from "./discover.ts";
import { ApiFailure } from "./queries.ts";

test("discover: empty query shows empty state and resolves without hitting the API", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DiscoverPage, { scope: null });
        s.loaded("results", { items: [] })
          .loaded("requests", { items: [] })
          .expect(Locator.text("Découvrir"))
          .toExist()
          .expect(HtmlLocator.label("Rechercher chez un fournisseur"))
          .toExist()
          .expect(
            Locator.text(
              "Cherche un titre ou un artiste chez un fournisseur. Rien n'est téléchargé sans ton clic.",
            ),
          )
          .toExist();
      }),
    ),
  );
});

test("discover: SearchDiscover layer returns empty items for blank q without network", async () => {
  const result = await Effect.runPromise(
    Effect.gen(function* () {
      const search = yield* SearchDiscover;
      return yield* search({ q: "   " });
    }).pipe(Effect.provide(SearchDiscover.layer), Effect.provide(Query.layer())),
  );
  expect(result).toEqual({ items: [] });
});

test("discover: search failure renders generic error with retry action", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DiscoverPage, { scope: null });
        s.loaded("results", { items: [] })
          .loaded("requests", { items: [] })
          .type(HtmlLocator.label("Rechercher chez un fournisseur"), "daft punk")
          .click(HtmlLocator.role("button", { name: "Chercher" }))
          .loadFailed(
            "results",
            new ApiFailure({ code: "upstream_failed", detail: "boom", status: 502 }),
          )
          .expect(Locator.text("Impossible de charger les données. Réessaie."))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Réessayer" }))
          .toExist();
      }),
    ),
  );
});

test("discover: provider_unavailable shows a plain French message", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DiscoverPage, { scope: null });
        s.loaded("results", { items: [] })
          .loaded("requests", { items: [] })
          .type(HtmlLocator.label("Rechercher chez un fournisseur"), "daft punk")
          .click(HtmlLocator.role("button", { name: "Chercher" }))
          .loadFailed(
            "results",
            new ApiFailure({ code: "provider_unavailable", detail: "", status: 503 }),
          )
          .expect(Locator.text("Aucun fournisseur n'est configuré sur ce serveur."))
          .toExist();
      }),
    ),
  );
});

test("discover: whitespace-only submit stays on empty state", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(DiscoverPage, { scope: null });
        s.loaded("results", { items: [] });
        s.loaded("requests", { items: [] });
        s.send(DiscoverPageMessage.UpdatedQuery({ query: "   " }));
        s.send(DiscoverPageMessage.SubmittedSearch());
        expect(s.model.submitted).toBe("");
      }),
    ),
  );
});

test("discover: distinguishes identical providerIds from different providers", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(DiscoverPage, { scope: null });
        s.loaded("results", { items: [] });
        s.loaded("requests", { items: [] });
        s.send(DiscoverPageMessage.UpdatedQuery({ query: "nuit" }));
        s.send(DiscoverPageMessage.SubmittedSearch());
        s.loaded("results", {
          items: [
            {
              provider: "qobuz",
              providerId: "42",
              title: "Nuit",
              artist: "QB9",
              album: "",
              durationMs: 180_000,
              isrc: null,
              year: null,
              coverUrl: null,
              qualityHint: null,
            },
            {
              provider: "deezer",
              providerId: "42",
              title: "Nuit",
              artist: "QB9",
              album: "LP",
              durationMs: 180_000,
              isrc: null,
              year: null,
              coverUrl: null,
              qualityHint: null,
            },
          ],
        });

        s.send(
          DiscoverPageMessage.ClickedAcquire({ provider: "deezer", providerId: "42" }),
        ).expectExact(AcquireTrack.make({ provider: "deezer", providerId: "42" }));
        expect(s.model.busy).toBe("deezer:42");
        s.resolve(AcquireTrack, DiscoverPageMessage.SucceededCreateRequest({ duplicate: false }));
        s.loaded("requests", { items: [] });
        s.resolve(ShowToast, Component.noop);
        expect(s.model.busy).toBe("");
      }),
    ),
  );
});
