import type { PluginModule } from "../../packages/contract/src/plugin.ts";
import { librefmScrobbler } from "./librefm.ts";
import { listenbrainzScrobbler } from "./listenbrainz.ts";

const plugin = {
  scrobblers: {
    librefm: librefmScrobbler,
    rocksky: listenbrainzScrobbler({
      defaultAddress: "https://audioscrobbler.rocksky.app",
      path: "",
      duration: "milliseconds",
    }),
    maloja: listenbrainzScrobbler({
      path: "/apis/listenbrainz",
      duration: "seconds",
      duplicateStatus: 409,
    }),
    koito: listenbrainzScrobbler({ path: "/apis/listenbrainz", duration: "milliseconds" }),
    "listenbrainz-compatible": listenbrainzScrobbler({ path: "", duration: "milliseconds" }),
  },
} satisfies PluginModule;

export default plugin;
