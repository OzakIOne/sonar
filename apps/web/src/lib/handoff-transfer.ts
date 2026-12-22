import { SonarApiError } from "@sonar/api-client";
import { api } from "./client.ts";

const ATTEMPT_TIMEOUT_MS = 4_000;
const RETRY_DELAY_MS = 1_000;
const MAX_ATTEMPTS = 4;

type StartTransfer = typeof api.library.playback.startTransfer;

const wait = (durationMs: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, durationMs);
  });

const timeOut = async (): Promise<never> => {
  await wait(ATTEMPT_TIMEOUT_MS);
  throw new Error("transfer_timed_out");
};

export const requestTransfer = async (
  input: Parameters<StartTransfer>[0],
  attempt = 1,
): ReturnType<StartTransfer> => {
  try {
    return await Promise.race([api.library.playback.startTransfer(input), timeOut()]);
  } catch (error) {
    if (error instanceof SonarApiError || attempt >= MAX_ATTEMPTS) throw error;
    await wait(RETRY_DELAY_MS);
    return requestTransfer(input, attempt + 1);
  }
};
