import { createClient } from "@sonar/api-client";

const baseUrl = import.meta.env["VITE_SONAR_API_URL"] ?? (import.meta.env.DEV ? "/sonar-api" : "");

export const api = createClient({ baseUrl, credentials: "same-origin" });
