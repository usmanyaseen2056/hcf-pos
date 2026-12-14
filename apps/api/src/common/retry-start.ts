/**
 * Start background work, and keep trying once a minute while it fails (after a power cut PostgreSQL
 * can be ready later than the app). Never throws: the shop works without it meanwhile.
 */
export function retryStart(
  start: () => Promise<void>,
  onError: (error: unknown) => void,
  everyMs = 60_000,
): { first: Promise<void>; stop: () => void } {
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;
  const attempt = async () => {
    timer = null;
    try {
      await start();
    } catch (error) {
      onError(error);
      if (!stopped) timer = setTimeout(() => void attempt(), everyMs);
    }
  };
  return {
    first: attempt(),
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}
