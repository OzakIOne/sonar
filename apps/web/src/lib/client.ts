import { createClient } from "@sonar/api-client";
import { activeApiBaseUrl, activeCredentials } from "./servers.ts";

const defaultBaseUrl =
  import.meta.env["VITE_SONAR_API_URL"] ?? (import.meta.env.DEV ? "/sonar-api" : "");

export const api = createClient({
  baseUrl: activeApiBaseUrl(defaultBaseUrl),
  credentials: activeCredentials(),
});
