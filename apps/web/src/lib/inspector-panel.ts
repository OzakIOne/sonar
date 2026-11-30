import { makeState } from "./state.ts";

const storageKey = "sonar.inspector.collapsed";

const readStored = (): boolean => {
  try {
    return globalThis.localStorage?.getItem(storageKey) === "true";
  } catch {
    return false;
  }
};

const writeStored = (collapsed: boolean): void => {
  try {
    globalThis.localStorage?.setItem(storageKey, String(collapsed));
  } catch {
    return;
  }
};

const state = makeState(readStored());

export const inspectorPanel = { collapsed: state.get, changes: state.changes() };

export const setInspectorCollapsed = (collapsed: boolean): void => {
  state.set(collapsed);
  writeStored(collapsed);
};
