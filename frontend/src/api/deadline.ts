import { ApiError } from './client';

/**
 * Runs a request under an overall deadline. `apiFetch` bounds each fetch (15 s) but not reading
 * or refreshing the session, nor the 401 re-send, so without this a "saving" state could last far
 * longer, or forever. When the deadline runs out the in-flight request is aborted (and nothing is
 * sent if it had not started yet) and the call rejects with a `timeout` ApiError, an uncertain
 * outcome: the request may still have reached the server.
 */
export async function withDeadline<T>(
  run: (signal: AbortSignal) => Promise<T>,
  signal: AbortSignal | undefined,
  deadlineMs: number,
): Promise<T> {
  const controller = new AbortController();
  const onCallerAbort = () => controller.abort();
  signal?.addEventListener('abort', onCallerAbort);
  if (signal?.aborted) controller.abort();

  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ApiError('timeout', 0, 'The server took too long to respond.'));
    }, deadlineMs);
  });
  const request = run(controller.signal);

  try {
    return await Promise.race([request, deadline]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onCallerAbort);
  }
}
