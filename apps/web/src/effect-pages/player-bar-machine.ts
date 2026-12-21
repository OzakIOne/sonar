import { Schema } from "effect";
import { type HandleOf, valueMachine } from "sigil/machine";

const PanelKind = Schema.Literals(["none", "queue", "lyrics", "devices", "help"]);
const PanelVia = Schema.Literals(["pointer", "keyboard"]);

const PlayerBarUiState = Schema.Struct({
  scrub: Schema.NullOr(Schema.Number),
  showRemaining: Schema.Boolean,
  panel: PanelKind,
  panelVia: PanelVia,
  sheetOpen: Schema.Boolean,
  playlistPicker: Schema.NullOr(Schema.Struct({ trackId: Schema.String, title: Schema.String })),
});

export const playerBarUiMachine = valueMachine({
  name: "player-bar",
  schema: PlayerBarUiState,
  initial: () => ({
    scrub: null,
    showRemaining: false,
    panel: "none" as const,
    panelVia: "pointer" as const,
    sheetOpen: false,
    playlistPicker: null,
  }),
  events: {
    TogglePanel: { panel: PanelKind, via: PanelVia },
    ClosePanel: {},
    ToggleRemaining: {},
    SetScrub: { seconds: Schema.NullOr(Schema.Number) },
    OpenSheet: {},
    CloseSheet: {},
    OpenPlaylistPicker: { trackId: Schema.String, title: Schema.String },
    ClosePlaylistPicker: {},
    ResetOnStop: {},
  },
  on: {
    TogglePanel: (state, { panel, via }) => ({
      ...state,
      panel: state.panel === panel ? "none" : panel,
      panelVia: via,
    }),
    ClosePanel: (state) => ({ ...state, panel: "none" }),
    ToggleRemaining: (state) => ({ ...state, showRemaining: !state.showRemaining }),
    SetScrub: (state, { seconds }) => ({ ...state, scrub: seconds }),
    OpenSheet: (state) => ({ ...state, sheetOpen: true, panel: "none" }),
    CloseSheet: (state) => ({ ...state, sheetOpen: false }),
    OpenPlaylistPicker: (state, { trackId, title }) => ({
      ...state,
      playlistPicker: { trackId, title },
    }),
    ClosePlaylistPicker: (state) => ({ ...state, playlistPicker: null }),
    ResetOnStop: (state) => ({
      ...state,
      scrub: null,
      sheetOpen: false,
      playlistPicker: null,
    }),
  },
});

export type PlayerBarUi = HandleOf<typeof playerBarUiMachine>;

export type PanelName = typeof PanelKind.Type;
