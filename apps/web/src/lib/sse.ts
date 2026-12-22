export interface SseFrame {
  readonly event: string;
  readonly data: string;
}

export const parseSseBlock = (block: string): SseFrame | null => {
  let event = "";
  const dataLines: Array<string> = [];
  for (const rawLine of block.split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line.startsWith(":") || line.length === 0) continue;
    if (line.startsWith("event:")) {
      event = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trim());
    }
  }
  if (dataLines.length === 0) return null;
  return { event, data: dataLines.join("\n") };
};

const SSE_IDLE_TIMEOUT_MS = 60_000;

const readBeforeIdle = async ({
  reader,
  idleTimeoutMs,
}: {
  readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  readonly idleTimeoutMs: number;
}): Promise<Uint8Array | null> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const idle = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), idleTimeoutMs);
  });
  try {
    const result = await Promise.race([reader.read(), idle]);
    if (result === null) {
      void reader.cancel().catch(() => undefined);
      return null;
    }
    return result.done ? null : result.value;
  } finally {
    clearTimeout(timer);
  }
};

export const consumeSseStream = async ({
  body,
  signal,
  onFrame,
  idleTimeoutMs = SSE_IDLE_TIMEOUT_MS,
}: {
  readonly body: ReadableStream<Uint8Array>;
  readonly signal: AbortSignal;
  readonly onFrame: (frame: SseFrame) => void;
  readonly idleTimeoutMs?: number;
}): Promise<void> => {
  const reader = body.getReader();
  signal.addEventListener("abort", () => void reader.cancel().catch(() => undefined), {
    once: true,
  });
  const decoder = new TextDecoder();
  let buffer = "";
  while (!signal.aborted) {
    const value = await readBeforeIdle({ reader, idleTimeoutMs });
    if (value === null) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const frame = parseSseBlock(buffer.slice(0, boundary));
      if (frame !== null) onFrame(frame);
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf("\n\n");
    }
  }
};
