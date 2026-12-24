import { Schema } from "effect";
import { valueMachine } from "sigil/machine";

export const searchMachine = valueMachine({
  name: "settings-search",
  schema: Schema.String,
  initial: "",
  events: {
    Update: { query: Schema.String },
    Clear: {},
  },
  on: {
    Update: (_state, { query }) => query,
    Clear: () => "",
  },
});
