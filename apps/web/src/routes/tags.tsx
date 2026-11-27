import { createFileRoute } from "@tanstack/solid-router";
import { For, Show, createSignal, onMount } from "solid-js";
import type { Facet, Tag } from "@sonar/api-client";
import { SonarApiError } from "@sonar/api-client";
import { api } from "../lib/client.ts";

export const Route = createFileRoute("/tags")({
  component: TagsPage,
});

const errorText = (error: unknown): string =>
  error instanceof SonarApiError ? `${error.code} — ${error.detail}` : "Échec";

function TagsPage() {
  const [tags, setTags] = createSignal<ReadonlyArray<Tag>>([]);
  const [facets, setFacets] = createSignal<ReadonlyArray<Facet>>([]);
  const [selected, setSelected] = createSignal<Tag | null>(null);
  const [message, setMessage] = createSignal("");
  const [notice, setNotice] = createSignal("");
  const [name, setName] = createSignal("");
  const [color, setColor] = createSignal("");
  const [alias, setAlias] = createSignal("");
  const [parentId, setParentId] = createSignal("");
  const [newFacet, setNewFacet] = createSignal("genre");
  const [newSlug, setNewSlug] = createSignal("");
  const [newName, setNewName] = createSignal("");

  const load = async () => {
    try {
      const [page, facetList] = await Promise.all([
        api.tags.list({ limit: 200, sort: "facet" }),
        api.tags.facets(),
      ]);
      setTags(page.items);
      setFacets(facetList.items);
    } catch (error) {
      setMessage(errorText(error));
    }
  };

  const select = (tag: Tag) => {
    setSelected(tag);
    setName(tag.name);
    setColor(tag.color ?? "");
    setAlias("");
    setParentId("");
    setNotice("");
  };

  const run = async (action: () => Promise<Tag | void>) => {
    setMessage("");
    setNotice("");
    try {
      const updated = await action();
      await load();
      if (updated !== undefined) select(updated);
      else setSelected(null);
      setNotice("Enregistré.");
    } catch (error) {
      setMessage(errorText(error));
    }
  };

  const save = () =>
    run(async () => {
      const tag = selected();
      if (tag === null) return;
      return api.tags.update(tag.id, {
        name: name().trim(),
        color: color().trim().length > 0 ? color().trim() : null,
      });
    });

  const addAlias = () =>
    run(async () => {
      const tag = selected();
      if (tag === null || alias().trim().length === 0) return;
      return api.tags.addAlias(tag.id, alias().trim());
    });

  const removeAlias = (value: string) =>
    run(async () => {
      const tag = selected();
      if (tag === null) return;
      await api.tags.removeAlias(tag.id, value);
      return api.tags.tag(tag.id);
    });

  const addParent = () =>
    run(async () => {
      const tag = selected();
      if (tag === null || parentId().length === 0) return;
      const parents = [...tag.parents, parentId()];
      return api.tags.replaceParents(tag.id, parents);
    });

  const removeParent = (id: string) =>
    run(async () => {
      const tag = selected();
      if (tag === null) return;
      return api.tags.replaceParents(
        tag.id,
        tag.parents.filter((parent) => parent !== id),
      );
    });

  const removeTag = () =>
    run(async () => {
      const tag = selected();
      if (tag === null) return;
      await api.tags.remove(tag.id);
      return undefined;
    });

  const create = async (event: SubmitEvent) => {
    event.preventDefault();
    setMessage("");
    try {
      const tag = await api.tags.create({
        facet: newFacet(),
        slug: newSlug().trim(),
        name: newName().trim(),
      });
      setNewSlug("");
      setNewName("");
      await load();
      select(tag);
      setNotice("Tag créé.");
    } catch (error) {
      setMessage(errorText(error));
    }
  };

  onMount(() => {
    void load();
  });

  return (
    <section>
      <h1>Tags</h1>
      <p class="sub">
        Structure du contrat : facette, slug, alias, parents multiples. Les alias se résolvent en
        recherche, les parents en substitution transitive.
      </p>

      <Show when={message().length > 0}>
        <p class="error">{message()}</p>
      </Show>
      <Show when={notice().length > 0}>
        <p class="muted">{notice()}</p>
      </Show>

      <div class="two-col">
        <div class="panel">
          <Show when={tags().length === 0}>
            <p class="muted">Aucun tag.</p>
          </Show>
          <For each={tags()}>
            {(tag) => (
              <button
                type="button"
                class="row row-button"
                classList={{ selected: selected()?.id === tag.id }}
                onClick={() => select(tag)}
              >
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
              </button>
            )}
          </For>
        </div>

        <div>
          <Show
            when={selected()}
            fallback={<div class="panel muted">Sélectionne un tag pour l'éditer.</div>}
          >
            {(tag) => (
              <div class="panel">
                <h2>Éditer « {tag().name} »</h2>
                <div class="inline-form">
                  <input
                    value={name()}
                    onInput={(event) => setName(event.currentTarget.value)}
                    aria-label="Nom"
                  />
                  <input
                    value={color()}
                    placeholder="#7c9cff"
                    onInput={(event) => setColor(event.currentTarget.value)}
                    aria-label="Couleur"
                  />
                  <button type="button" class="primary" onClick={() => void save()}>
                    Enregistrer
                  </button>
                </div>

                <h3>Alias</h3>
                <div class="chips">
                  <For each={tag().aliases}>
                    {(value) => (
                      <button type="button" class="chip" onClick={() => void removeAlias(value)}>
                        {value} ×
                      </button>
                    )}
                  </For>
                  <Show when={tag().aliases.length === 0}>
                    <span class="muted">Aucun alias.</span>
                  </Show>
                </div>
                <div class="inline-form">
                  <input
                    placeholder="nouvel alias"
                    value={alias()}
                    onInput={(event) => setAlias(event.currentTarget.value)}
                  />
                  <button type="button" class="link" onClick={() => void addAlias()}>
                    Ajouter
                  </button>
                </div>

                <h3>Parents</h3>
                <div class="chips">
                  <For each={tag().parents}>
                    {(parent) => (
                      <button type="button" class="chip" onClick={() => void removeParent(parent)}>
                        {tags().find((candidate) => candidate.id === parent)?.name ?? parent} ×
                      </button>
                    )}
                  </For>
                  <Show when={tag().parents.length === 0}>
                    <span class="muted">Aucun parent.</span>
                  </Show>
                </div>
                <div class="inline-form">
                  <select
                    value={parentId()}
                    onChange={(event) => setParentId(event.currentTarget.value)}
                  >
                    <option value="">Choisir un parent</option>
                    <For each={tags().filter((candidate) => candidate.id !== tag().id)}>
                      {(candidate) => (
                        <option value={candidate.id}>
                          {candidate.facet} · {candidate.name}
                        </option>
                      )}
                    </For>
                  </select>
                  <button type="button" class="link" onClick={() => void addParent()}>
                    Ajouter
                  </button>
                </div>

                <p>
                  <button type="button" class="link danger" onClick={() => void removeTag()}>
                    Supprimer ce tag
                  </button>
                </p>
              </div>
            )}
          </Show>

          <form class="panel" onSubmit={create}>
            <h2>Nouveau tag</h2>
            <div class="inline-form">
              <select
                aria-label="Facette"
                value={newFacet()}
                onChange={(event) => setNewFacet(event.currentTarget.value)}
              >
                <For each={facets()}>
                  {(facet) => <option value={facet.name}>{facet.name}</option>}
                </For>
              </select>
              <input
                placeholder="slug"
                value={newSlug()}
                onInput={(event) => setNewSlug(event.currentTarget.value)}
              />
              <input
                placeholder="nom"
                value={newName()}
                onInput={(event) => setNewName(event.currentTarget.value)}
              />
              <button type="submit" class="primary">
                Créer
              </button>
            </div>
          </form>
        </div>
      </div>
    </section>
  );
}
