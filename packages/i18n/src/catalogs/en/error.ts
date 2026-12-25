import type { Translation } from "../../define-catalog.ts";
import type { errorCatalog as French } from "../fr/error.ts";

export const errorCatalog: Translation<typeof French> = {
  "error.generic": "Failed: {code}",
  "error.loadFailed": "Could not load the data. Try again.",
  "error.retry": "Retry",
  "error.retrying": "Retrying…",
  "error.network": "Server unreachable. Check your connection.",
  "error.authRequired": "Sign in to view and configure this panel.",
  "error.signIn": "Sign in",
  "error.forbidden": "Only the server owner can access this.",
  "error.httpDetail": "HTTP {status} error — {detail}",
  "error.httpStatus": "HTTP {status} error",
};
