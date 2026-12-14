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

export const consumeSseStream = async ({
  body,
  signal,
  onFrame,
}: {
  readonly body: ReadableStream<Uint8Array>;
  readonly signal: AbortSignal;
  readonly onFrame: (frame: SseFrame) => void;
}): Promise<void> => {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (!signal.aborted) {
    const { done, value } = await reader.read();
    if (done) break;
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
