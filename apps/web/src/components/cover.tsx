import { Show } from "solid-js";
import { api } from "../lib/client.ts";

export function Cover(props: { coverId: string | null; alt: string }) {
  return (
    <Show
      when={props.coverId}
      fallback={
        <div class="cover placeholder" aria-hidden="true">
          ♪
        </div>
      }
    >
      {(coverId) => (
        <img
          class="cover"
          src={api.urls.cover("album", coverId())}
          alt={props.alt}
          loading="lazy"
        />
      )}
    </Show>
  );
}
