import { Effect, FiberSet, Option } from "effect";
import { h } from "sigil/dom";
import { component } from "sigil/render";
import { Router } from "sigil/router";
import { onCleanup } from "sigil/signal";

const opensElsewhere = (event: MouseEvent): boolean =>
  event.defaultPrevented ||
  event.button !== 0 ||
  event.metaKey ||
  event.ctrlKey ||
  event.shiftKey ||
  event.altKey;

const sameDocumentAnchor = (event: MouseEvent): HTMLAnchorElement | null => {
  const target = event.target;
  if (!(target instanceof Element)) return null;
  const anchor = target.closest("a[href]");
  if (!(anchor instanceof HTMLAnchorElement)) return null;
  if (anchor.target !== "" && anchor.target !== "_self") return null;
  if (anchor.hasAttribute("download")) return null;
  if (anchor.origin !== globalThis.location.origin) return null;
  return anchor;
};

export const InternalLinks = component(() =>
  Effect.gen(function* () {
    const router = yield* Router;
    const run = yield* FiberSet.makeRuntime();
    const doc = globalThis.document;
    if (doc !== undefined) {
      const onClick = (event: MouseEvent) => {
        if (opensElsewhere(event)) return;
        const anchor = sameDocumentAnchor(event);
        if (anchor === null) return;
        const parsed = router.parse(`${anchor.pathname}${anchor.search}${anchor.hash}`);
        if (Option.isNone(parsed)) return;
        event.preventDefault();
        void run(
          router.navigate(parsed.value.route, {
            params: parsed.value.params,
            search: parsed.value.search,
            hash: parsed.value.hash,
          }),
        );
      };
      doc.addEventListener("click", onClick);
      onCleanup(() => {
        doc.removeEventListener("click", onClick);
      });
    }
    return h.span({ hidden: true });
  }),
);
