import { makeState } from "../lib/state.ts";

const state = makeState(0);

export const securityRefresh = {
  current: state.get,
  changes: state.changes(),
  bump: (): void => {
    state.update((value) => value + 1);
  },
};
