export interface BoundedBody {
  readonly kind: "ok" | "too_large" | "failed";
  readonly bytes: Uint8Array;
}

const emptyBytes = new Uint8Array();

const cancelQuietly = async (cancel: () => Promise<void>): Promise<void> => {
  try {
    await cancel();
  } catch {
    return;
  }
};

export const readBoundedBody = async (input: {
  readonly response: Response;
  readonly maxBytes: number;
}): Promise<BoundedBody> => {
  const declared = input.response.headers.get("content-length");
  const declaredLength = declared === null ? Number.NaN : Number(declared);
  if (Number.isFinite(declaredLength) && declaredLength > input.maxBytes) {
    const body = input.response.body;
    if (body !== null) await cancelQuietly(() => body.cancel());
    return { kind: "too_large", bytes: emptyBytes };
  }
  const body = input.response.body;
  if (body === null) return { kind: "ok", bytes: emptyBytes };
  const reader = body.getReader();
  const chunks: Array<Uint8Array> = [];
  let total = 0;
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      total += result.value.byteLength;
      if (total > input.maxBytes) {
        await cancelQuietly(() => reader.cancel());
        return { kind: "too_large", bytes: emptyBytes };
      }
      chunks.push(result.value);
    }
  } catch {
    return { kind: "failed", bytes: emptyBytes };
  }
  return { kind: "ok", bytes: Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))) };
};

export const readBoundedText = async (input: {
  readonly response: Response;
  readonly maxBytes: number;
}): Promise<string | null> => {
  const read = await readBoundedBody(input);
  return read.kind === "ok" ? Buffer.from(read.bytes).toString("utf8") : null;
};
