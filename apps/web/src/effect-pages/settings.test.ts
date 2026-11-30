import { Router } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import type { Scope } from "effect";
import { Effect, Redacted } from "effect";
import { expect, test } from "vitest";
import { AppRoute } from "../app-route.ts";
import {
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
        expect(ScrobblingValidation.validate(s.model.form).fields.token._tag).toBe("NotValidated");

        s.send(SettingsPageMessage.BlurredToken());
        expect(ScrobblingValidation.validate(s.model.form).fields.token).toMatchObject({
          _tag: "Invalid",
          errors: ["Colle ton token ListenBrainz."],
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
        s.send(SettingsPageMessage.UpdatedToken({ token: Redacted.make("x".repeat(513)) })).send(
          SettingsPageMessage.SubmittedToken(),
        );
        expect(s.pending).toEqual([]);
        expect(ScrobblingValidation.validate(s.model.form).fields.token).toMatchObject({
          _tag: "Invalid",
          errors: ["Le token ListenBrainz vaut au plus 512 caractères."],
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
        s.send(SettingsPageMessage.UpdatedToken({ token: Redacted.make("   ") })).send(
          SettingsPageMessage.SubmittedToken(),
        );
        expect(s.pending).toEqual([]);
      }),
    ),
  );
});

test("settings: a valid token is sent trimmed", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* Story.make(SettingsPage, {});
        s.loaded("status", status);
        s.send(SettingsPageMessage.UpdatedToken({ token: Redacted.make(" lb-token ") }))
          .send(SettingsPageMessage.SubmittedToken())
          .expectExact(
            SaveScrobblingSettings.make({ listenbrainzToken: Redacted.make("lb-token") }),
          )
          .resolve(SaveScrobblingSettings, SettingsPageMessage.SucceededSaveScrobbling());
        expect(s.model.notice).toBe("Enregistré.");
        expect(Redacted.value(s.model.form.values.token)).toBe("");
      }),
    ),
  );
});

test("scene: the token field keeps its label and shows its error", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(SettingsPage, {});
        s.loaded("status", status)
          .type(HtmlLocator.label("Token ListenBrainz"), "lb-token")
          .click(HtmlLocator.role("button", { name: "Enregistrer" }))
          .expectExact(
            SaveScrobblingSettings.make({ listenbrainzToken: Redacted.make("lb-token") }),
          )
          .resolve(SaveScrobblingSettings, SettingsPageMessage.SucceededSaveScrobbling())
          .expect(Locator.text("Enregistré."))
          .toHaveText("Enregistré.");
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
          .click(HtmlLocator.role("button", { name: "Enregistrer" }))
          .expect(Locator.text("Colle ton token ListenBrainz."))
          .toHaveText("Colle ton token ListenBrainz.")
          .expect(HtmlLocator.label("Token ListenBrainz"))
          .toHaveAttribute("aria-invalid", "true")
          .expect(HtmlLocator.label("Token ListenBrainz"))
          .toHaveAttribute("aria-describedby", "listenbrainz-hint listenbrainz-token-error");
      }),
    ),
  );
});
