import { For, Show, createSignal, onMount } from "solid-js";
import type { AssertionView, Tag } from "@sonar/api-client";
import { SonarApiError } from "@sonar/api-client";
import { api } from "../lib/client.ts";

type Target = { readonly type: "track" | "album" | "artist"; readonly id: string };

const errorText = (error: unknown): string =>
  error instanceof SonarApiError ? `${error.code} — ${error.detail}` : "Échec";

export function TagEditor(props: { target: Target }) {
  const [assertions, setAssertions] = createSignal<ReadonlyArray<AssertionView>>([]);
  const [tags, setTags] = createSignal<ReadonlyArray<Tag>>([]);
  const [manual, setManual] = createSignal<ReadonlyArray<string>>([]);
  const [choice, setChoice] = createSignal("");
  const [message, setMessage] = createSignal("");
  const [notice, setNotice] = createSignal("");

  const apply = (views: ReadonlyArray<AssertionView>) => {
    setAssertions(views);
    setManual(
      views
        .filter((view) => !view.inherited && view.source === "manual")
        .map((view) => view.tag.id),
    );
  };

  const load = async () => {
    try {
      const [views, list] = await Promise.all([
        listForTarget(props.target),
        api.tags.list({ limit: 200, sort: "facet" }),
      ]);
      apply(views.items);
      setTags(list.items);
    } catch (error) {
      setMessage(errorText(error));
    }
  };

  const save = async () => {
    setMessage("");
    setNotice("");
    try {
      const views = await replaceForTarget(
        props.target,
        manual().map((tagId) => ({ tagId, value: null })),
      );
      apply(views.items);
      setNotice("Tags enregistrés.");
    } catch (error) {
      setMessage(errorText(error));
    }
  };

  const add = () => {
    const tagId = choice();
    if (tagId.length === 0 || manual().includes(tagId)) return;
    setManual([...manual(), tagId]);
    setChoice("");
  };

  onMount(() => {
    void load();
  });

  const tagName = (tagId: string): string =>
    tags().find((tag) => tag.id === tagId)?.name ?? tagId.slice(0, 8);

  return (
    <div class="tag-editor">
      <div class="chips">
        <For each={assertions()}>
          {(view) => (
            <span class="chip" data-kind={view.tag.facet === "contexte" ? "ctx" : "gen"}>
              {view.tag.name}
              <Show when={view.source !== "manual"}> · {view.source}</Show>
              <Show when={view.inherited && view.via !== null}> · hérité ({view.via?.type})</Show>
            </span>
          )}
        </For>
        <Show when={assertions().length === 0}>
          <span class="muted">Aucun tag.</span>
        </Show>
      </div>

      <div class="chips">
        <For each={manual()}>
          {(tagId) => (
            <button
              type="button"
              class="chip"
              onClick={() => setManual(manual().filter((value) => value !== tagId))}
            >
              {tagName(tagId)} ×
            </button>
          )}
        </For>
      </div>

      <div class="inline-form">
        <select
          aria-label="Tag"
          value={choice()}
          onChange={(event) => setChoice(event.currentTarget.value)}
        >
          <option value="">Choisir un tag</option>
          <For each={tags().filter((tag) => !manual().includes(tag.id))}>
            {(tag) => (
              <option value={tag.id}>
                {tag.facet} · {tag.name}
              </option>
            )}
          </For>
        </select>
        <button type="button" class="link" onClick={add}>
          Ajouter
        </button>
        <button type="button" class="primary small" onClick={() => void save()}>
          Enregistrer
        </button>
      </div>

      <Show when={notice().length > 0}>
        <p class="muted">{notice()}</p>
      </Show>
      <Show when={message().length > 0}>
        <p class="error">{message()}</p>
      </Show>
    </div>
  );
}

const listForTarget = (target: Target) => {
  if (target.type === "album") return api.tags.forAlbum(target.id, false);
  if (target.type === "artist") return api.tags.forArtist(target.id, false);
  return api.tags.forTrack(target.id);
};

const replaceForTarget = (
  target: Target,
  assertions: ReadonlyArray<{ tagId: string; value: string | number | null }>,
) => {
  if (target.type === "album") return api.tags.replaceForAlbum(target.id, assertions);
  if (target.type === "artist") return api.tags.replaceForArtist(target.id, assertions);
  return api.tags.replaceForTrack(target.id, assertions);
};
