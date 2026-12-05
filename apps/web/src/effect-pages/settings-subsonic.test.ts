import { Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { createTranslator } from "@sonar/i18n";
import { Effect, Redacted } from "effect";
import { expect, test } from "vitest";
import { ShowToast } from "../lib/toast.ts";
import { ApiFailure } from "./queries.ts";
import type { SubsonicSettings } from "./schemas.ts";
import {
  CopySubsonicPassword,
  GenerateSubsonicPassword,
  RevokeSubsonicPassword,
  SettingsSubsonic,
  SettingsSubsonicMessage,
} from "./settings-subsonic.ts";

const t = createTranslator("fr");
const notConfigured: typeof SubsonicSettings.Type = {
  configured: false,
  username: "owner",
  restPath: "/rest",
  createdAt: null,
};
const configured: typeof SubsonicSettings.Type = {
  ...notConfigured,
  configured: true,
  createdAt: "2026-12-04T10:00:00.000Z",
};
const secret = "abcdefghijklmnopqrstuvwx";

test("scene: an account without a Subsonic password shows the server, the user and Générer", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(SettingsSubsonic, {});
        s.loaded("origin", "https://sonar.example")
          .loaded("settings", notConfigured)
          .expect(Locator.text(t("settings.subsonic.title")))
          .toExist()
          .expect(Locator.text("https://sonar.example"))
          .toExist()
          .expect(Locator.text("owner"))
          .toExist()
          .expect(HtmlLocator.role("status"))
          .toHaveText(t("settings.subsonic.notConfigured"))
          .expect(HtmlLocator.role("button", { name: t("settings.subsonic.revoke") }))
          .toBeAbsent()
          .click(HtmlLocator.role("button", { name: t("settings.subsonic.generate") }))
          .expectExact(GenerateSubsonicPassword.make({}))
          .resolve(
            GenerateSubsonicPassword,
            SettingsSubsonicMessage.Generated({ password: Redacted.make(secret) }),
          )
          .expectExact(
            ShowToast.make({ message: t("settings.subsonic.generated"), tone: "success" }),
          )
          .resolve(ShowToast, Component.noop)
          .expect(Locator.text(secret))
          .toExist()
          .expect(Locator.text(t("settings.subsonic.onceWarning")))
          .toExist()
          .click(HtmlLocator.role("button", { name: t("settings.subsonic.copy") }))
          .expectExact(CopySubsonicPassword.make({ password: Redacted.make(secret) }))
          .resolve(CopySubsonicPassword, SettingsSubsonicMessage.Copied())
          .expectExact(ShowToast.make({ message: t("settings.subsonic.copied"), tone: "success" }))
          .resolve(ShowToast, Component.noop);
      }),
    ),
  );
});

test("settings-subsonic: the generated password is shown once and never kept in plain text", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(SettingsSubsonic, {});
        s.loaded("origin", "https://sonar.example");
        s.loaded("settings", notConfigured);
        s.send(SettingsSubsonicMessage.ClickedGenerate())
          .expectExact(GenerateSubsonicPassword.make({}))
          .resolve(
            GenerateSubsonicPassword,
            SettingsSubsonicMessage.Generated({ password: Redacted.make(secret) }),
          )
          .resolve(ShowToast, Component.noop);
        expect(s.model.password === null ? null : Redacted.value(s.model.password)).toBe(secret);
        expect(JSON.stringify(s.model)).not.toContain(secret);

        s.loaded("settings", configured);
        s.send(SettingsSubsonicMessage.ClickedGenerate()).expectNone();
        expect(s.model.confirming).toBe("regenerate");
        s.send(SettingsSubsonicMessage.ConfirmedRegenerate()).expectExact(
          GenerateSubsonicPassword.make({}),
        );
        expect(s.model.password).toBeNull();
        expect(s.model.confirming).toBeNull();
        s.resolve(
          GenerateSubsonicPassword,
          SettingsSubsonicMessage.Generated({
            password: Redacted.make("zyxwvutsrqponmlkjihgfedc"),
          }),
        ).resolve(ShowToast, Component.noop);
        expect(s.model.password === null ? null : Redacted.value(s.model.password)).toBe(
          "zyxwvutsrqponmlkjihgfedc",
        );
      }),
    ),
  );
});

test("scene: revoking asks for confirmation and clears the displayed password", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(SettingsSubsonic, {});
        s.loaded("origin", "https://sonar.example")
          .loaded("settings", configured)
          .expect(HtmlLocator.role("status"))
          .toHaveText(/^Généré le 4 déc\. 2026, \d{2}:00$/)
          .click(HtmlLocator.role("button", { name: t("settings.subsonic.regenerate") }))
          .expectNone()
          .expect(Locator.text(t("settings.subsonic.regenerateTitle")))
          .toExist()
          .click(HtmlLocator.role("button", { name: t("settings.subsonic.confirmRegenerate") }))
          .expectExact(GenerateSubsonicPassword.make({}))
          .resolve(
            GenerateSubsonicPassword,
            SettingsSubsonicMessage.Generated({ password: Redacted.make(secret) }),
          )
          .resolve(ShowToast, Component.noop)
          .expect(Locator.text(secret))
          .toExist()
          .click(HtmlLocator.role("button", { name: t("settings.subsonic.revoke") }))
          .expectNone()
          .expect(Locator.text(t("settings.subsonic.revokeTitle")))
          .toExist()
          .click(HtmlLocator.role("button", { name: t("settings.subsonic.confirmRevoke") }))
          .expectExact(RevokeSubsonicPassword.make({}))
          .expect(Locator.text(secret))
          .toBeAbsent()
          .resolve(RevokeSubsonicPassword, SettingsSubsonicMessage.Revoked())
          .expectExact(ShowToast.make({ message: t("settings.subsonic.revoked"), tone: "success" }))
          .resolve(ShowToast, Component.noop)
          .loaded("settings", notConfigured)
          .expect(HtmlLocator.role("status"))
          .toHaveText(t("settings.subsonic.notConfigured"));
      }),
    ),
  );
});

test("settings-subsonic: failures end in a danger toast and keep nothing secret", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(SettingsSubsonic, {});
        s.loaded("origin", "https://sonar.example");
        s.loaded("settings", notConfigured);
        s.send(SettingsSubsonicMessage.ClickedGenerate())
          .resolve(GenerateSubsonicPassword, SettingsSubsonicMessage.FailedGenerate())
          .expectExact(
            ShowToast.make({ message: t("settings.subsonic.generateFailed"), tone: "danger" }),
          )
          .resolve(ShowToast, Component.noop);
        expect(s.model.password).toBeNull();

        s.send(SettingsSubsonicMessage.ClickedRevoke())
          .send(SettingsSubsonicMessage.ConfirmedRevoke())
          .resolve(RevokeSubsonicPassword, SettingsSubsonicMessage.FailedRevoke())
          .expectExact(
            ShowToast.make({ message: t("settings.subsonic.revokeFailed"), tone: "danger" }),
          )
          .resolve(ShowToast, Component.noop);

        s.send(SettingsSubsonicMessage.ClickedCopy()).expectNone();
      }),
    ),
  );
});

test("scene: a failed load offers a retry", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(SettingsSubsonic, {});
        s.loaded("origin", "https://sonar.example")
          .loadFailed("settings", new ApiFailure({ code: "internal", detail: "boom", status: 500 }))
          .expect(Locator.text(t("settings.subsonic.loadFailed")))
          .toExist();
      }),
    ),
  );
});
