import type { PluginScrobblerContext } from "../../packages/contract/src/plugin.ts";

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const unixSeconds = (instant: string): number => Math.floor(Date.parse(instant) / 1000);

const MAX_RESPONSE_BYTES = 1024 * 1024;

const readBoundedText = async (response: Response): Promise<string | null> => {
  const declared = response.headers.get("content-length");
  if (declared !== null) {
    const length = Number(declared);
    if (Number.isFinite(length) && length > MAX_RESPONSE_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
  }
  const body = response.body;
  if (body === null) return "";
  const reader = body.getReader();
  const chunks: Array<Uint8Array> = [];
  let total = 0;
  for (;;) {
    const result = await reader.read();
    if (result.done) break;
    total += result.value.byteLength;
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(result.value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString("utf8");
};

const readRecord = async (response: Response): Promise<Record<string, unknown>> => {
  try {
    const text = await readBoundedText(response);
    if (text === null || text.length === 0) return {};
    const body: unknown = JSON.parse(text);
    return isRecord(body) ? body : {};
  } catch {
    return {};
  }
};

export const send = async (input: {
  readonly url: string;
  readonly method: "GET" | "POST";
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly context: PluginScrobblerContext;
}): Promise<{
  readonly status: number;
  readonly isPage: boolean;
  readonly body: Record<string, unknown>;
}> => {
  const response = await fetch(input.url, {
    method: input.method,
    redirect: "error",
    signal: input.context.signal,
    headers: { "user-agent": `Sonar/${input.context.version}`, ...input.headers },
    ...(input.body === undefined ? {} : { body: input.body }),
  });
  return {
    status: response.status,
    isPage: (response.headers.get("content-type") ?? "").toLowerCase().includes("text/html"),
    body: await readRecord(response),
  };
};

export const isSuccess = (status: number): boolean => status >= 200 && status < 300;
