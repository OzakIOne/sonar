import { Command, Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { test } from "vitest";
import { ShowToast } from "../lib/toast.ts";
import { ListeningStats } from "./listening-stats.ts";
import { ApiFailure } from "./queries.ts";

type ListeningStatsMsg = Component.Message<typeof ListeningStats>;

const ResetListeningStats = Command.make("sonar/web/ResetListeningStats", {}, () =>
  Effect.succeed<ListeningStatsMsg>({ _tag: "CompletedReset" }),
);
const RetryListeningStats = Command.make("sonar/web/RetryListeningStats", {}, () =>
  Effect.succeed(Component.noop),
);

test("listening stats: zero plays hides reset button and last-track rows", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ListeningStats, {});
        s.loaded("summary", { plays: 0, lastTitle: null, updatedAt: null })
          .expect(Locator.text("Statistiques d'écoute"))
          .toExist()
          .expect(Locator.text("Écoutes enregistrées"))
          .toExist()
          .expect(Locator.text("0", { exact: true }))
          .toExist()
          .expect(Locator.attr("href", "/plugins"))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Remettre à zéro" }))
          .toBeAbsent()
          .expect(Locator.text("Dernier morceau"))
          .toBeAbsent()
          .expect(Locator.text("Mise à jour"))
          .toBeAbsent();
      }),
    ),
  );
});

test("listening stats: populated summary shows plays, last track, fallback dash and reset action", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ListeningStats, {});
        s.loaded("summary", {
          plays: 42,
          lastTitle: "Nuit Blanche",
          updatedAt: "not-a-date",
        })
          .expect(Locator.text("42", { exact: true }))
          .toExist()
          .expect(Locator.text("Dernier morceau"))
          .toExist()
          .expect(Locator.text("Nuit Blanche"))
          .toExist()
          .expect(Locator.text("Mise à jour"))
          .toExist()
          .expect(Locator.text("not-a-date"))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Remettre à zéro" }))
          .toBeDisabled(false);

        s.loaded("summary", {
          plays: 3,
          lastTitle: null,
          updatedAt: null,
        })
          .expect(Locator.text("—", { exact: true }))
          .toHaveCount(2);
      }),
    ),
  );
});

test("listening stats: reset dispatches command, disables button while running, and shows toast on failure", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ListeningStats, {});
        s.loaded("summary", {
          plays: 10,
          lastTitle: "Nuit Blanche",
          updatedAt: "2026-12-04T12:30:00Z",
        })
          .click(HtmlLocator.role("button", { name: "Remettre à zéro" }))
          .expectExact(ResetListeningStats)
          .expect(HtmlLocator.role("button", { name: "Remettre à zéro" }))
          .toBeDisabled()
          .resolve(ResetListeningStats, { _tag: "CompletedReset" })
          .expectNone();

        s.click(HtmlLocator.role("button", { name: "Remettre à zéro" }))
          .expectExact(ResetListeningStats)
          .resolve(ResetListeningStats, { _tag: "FailedReset" })
          .resolve(
            ShowToast.make({ message: "Remise à zéro impossible.", tone: "danger" }),
            Component.noop,
          );
      }),
    ),
  );
});

test("listening stats: load failure shows error and retry dispatches RetryListeningStats", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ListeningStats, {});
        s.loadFailed(
          "summary",
          new ApiFailure({ code: "network_error", detail: "offline", status: 0 }),
        )
          .expect(Locator.text("Impossible de charger les statistiques."))
          .toExist()
          .click(HtmlLocator.role("button", { name: "Réessayer" }))
          .expectExact(RetryListeningStats)
          .resolve(RetryListeningStats, Component.noop)
          .loaded("summary", { plays: 0, lastTitle: null, updatedAt: null })
          .expect(Locator.text("Écoutes enregistrées"))
          .toExist();
      }),
    ),
  );
});

test("listening stats story: ClickedReset and FailedReset issue expected commands", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(ListeningStats, {});
        s.loaded("summary", { plays: 5, lastTitle: "Soleil", updatedAt: null });

        s.send({ _tag: "ClickedReset" })
          .expectExact(ResetListeningStats)
          .resolve(ResetListeningStats, { _tag: "FailedReset" })
          .expectExact(ShowToast.make({ message: "Remise à zéro impossible.", tone: "danger" }))
          .resolve(ShowToast, Component.noop);
      }),
    ),
  );
});
