export const readJsonObject = async (response: Response): Promise<Record<string, unknown>> => {
  const parsed: unknown = await response.json();
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("expected a JSON object");
  }
  return Object.fromEntries(Object.entries(parsed));
};

export const asRecord = (value: unknown): Record<string, unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("expected an object");
  }
  return Object.fromEntries(Object.entries(value));
};

export const asRecordOrEmpty = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};

export const asRecordArray = (value: unknown): ReadonlyArray<Record<string, unknown>> =>
  Array.isArray(value) ? value.map(asRecordOrEmpty) : [];

export const asStrictRecordArray = (value: unknown): ReadonlyArray<Record<string, unknown>> =>
  Array.isArray(value) ? value.map(asRecord) : [];

export const jsonRequest = (
  method: string,
  path: string,
  options: {
    readonly body?: unknown;
    readonly cookie?: string;
    readonly csrf?: string;
    readonly ifUnmodifiedSince?: string;
    readonly headers?: Readonly<Record<string, string>>;
  } = {},
): Request => {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...options.headers,
  };
  if (options.cookie !== undefined) headers["cookie"] = options.cookie;
  if (options.csrf !== undefined) headers["x-sonar-csrf"] = options.csrf;
  if (options.ifUnmodifiedSince !== undefined) {
    headers["if-unmodified-since"] = options.ifUnmodifiedSince;
  }
  const init: RequestInit = { method, headers };
  if (options.body !== undefined) init.body = JSON.stringify(options.body);
  return new Request(`http://localhost${path}`, init);
};

export const sessionCookie = (response: Response): string => {
  const cookies = response.headers.getSetCookie();
  const session = cookies.find((cookie) => cookie.startsWith("sonar_session="));
  if (session === undefined) throw new Error("missing sonar_session cookie");
  return session.split(";")[0] ?? "";
};

export const csrfOf = (body: Record<string, unknown>): string => {
  const value = body["csrfToken"];
  if (typeof value !== "string") throw new Error("missing csrfToken");
  return value;
};
