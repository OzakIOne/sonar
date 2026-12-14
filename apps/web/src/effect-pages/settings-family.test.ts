// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";
import { h } from "sigil/dom";
import { QueryClient } from "sigil/query";
import { Scene, label, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { Toasts, type ToastOptions } from "../lib/toast.ts";
import type { User } from "./schemas.ts";
import { FamilyAccountRow, SettingsFamily } from "./settings-family.ts";

const t = createTranslator("fr");

afterEach(() => {
  vi.restoreAllMocks();
});

const recordingToasts = () => {
  const shown: Array<ToastOptions> = [];
  const layer = Layer.succeed(Toasts, {
    show: (options) =>
      Effect.sync(() => {
        shown.push(options);
        return `toast-${shown.length}`;
      }),
    close: () => Effect.void,
    runAction: () => Effect.void,
    forget: () => Effect.void,
    entries: Stream.empty,
    actionLabels: Stream.empty,
  });
  return { shown, layer };
};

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

test("SettingsFamily: lists accounts, validates form, handles taken username and creates member", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.users, "list")
          .mockResolvedValueOnce(page([ownerAccount]))
          .mockResolvedValue(page([ownerAccount, memberAccount]));
        const createSpy = vi
          .spyOn(api.users, "create")
          .mockRejectedValueOnce(
            new SonarApiError({
              status: 409,
              code: "username_taken",
              detail: "taken",
              problem: {},
            }),
          )
          .mockResolvedValueOnce(memberAccount);
        const toasts = recordingToasts();

        const scene = yield* Scene.make(SettingsFamily(), {
          layers: [QueryClient.layer, toasts.layer],
        });

        yield* scene.expect(role("list", { name: t("family.list") })).toBeVisible;
        yield* scene.expect(text(t("family.empty"))).toBeVisible;

        yield* scene.click(role("button", { name: t("family.create.submit") }));
        expect(createSpy).not.toHaveBeenCalled();
        yield* scene
          .expect(label(t("family.create.username")))
          .toHaveAttribute("aria-invalid", "true");
        yield* scene.expect(text(t("family.username.required"))).toBeVisible;

        yield* scene.type(label(t("family.create.username")), " lea ");
        yield* scene.type(label(t("family.create.displayName")), "  ");
        yield* scene.type(label(t("family.create.password")), "provisoire");
        yield* scene.click(role("button", { name: t("family.create.submit") }));

        expect(createSpy).toHaveBeenCalledWith({
          username: "lea",
          password: "provisoire",
        });
        yield* scene.expect(text(t("family.username.taken"))).toBeVisible;

        yield* scene.type(label(t("family.create.username")), "lea2");
        yield* scene.type(label(t("family.create.displayName")), " Léa ");
        yield* scene.click(role("button", { name: t("family.create.submit") }));

        expect(createSpy).toHaveBeenLastCalledWith({
          username: "lea2",
          password: "provisoire",
          displayName: "Léa",
        });
        yield* scene.expect(label(t("family.create.username"))).toHaveValue("");
        yield* scene.expect(text(t("family.empty"))).toBeAbsent;
        expect(toasts.shown).toEqual([
          { message: t("family.create.done", { name: "Léa" }), tone: "success" },
        ]);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("FamilyAccountRow: rename and password reset validate then update user", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const updateSpy = vi
          .spyOn(api.users, "update")
          .mockResolvedValueOnce({ ...memberAccount, displayName: "Léa M." })
          .mockRejectedValueOnce(
            new SonarApiError({
              status: 401,
              code: "unauthenticated",
              detail: "nope",
              problem: {},
            }),
          );
        const toasts = recordingToasts();

        const scene = yield* Scene.make(h.ul(FamilyAccountRow(memberProps)), {
          layers: [QueryClient.layer, toasts.layer],
        });

        yield* scene.click(role("button", { name: t("family.rename.aria", { name: "Léa" }) }));
        yield* scene.type(label(t("family.rename.label", { name: "Léa" })), " Léa M. ");
        yield* scene.click(role("button", { name: t("family.rename.save") }));

        expect(updateSpy).toHaveBeenCalledWith(memberProps.id, { displayName: "Léa M." });

        yield* scene.click(role("button", { name: t("family.reset.aria", { name: "Léa" }) }));
        yield* scene.type(label(t("family.reset.label", { name: "Léa" })), "nouveau");
        yield* scene.click(role("button", { name: t("family.reset.save") }));

        expect(updateSpy).toHaveBeenLastCalledWith(memberProps.id, { password: "nouveau" });
        expect(toasts.shown).toEqual([
          { message: t("family.rename.done"), tone: "success" },
          { message: t("family.failed.signedOut"), tone: "danger" },
        ]);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("FamilyAccountRow: deletes a member only after confirmation", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const removeSpy = vi.spyOn(api.users, "remove").mockResolvedValue(undefined);
        const toasts = recordingToasts();

        const scene = yield* Scene.make(h.ul(FamilyAccountRow(memberProps)), {
          layers: [QueryClient.layer, toasts.layer],
        });

        yield* scene.expect(text(new RegExp(t("family.neverSeen")))).toBeVisible;
        yield* scene.expect(role("alertdialog")).toBeHidden;

        yield* scene.click(role("button", { name: t("family.delete.aria", { name: "Léa" }) }));
        yield* scene.expect(role("alertdialog")).toBeVisible;
        yield* scene.expect(text(t("family.delete.title", { name: "Léa" }))).toBeVisible;

        yield* scene.click(role("button", { name: t("family.delete.confirm") }));
        expect(removeSpy).toHaveBeenCalledWith(memberProps.id);
        expect(toasts.shown).toEqual([
          { message: t("family.delete.done", { name: "Léa" }), tone: "success" },
        ]);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("FamilyAccountRow: offers no action on the owner", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const toasts = recordingToasts();

        const scene = yield* Scene.make(
          h.ul(
            FamilyAccountRow({
              ...memberProps,
              id: ownerAccount.id,
              displayName: "Clément",
              role: "owner",
            }),
          ),
          { layers: [QueryClient.layer, toasts.layer] },
        );

        yield* scene.expect(role("button", { name: t("family.rename.aria", { name: "Clément" }) }))
          .toBeAbsent;
        yield* scene.expect(role("button", { name: t("family.delete.aria", { name: "Clément" }) }))
          .toBeAbsent;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
