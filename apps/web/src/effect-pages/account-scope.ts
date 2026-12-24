import { Effect } from "effect";
import { For, type View, component } from "sigil/render";
import { fromStream } from "sigil/signal";
import { session } from "../lib/session.ts";

export const AccountScope = component(
  <Errors, Services>(props: {
    readonly children: (userId: string) => View<string, Errors, Services>;
  }) =>
    Effect.gen(function* () {
      const current = yield* fromStream(session.changes, session.state());
      return For({
        each: () => [current().user?.id ?? ""],
        children: (userId) => props.children(userId),
      });
    }),
);
