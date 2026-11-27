import { Show, createEffect, createSignal } from "solid-js";
import type { PlaylistResolveResult } from "@sonar/api-client";
import { SonarApiError } from "@sonar/api-client";
import { api } from "../lib/client.ts";
import { focusPlaylist, inspector } from "../lib/inspector.ts";

const examples = ["genre:rap-fr", "energie>=4", "contexte:soirée -version:live", "sort:-playCount"];

export function RuleEditor() {
  const [mode, setMode] = createSignal<"manual" | "auto" | "hybrid">("manual");
  const [rule, setRule] = createSignal("");
  const [message, setMessage] = createSignal("");
  const [preview, setPreview] = createSignal<PlaylistResolveResult | null>(null);

  createEffect(() => {
    const current = inspector.playlist();
    if (current === null) return;
    setMode(current.mode);
    setRule(current.rule ?? "");
    setPreview(null);
    setMessage("");
  });

  const save = async () => {
    const current = inspector.playlist();
    if (current === null) return;
    setMessage("");
    try {
      const updated = await api.playlists.update(current.id, {
        mode: mode(),
        rule: mode() === "manual" ? null : rule().trim(),
      });
      focusPlaylist(updated);
      setMessage("Règle enregistrée.");
    } catch (error) {
      setMessage(error instanceof SonarApiError ? `${error.code} — ${error.detail}` : "Échec");
    }
  };

  const resolve = async () => {
    const current = inspector.playlist();
    if (current === null) return;
    setMessage("");
    try {
      setPreview(await api.playlists.resolve(current.id));
    } catch (error) {
      setPreview(null);
      setMessage(error instanceof SonarApiError ? `${error.code} — ${error.detail}` : "Échec");
    }
  };

  return (
    <Show
      when={inspector.playlist()}
      fallback={
        <div class="inspector-empty">
          <p class="muted">Sélectionne une playlist pour éditer sa règle.</p>
          <p class="mono muted">auto · hybrid · pins · exclusions</p>
        </div>
      }
    >
      {(playlist) => (
        <div class="inspector-body">
          <header>
            <span class="chip" data-kind={mode() === "manual" ? "gen" : "ctx"}>
              {mode()}
            </span>
            <strong>{playlist().name}</strong>
          </header>

          <label class="field">
            Mode
            <select
              value={mode()}
              onChange={(event) =>
                setMode(event.currentTarget.value as "manual" | "auto" | "hybrid")
              }
            >
              <option value="manual">manuelle</option>
              <option value="auto">automatique</option>
              <option value="hybrid">hybride</option>
            </select>
          </label>

          <label class="field">
            Règle DSL
            <textarea
              rows={5}
              value={rule()}
              disabled={mode() === "manual"}
              onInput={(event) => setRule(event.currentTarget.value)}
              placeholder="genre:rap-fr -version:live sort:-addedAt"
            />
          </label>

          <div class="chips">
            {examples.map((example) => (
              <button type="button" class="chip" onClick={() => setRule(example)}>
                {example}
              </button>
            ))}
          </div>

          <div class="actions">
            <button type="button" class="primary small" onClick={() => void save()}>
              Enregistrer
            </button>
            <button type="button" class="link" onClick={() => void resolve()}>
              Aperçu
            </button>
          </div>

          <Show when={preview()}>
            {(value) => (
              <p class="mono muted">
                {value().itemCount} pistes · {Math.round(value().durationMs / 1000)}s · non
                enregistré
              </p>
            )}
          </Show>

          <Show when={message().length > 0}>
            <p class="error">{message()}</p>
          </Show>
        </div>
      )}
    </Show>
  );
}
