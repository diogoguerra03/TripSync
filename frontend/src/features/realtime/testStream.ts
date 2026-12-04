/**
 * A stand-in for the response of the event stream, for tests. It follows what `fetch` does with a
 * streaming body: reads resolve as text arrives, resolve `done` when the server ends or the reader
 * is cancelled, and reject when the request is aborted or the connection breaks.
 */
type Result = { done: boolean; value?: Uint8Array };
type Waiting = { resolve: (result: Result) => void; reject: (error: Error) => void };

export function testStream(
  signal?: AbortSignal,
  status = 200,
  headers: Record<string, string> = { 'content-type': 'text/event-stream;charset=UTF-8' },
) {
  const queue: Uint8Array[] = [];
  let waiting: Waiting | null = null;
  let ended = false;
  let broken: Error | null = null;
  const state = { cancelled: false };

  function deliver() {
    if (!waiting) return;
    const { resolve, reject } = waiting;
    if (broken) reject(broken);
    else if (queue.length > 0) resolve({ done: false, value: queue.shift() });
    else if (ended) resolve({ done: true });
    else return;
    waiting = null;
  }

  const breakWith = (message: string) => {
    broken = new Error(message);
    deliver();
  };
  signal?.addEventListener('abort', () => breakWith('aborted'));

  const cancel = async () => {
    state.cancelled = true;
    // As with a real stream: one that already broke or was aborted rejects the cancel.
    if (broken) throw broken;
    ended = true;
    queue.length = 0;
    deliver();
  };
  const reader = {
    read: () =>
      new Promise<Result>((resolve, reject) => {
        waiting = { resolve, reject };
        deliver();
      }),
    cancel,
  };
  const response = {
    status,
    headers: new Headers(headers),
    body: { getReader: () => reader, cancel },
  } as unknown as Response;

  const send = (text: string) => {
    queue.push(Uint8Array.from(text, (char) => char.charCodeAt(0)));
    deliver();
  };

  return {
    response,
    state,
    signal,
    send,
    ready: () => send('event: ready\ndata: {}\n\n'),
    change: (...areas: string[]) => send(`event: change\ndata: ${JSON.stringify({ areas })}\n\n`),
    closed: (reason: string) => send(`event: closed\ndata: ${JSON.stringify({ reason })}\n\n`),
    heartbeat: () => send(':hb\n\n'),
    /** The server ends the response. */
    end: () => {
      ended = true;
      deliver();
    },
    /** The connection breaks. */
    fail: () => breakWith('network'),
  };
}

export type TestStream = ReturnType<typeof testStream>;
