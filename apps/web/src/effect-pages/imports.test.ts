import { Command, Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { ShowToast } from "../lib/toast.ts";
import { ImportsPage } from "./imports.ts";
import { ApiFailure } from "./queries.ts";

type ImportsMsg = Component.Message<typeof ImportsPage>;

const StartImport = Command.make("sonar/web/StartImport", {}, () =>
  Effect.succeed<ImportsMsg>({ _tag: "CompletedStartImport", importId: "" }),
);
const WatchImport = Command.make("sonar/web/WatchImport", {}, () =>
  Effect.succeed<ImportsMsg>({ _tag: "CompletedWatchImport", status: "succeeded" }),
);
const RetryImports = Command.make("sonar/web/RetryImports", {}, () =>
  Effect.succeed(Component.noop),
);

const emptyReports = { items: [], total: 0, limit: 20, offset: 0 };

test("imports: empty history renders instructions, form and empty state", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ImportsPage, {});
        s.loaded("reports", emptyReports)
          .expect(Locator.text("Imports"))
          .toExist()
          .expect(Locator.text("Importer un export YouTube Music"))
          .toExist()
          .expect(HtmlLocator.label("Chemin du fichier sur le serveur"))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Importer" }))
          .toExist()
          .expect(Locator.text("Aucun import pour l'instant."))
          .toExist();
      }),
    ),
  );
});

test("imports: populated history renders status chips, source label and stats summary", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ImportsPage, {});
        s.loaded("reports", {
          items: [
            {
              id: "00000000-0000-7000-8000-000000000001",
              source: "ytmusic",
              status: "succeeded",
              stats: { playlists: 2, tracks: 15, resolved: 14, skipped: 0 },
              reportId: "00000000-0000-7000-8000-000000000101",
              unresolved: [
                { title: "Inconnu", artist: "Artiste", album: null, reason: "not_found" },
              ],
            },
            {
              id: "00000000-0000-7000-8000-000000000002",
              source: "ytmusic",
              status: "running",
              stats: { playlists: 0, tracks: 0, resolved: 0, skipped: 0 },
              reportId: "00000000-0000-7000-8000-000000000102",
              unresolved: [],
            },
            {
              id: "00000000-0000-7000-8000-000000000003",
              source: "ytmusic",
              status: "failed",
              stats: { playlists: 0, tracks: 1, resolved: 1, skipped: 0 },
              reportId: "00000000-0000-7000-8000-000000000103",
              unresolved: [],
            },
          ],
          total: 3,
          limit: 20,
          offset: 0,
        })
          .expect(Locator.text("Aucun import pour l'instant."))
          .toBeAbsent()
          .expect(Locator.text("Terminé"))
          .toExist()
          .expect(Locator.text("En cours"))
          .toExist()
          .expect(Locator.text("Échec"))
          .toExist()
          .expect(Locator.attr("data-kind", "gen"))
          .toHaveCount(1)
          .expect(Locator.attr("data-kind", "ctx"))
          .toHaveCount(2)
          .expect(Locator.text("YouTube Music", { exact: true }))
          .toHaveCount(3)
          .expect(Locator.text("2 playlists · 15 pistes · 14 retrouvés · 1 introuvable"))
          .toExist()
          .expect(Locator.text("1 piste · 1 retrouvé"))
          .toExist();
      }),
    ),
  );
});

test("imports: load failure shows French error and retry dispatches RetryImports", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ImportsPage, {});
        s.loadFailed(
          "reports",
          new ApiFailure({ code: "network_error", detail: "down", status: 0 }),
        )
          .expect(Locator.text("Impossible de charger l'historique."))
          .toExist()
          .click(HtmlLocator.role("button", { name: "Réessayer" }))
          .expectExact(RetryImports)
          .resolve(RetryImports, Component.noop)
          .loaded("reports", emptyReports)
          .expect(Locator.text("Aucun import pour l'instant."))
          .toExist();
      }),
    ),
  );
});

test("imports: blank submit shows field validation error and typing clears it", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ImportsPage, {});
        s.loaded("reports", emptyReports)
          .type(HtmlLocator.label("Chemin du fichier sur le serveur"), "   ")
          .click(HtmlLocator.role("button", { name: "Importer" }))
          .expectNone()
          .expect(Locator.text("Indique le chemin du fichier."))
          .toExist()
          .expect(HtmlLocator.label("Chemin du fichier sur le serveur"))
          .toHaveAttribute("aria-invalid", "true");

        s.type(HtmlLocator.label("Chemin du fichier sur le serveur"), "/srv/imports/yt.json")
          .expect(Locator.text("Indique le chemin du fichier."))
          .toBeAbsent();
      }),
    ),
  );
});

test("imports: valid submit trims path, starts import, watches completion and shows toasts", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ImportsPage, {});
        s.loaded("reports", emptyReports)
          .type(HtmlLocator.label("Chemin du fichier sur le serveur"), "  /srv/imports/yt.json  ")
          .click(HtmlLocator.role("button", { name: "Importer" }))
          .expectExact(StartImport);

        expect(s.pending[0]?.command.args).toEqual({ takeoutPath: "/srv/imports/yt.json" });
        s.expect(HtmlLocator.role("button", { name: "Importer" })).toBeDisabled();

        s.resolve(StartImport, { _tag: "CompletedStartImport", importId: "imp-42" })
          .expect(HtmlLocator.label("Chemin du fichier sur le serveur"))
          .toHaveValue("")
          .resolve(ShowToast.make({ message: "Import lancé.", tone: "neutral" }), Component.noop);

        expect(s.pending[0]?.command.args).toEqual({ importId: "imp-42" });

        s.resolve(WatchImport, { _tag: "CompletedWatchImport", status: "succeeded" }).resolve(
          ShowToast.make({ message: "Import terminé.", tone: "success" }),
          Component.noop,
        );
      }),
    ),
  );
});

test("imports story: handles failed start, failed watch and failed import status toast", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(ImportsPage, {});
        s.loaded("reports", emptyReports);

        s.send({ _tag: "UpdatedPath", path: "/bad/path.json" }).expectNone();
        s.send({ _tag: "SubmittedImport" }).expectExact(StartImport).resolve(StartImport, {
          _tag: "FailedStartImport",
          message: "Fichier introuvable sur le serveur. Vérifie le chemin.",
        });
        expect(s.model.error).toBe("Fichier introuvable sur le serveur. Vérifie le chemin.");

        s.send({ _tag: "SubmittedImport" })
          .expectExact(StartImport)
          .resolve(StartImport, { _tag: "CompletedStartImport", importId: "imp-fail" })
          .resolve(ShowToast, Component.noop)
          .resolve(WatchImport, { _tag: "CompletedWatchImport", status: "failed" })
          .resolve(
            ShowToast.make({ message: "L'import a échoué.", tone: "danger" }),
            Component.noop,
          );

        s.send({ _tag: "UpdatedPath", path: "/srv/imports/other.json" }).expectNone();
        s.send({ _tag: "SubmittedImport" })
          .expectExact(StartImport)
          .resolve(StartImport, { _tag: "CompletedStartImport", importId: "imp-err" })
          .resolve(ShowToast, Component.noop)
          .resolve(WatchImport, {
            _tag: "FailedWatchImport",
            message: "Import impossible. Réessaie.",
          });
        expect(s.model.error).toBe("Import impossible. Réessaie.");
      }),
    ),
  );
});
