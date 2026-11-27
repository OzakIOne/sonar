import { createSignal } from "solid-js";
import type { Track } from "@sonar/api-client";
import { offline } from "../lib/offline.ts";

export function DownloadButton(props: { track: Track }) {
  const [downloaded, setDownloaded] = createSignal(offline.isDownloaded(props.track.id));
  const [busy, setBusy] = createSignal(false);

  const toggle = async () => {
    if (busy()) return;
    setBusy(true);
    try {
      if (downloaded()) {
        await offline.remove(props.track.id);
        setDownloaded(false);
      } else {
        await offline.download(props.track);
        setDownloaded(true);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      class="download"
      aria-label={downloaded() ? "Retirer du hors-ligne" : "Garder hors-ligne"}
      disabled={busy()}
      onClick={() => void toggle()}
    >
      {downloaded() ? "✓" : "⤓"}
    </button>
  );
}
