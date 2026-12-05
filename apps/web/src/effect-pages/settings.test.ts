import { Component, Router } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import type { Scope } from "effect";
import { Effect, Redacted } from "effect";
import { expect, test } from "vitest";
import { AppRoute } from "../app-route.ts";
import { ShowToast } from "../lib/toast.ts";
import {
  ConnectLastfm,
  ExportLibrary,
  SaveScrobblingSettings,
  ScrobblingValidation,
  SettingsPage,
  SettingsPageMessage,
} from "./settings.ts";

const withRouter = (effect: Effect.Effect<void, never, Router.Router | Scope.Scope>) =>
  Effect.scoped(
    effect.pipe(
      Effect.provide(Router.memory({ routes: AppRoute, url: "http://localhost/settings" })),
    ),
  );

const status = {
  enabled: true,
  lastfmConnected: false,
  listenbrainzConnected: false,
  pendingScrobbles: 0,
};

test("settings: the ListenBrainz token is required once the field is left", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* Story.make(SettingsPage, {});
        s.loaded("status", status);
        s.loaded("version", { version: "1.0.0" });
        expect(ScrobblingValidation.validate(s.model.form).fields.token._tag).toBe("NotValidated");

        s.send(SettingsPageMessage.BlurredToken());
        expect(ScrobblingValidation.validate(s.model.form).fields.token).toMatchObject({
          _tag: "Invalid",
          errors: ["Colle ton jeton ListenBrainz."],
        });
      }),
    ),
  );
});

test("settings: a submit longer than the contract limit sends nothing", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* Story.make(SettingsPage, {});
        s.loaded("status", status);
        s.loaded("version", { version: "1.0.0" });
        s.send(SettingsPageMessage.UpdatedToken({ token: Redacted.make("x".repeat(513)) })).send(
          SettingsPageMessage.SubmittedToken(),
        );
        expect(s.pending).toEqual([]);
        expect(ScrobblingValidation.validate(s.model.form).fields.token).toMatchObject({
          _tag: "Invalid",
          errors: ["Le jeton ListenBrainz fait au plus 512 caractères."],
        });
      }),
    ),
  );
});

test("settings: a token made of spaces is refused", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* Story.make(SettingsPage, {});
        s.loaded("status", status);
        s.loaded("version", { version: "1.0.0" });
        s.send(SettingsPageMessage.UpdatedToken({ token: Redacted.make("   ") })).send(
          SettingsPageMessage.SubmittedToken(),
        );
        expect(s.pending).toEqual([]);
      }),
    ),
  );
});

test("settings: a valid token is sent trimmed and shows a toast on save", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* Story.make(SettingsPage, {});
        s.loaded("status", status);
        s.loaded("version", { version: "1.0.0" });
        s.send(SettingsPageMessage.UpdatedToken({ token: Redacted.make(" lb-token ") }))
          .send(SettingsPageMessage.SubmittedToken())
          .expectExact(
            SaveScrobblingSettings.make({ listenbrainzToken: Redacted.make("lb-token") }),
          )
          .resolve(SaveScrobblingSettings, SettingsPageMessage.SucceededSaveScrobbling())
          .expectExact(ShowToast.make({ message: "Réglage enregistré.", tone: "success" }))
          .resolve(ShowToast, Component.noop);
        expect(Redacted.value(s.model.form.values.token)).toBe("");
      }),
    ),
  );
});

test("scene: settings shows Account, Playback, Scrobble, Library, Extensions, About and hides env jargon", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(SettingsPage, {});
        s.loaded("status", status)
          .loaded("version", { version: "1.2.3" })
          .expect(Locator.text("Compte"))
          .toExist()
          .expect(Locator.text("Tu n'es pas connecté sur cet appareil."))
          .toExist()
          .expect(Locator.attr("href", "/login"))
          .toExist()
          .subscription(
            "settings-session",
            SettingsPageMessage.ChangedSession({ username: "owner", owner: true }),
          )
          .expect(Locator.text("Connecté en tant que owner"))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Se déconnecter" }))
          .toExist()
          .expect(Locator.text("Lecture"))
          .toExist()
          .expect(Locator.text("File d'attente"))
          .toBeAbsent()
          .expect(Locator.text("Bibliothèque"))
          .toExist()
          .expect(Locator.text("Imports"))
          .toExist()
          .expect(Locator.text("Hors-ligne"))
          .toExist()
          .expect(Locator.text("Extensions"))
          .toExist()
          .expect(Locator.text("À propos"))
          .toExist()
          .expect(Locator.text("v1.2.3"))
          .toExist()
          .click(HtmlLocator.role("button", { name: "Connecter Last.fm" }))
          .expectExact(ConnectLastfm.make())
          .resolve(ConnectLastfm, SettingsPageMessage.LastfmUnavailable())
          .expect(Locator.text("Last.fm n'est pas configuré sur ce serveur."))
          .toExist();
      }),
    ),
  );
});

test("settings: export shows a confirmation toast when completed", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* Story.make(SettingsPage, {});
        s.loaded("status", status);
        s.loaded("version", { version: "1.0.0" });
        s.send(SettingsPageMessage.ClickedExport())
          .expectExact(ExportLibrary.make())
          .resolve(ExportLibrary, SettingsPageMessage.CompletedExport())
          .expectExact(ShowToast.make({ message: "Export téléchargé.", tone: "success" }))
          .resolve(ShowToast, Component.noop);
      }),
    ),
  );
});

test("scene: an empty token submit shows its error on the field", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(SettingsPage, {});
        s.loaded("status", status)
          .loaded("version", { version: "1.0.0" })
          .click(HtmlLocator.role("button", { name: "Enregistrer" }))
          .expect(Locator.text("Colle ton jeton ListenBrainz."))
          .toHaveText("Colle ton jeton ListenBrainz.")
          .expect(HtmlLocator.label("Jeton ListenBrainz"))
          .toHaveAttribute("aria-invalid", "true")
          .expect(HtmlLocator.label("Jeton ListenBrainz"))
          .toHaveAttribute("aria-describedby", "listenbrainz-hint listenbrainz-token-error");
      }),
    ),
  );
});

test("scene: settings search filters sections and supports clear and empty-state reset", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(SettingsPage, {});
        s.loaded("status", status)
          .loaded("version", { version: "1.0.0" })
          .type(HtmlLocator.role("searchbox", { name: "Rechercher un réglage" }), "lastfm")
          .expect(Locator.text("1 réglage trouvé"))
          .toExist()
          .expect(Locator.text("Last.fm"))
          .toExist()
          .expect(Locator.text("ListenBrainz"))
          .toBeAbsent()
          .expect(Locator.text("Compte"))
          .toBeAbsent()
          .expect(Locator.text("Bibliothèque"))
          .toBeAbsent()
          .type(HtmlLocator.role("searchbox", { name: "Rechercher un réglage" }), "inexistant-xyz")
          .expect(Locator.text("Aucun réglage ne correspond à « inexistant-xyz »."))
          .toExist()
          .click(HtmlLocator.role("button", { name: "Afficher tous les réglages" }))
          .expect(Locator.text("Compte"))
          .toExist()
          .expect(Locator.text("Lecture"))
          .toExist()
          .expect(Locator.text("Bibliothèque"))
          .toExist();
      }),
    ),
  );
});

test("scene: only the owner sees Family, imports and the library export", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(SettingsPage, {});
        s.loaded("status", status)
          .loaded("version", { version: "1.0.0" })
          .subscription(
            "settings-session",
            SettingsPageMessage.ChangedSession({ username: "lea", owner: false }),
          )
          .expect(HtmlLocator.role("heading", { name: "Famille" }))
          .toBeAbsent()
          .expect(HtmlLocator.role("button", { name: "Exporter" }))
          .toBeAbsent()
          .expect(Locator.attr("href", "/imports"))
          .toBeAbsent()
          .expect(Locator.attr("href", "/offline"))
          .toExist()
          .subscription(
            "settings-session",
            SettingsPageMessage.ChangedSession({ username: "owner", owner: true }),
          )
          .expect(HtmlLocator.role("heading", { name: "Famille" }))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Exporter" }))
          .toExist()
          .expect(Locator.attr("href", "/imports"))
          .toExist();
      }),
    ),
  );
});

test("scene: searching for a Subsonic client keeps the Account section without the sign-in row", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(SettingsPage, {});
        s.loaded("status", status)
          .loaded("version", { version: "1.0.0" })
          .type(HtmlLocator.role("searchbox", { name: "Rechercher un réglage" }), "symfonium")
          .expect(Locator.text("1 réglage trouvé"))
          .toExist()
          .expect(Locator.text("Compte"))
          .toExist()
          .expect(Locator.text("Tu n'es pas connecté sur cet appareil."))
          .toBeAbsent()
          .expect(Locator.text("Lecture"))
          .toBeAbsent();
      }),
    ),
  );
});
