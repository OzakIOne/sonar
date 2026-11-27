import { createFileRoute } from "@tanstack/solid-router";
import { For, Show, createSignal, onMount } from "solid-js";
import type { Tag } from "@sonar/api-client";
import { SonarApiError } from "@sonar/api-client";
import { api } from "../lib/client.ts";

export const Route = createFileRoute("/tags")({
  component: TagsPage,
});

function TagsPage() {
  const [tags, setTags] = createSignal<ReadonlyArray<Tag>>([]);
  const [message, setMessage] = createSignal("");

  onMount(async () => {
    try {
      const page = await api.tags.list({ limit: 200, sort: "facet" });
      setTags(page.items);
    } catch (error) {
      setMessage(
        error instanceof SonarApiError ? `${error.code} — ${error.detail}` : "Erreur inattendue",
      );
    }
  });

  return (
    <section>
      <h1>Tags</h1>
      <p class="sub">
        Structure réelle : facette, slug, alias, parents. L'édition arrive avec l'écran de curation.
      </p>
      <Show when={message().length > 0}>
        <p class="error">{message()}</p>
      </Show>
      <div class="panel">
        <Show when={tags().length === 0 && message().length === 0}>
          <p class="muted">Aucun tag pour l'instant.</p>
        </Show>
        <For each={tags()}>
          {(tag) => (
            <div class="row">
              <span class="chip" data-kind={tag.facet === "contexte" ? "ctx" : "gen"}>
                {tag.facet}
              </span>
              <div class="title">
                <span>{tag.name}</span>
                <small>
                  / {tag.slug} · {tag.aliases.length} alias · {tag.parents.length} parent(s)
                </small>
              </div>
              <span class="mono muted">{tag.valueType}</span>
            </div>
          )}
        </For>
      </div>
    </section>
  );
}
