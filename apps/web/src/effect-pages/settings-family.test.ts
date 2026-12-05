import { Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { createTranslator } from "@sonar/i18n";
import { Effect, Redacted } from "effect";
import type { User } from "./schemas.ts";
import { expect, test } from "vitest";
import { ShowToast } from "../lib/toast.ts";
import {
  CreateMember,
  CreateMemberValidation,
  DeleteMember,
  FamilyAccountMessage,
  FamilyAccountRow,
  RenameMember,
  ResetMemberPassword,
  SettingsFamily,
  SettingsFamilyMessage,
} from "./settings-family.ts";

const t = createTranslator("fr");

type Account = typeof User.Type;

const ownerAccount: Account = {
  id: "01a24381-0000-7000-8000-000000000001",
  username: "owner",
  displayName: "Clément",
  role: "owner",
  createdAt: "2026-01-01T00:00:00Z",
  lastSeenAt: "2026-12-01T10:00:00Z",
  scrobbling: { lastfmConnected: false, listenbrainzConnected: false },
};

const memberAccount: Account = {
  ...ownerAccount,
  id: "01a24381-0000-7000-8000-000000000002",
  username: "lea",
  displayName: "Léa",
  role: "member",
  lastSeenAt: null,
};

const memberProps = {
  id: memberAccount.id,
  username: memberAccount.username,
  displayName: memberAccount.displayName,
  role: memberAccount.role,
  lastSeenAt: null,
};

const page = (items: ReadonlyArray<Account>) => ({
  items: [...items],
  total: items.length,
  limit: 200,
  offset: 0,
});

test("SettingsFamily: an invalid form sends nothing and shows every field error", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(SettingsFamily, {});
        s.loaded("accounts", page([ownerAccount]));
        s.send(SettingsFamilyMessage.UpdatedField({ name: "username", value: "x".repeat(65) }))
          .send(SettingsFamilyMessage.UpdatedField({ name: "displayName", value: "y".repeat(129) }))
          .send(SettingsFamilyMessage.SubmittedCreate());
        expect(s.pending).toEqual([]);
        const { fields } = CreateMemberValidation.validate(s.model.form);
        expect(fields.username).toMatchObject({ errors: [t("family.username.tooLong")] });
        expect(fields.displayName).toMatchObject({ errors: [t("family.displayName.tooLong")] });
        expect(fields.password).toMatchObject({ errors: [t("family.password.required")] });
      }),
    ),
  );
});

test("SettingsFamily: a valid form creates a trimmed member and a taken username lands on its field", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(SettingsFamily, {});
        const password = Redacted.make("provisoire");
        s.loaded("accounts", page([ownerAccount]))
          .send(SettingsFamilyMessage.UpdatedField({ name: "username", value: " lea " }))
          .send(SettingsFamilyMessage.UpdatedField({ name: "displayName", value: "  " }))
          .send(SettingsFamilyMessage.UpdatedPassword({ value: password }))
          .send(SettingsFamilyMessage.SubmittedCreate())
          .expectExact(CreateMember.make({ username: "lea", displayName: null, password }))
          .resolve(CreateMember, SettingsFamilyMessage.FailedCreate({ taken: true }));
        expect(CreateMemberValidation.validate(s.model.form).fields.username).toMatchObject({
          _tag: "Invalid",
          errors: [t("family.username.taken")],
        });

        s.send(SettingsFamilyMessage.UpdatedField({ name: "username", value: "lea2" }))
          .send(SettingsFamilyMessage.UpdatedField({ name: "displayName", value: " Léa " }))
          .send(SettingsFamilyMessage.SubmittedCreate())
          .expectExact(CreateMember.make({ username: "lea2", displayName: "Léa", password }))
          .resolve(CreateMember, SettingsFamilyMessage.SucceededCreate({ name: "Léa" }))
          .expectExact(
            ShowToast.make({ message: t("family.create.done", { name: "Léa" }), tone: "success" }),
          )
          .resolve(ShowToast, Component.noop);
        expect(s.model.form.values.username).toBe("");
        expect(Redacted.value(s.model.form.values.password)).toBe("");
      }),
    ),
  );
});

test("scene: SettingsFamily lists accounts and invites the first member", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(SettingsFamily, {});
        s.loaded("accounts", page([ownerAccount]))
          .expect(HtmlLocator.role("list", { name: t("family.list") }))
          .toExist()
          .expect(Locator.text(t("family.empty")))
          .toExist()
          .click(HtmlLocator.role("button", { name: t("family.create.submit") }))
          .expect(HtmlLocator.label(t("family.create.username")))
          .toHaveAttribute("aria-invalid", "true")
          .expect(Locator.text(t("family.username.required")))
          .toExist()
          .loaded("accounts", page([ownerAccount, memberAccount]))
          .expect(Locator.text(t("family.empty")))
          .toBeAbsent();
      }),
    ),
  );
});

test("FamilyAccountRow: rename and password reset validate then run their command", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(FamilyAccountRow, memberProps);
        s.send(FamilyAccountMessage.ClickedRename());
        expect(s.model.rename.values.displayName).toBe("Léa");
        s.send(FamilyAccountMessage.UpdatedDisplayName({ value: "   " })).send(
          FamilyAccountMessage.SubmittedRename(),
        );
        expect(s.pending).toEqual([]);
        s.send(FamilyAccountMessage.UpdatedDisplayName({ value: " Léa M. " }))
          .send(FamilyAccountMessage.SubmittedRename())
          .expectExact(RenameMember.make({ userId: memberProps.id, displayName: "Léa M." }))
          .resolve(RenameMember, FamilyAccountMessage.SucceededRename())
          .expectExact(ShowToast.make({ message: t("family.rename.done"), tone: "success" }))
          .resolve(ShowToast, Component.noop);
        expect(s.model.editing).toBe("none");

        const password = Redacted.make("nouveau");
        s.send(FamilyAccountMessage.ClickedReset())
          .send(FamilyAccountMessage.SubmittedReset())
          .send(FamilyAccountMessage.UpdatedPassword({ value: password }))
          .send(FamilyAccountMessage.SubmittedReset())
          .expectExact(ResetMemberPassword.make({ userId: memberProps.id, password }))
          .resolve(ResetMemberPassword, FamilyAccountMessage.FailedReset({ code: "invalid_body" }))
          .expectExact(ShowToast.make({ message: t("family.reset.failed"), tone: "danger" }))
          .resolve(ShowToast, Component.noop);
        expect(s.model.editing).toBe("reset");
        s.send(FamilyAccountMessage.SubmittedReset())
          .expectExact(ResetMemberPassword.make({ userId: memberProps.id, password }))
          .resolve(
            ResetMemberPassword,
            FamilyAccountMessage.FailedReset({ code: "unauthenticated" }),
          )
          .expectExact(ShowToast.make({ message: t("family.failed.signedOut"), tone: "danger" }))
          .resolve(ShowToast, Component.noop);
      }),
    ),
  );
});

test("scene: FamilyAccountRow deletes a member only after confirmation", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(FamilyAccountRow, memberProps);
        const dialogTitle = Locator.text(t("family.delete.title", { name: "Léa" }));
        s.expect(Locator.text(t("family.neverSeen"), { exact: false }))
          .toExist()
          .expect(dialogTitle)
          .toBeAbsent()
          .click(HtmlLocator.role("button", { name: t("family.delete.aria", { name: "Léa" }) }))
          .expect(dialogTitle)
          .toExist()
          .click(HtmlLocator.role("button", { name: t("family.delete.confirm") }))
          .expectExact(DeleteMember.make({ userId: memberProps.id }))
          .resolve(DeleteMember, FamilyAccountMessage.SucceededDelete())
          .expectExact(
            ShowToast.make({ message: t("family.delete.done", { name: "Léa" }), tone: "success" }),
          )
          .resolve(ShowToast, Component.noop);
      }),
    ),
  );
});

test("FamilyAccountRow: deleting an account that no longer exists says so", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(FamilyAccountRow, memberProps);
        s.send(FamilyAccountMessage.ClickedDelete())
          .send(FamilyAccountMessage.ConfirmedDelete())
          .expectExact(DeleteMember.make({ userId: memberProps.id }))
          .resolve(DeleteMember, FamilyAccountMessage.FailedDelete({ code: "user_not_found" }))
          .expectExact(
            ShowToast.make({
              message: t("family.failed.missing", { name: "Léa" }),
              tone: "danger",
            }),
          )
          .resolve(ShowToast, Component.noop);
      }),
    ),
  );
});

test("FamilyAccountRow: canceling the deletion closes the dialog without a command", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(FamilyAccountRow, memberProps);
        s.send(FamilyAccountMessage.ClickedDelete()).send(FamilyAccountMessage.CanceledDelete());
        expect(s.pending).toEqual([]);
        expect(s.model.confirmingDelete).toBe(false);
      }),
    ),
  );
});

test("scene: FamilyAccountRow offers no action on the owner", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(FamilyAccountRow, {
          ...memberProps,
          id: ownerAccount.id,
          displayName: "Clément",
          role: "owner",
        });
        s.expect(HtmlLocator.role("button", { name: t("family.rename.aria", { name: "Clément" }) }))
          .toBeAbsent()
          .expect(
            HtmlLocator.role("button", { name: t("family.delete.aria", { name: "Clément" }) }),
          )
          .toBeAbsent();
      }),
    ),
  );
});
