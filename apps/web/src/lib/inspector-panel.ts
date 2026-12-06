import { readStoredString, writeStoredString } from "./kvs.ts";
import { makeState } from "./state.ts";

const storageKey = "sonar.inspector.collapsed";

const state = makeState(readStoredString(storageKey) === "true");

export const inspectorPanel = { collapsed: state.get, changes: state.changes() };

export const setInspectorCollapsed = (collapsed: boolean): void => {
  state.set(collapsed);
  writeStoredString(storageKey, String(collapsed));
};
