const HTTP_TIMEOUT_MS = 15_000;

/** Every outbound request gets one, so a hung provider cannot hang a run. */
export const timeoutSignal = (): AbortSignal => AbortSignal.timeout(HTTP_TIMEOUT_MS);
