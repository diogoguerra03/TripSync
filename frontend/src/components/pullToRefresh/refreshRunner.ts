/**
 * Wraps a refresh so that only one runs at a time: a call while one is under way returns that
 * one's promise (nothing is started twice). Never rejects: whatever went wrong is shown by the
 * data layer's own "couldn't refresh" states, and the next pull simply tries again.
 */
export function singleFlight(refresh: () => Promise<unknown>): () => Promise<void> {
  let running: Promise<void> | null = null;
  return () => {
    if (!running) {
      running = Promise.resolve()
        .then(refresh)
        .then(
          () => undefined,
          () => undefined,
        )
        .finally(() => {
          running = null;
        });
    }
    return running;
  };
}
