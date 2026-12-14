import { type Accessor, watch } from "sigil/signal";

export const useTitle = (title: Accessor<string>): void => {
  watch(() => {
    if (typeof document !== "undefined") {
      document.title = title();
    }
  });
};
