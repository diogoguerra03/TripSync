import { ApiError, parseRetryAfter } from '@/api/client';

import { createParser, interpret, type Area, type ServerMessage } from './protocol';

export const CONNECT_TIMEOUT_MS = 15_000;
/** The server beats every 20 s: this much silence means the connection is dead. */
export const SILENCE_MS = 60_000;
export const NOTICE_AFTER_MS = 5_000;
export const POLL_MS = 45_000;
/** A connection that was ready for this long counts as having worked. */
export const STABLE_MS = 10_000;
export const FAILURES_BEFORE_PAUSED = 3;
/** A page left, or a tab hidden, for less than this keeps its stream. */
export const GRACE_MS = 10_000;
const MIN_DELAY_MS = 1_000;
const MAX_DELAY_MS = 30_000;

/** `ok`: live, or not live for so short a time that nothing is said. */
export type LiveStatus = 'ok' | 'reconnecting' | 'paused';

/**
 * What has gone wrong lately. It is the account's rather than one connection's (the limit and the
 * server are), so leaving a page, hiding the tab or opening another trip does not start it again.
 */
export type RetryState = {
  failures: number;
  /** No attempt before this: the backoff. */
  notBefore: number;
  /** Not even when asked: what the server's `Retry-After` said. */
  serverNotBefore: number;
};

export const newRetryState = (): RetryState => ({ failures: 0, notBefore: 0, serverNotBefore: 0 });

export type ConnectionOptions = {
  retries?: RetryState;
  open: (signal: AbortSignal) => Promise<Response>;
  /** Subscribed: whatever was missed before must be read again. */
  onReady: () => void;
  onChange: (areas: Area[]) => void;
  /** The server said this account is out of the trip. The connection is over. */
  onLost: () => void;
  /** The endpoint answered 404 or 400: resolves true once the trip is confirmed gone. */
  confirmLost: (signal: AbortSignal) => Promise<boolean>;
  /** Due every `POLL_MS` while live updates are paused. */
  onPoll: () => void;
  onStatus: (status: LiveStatus) => void;
  random?: () => number;
};

type Timer = ReturnType<typeof setTimeout> | undefined;

/**
 * Between 1 s and 2 s first, doubling to between 15 s and 30 s: jittered from the first retry, so
 * that clients cut off together do not come back together.
 */
export function backoff(failures: number, random: number): number {
  const top = Math.min(MAX_DELAY_MS, MIN_DELAY_MS * 2 ** Math.max(1, failures));
  return Math.round(top * (0.5 + random / 2));
}

/** The protocol is ASCII only, so no decoder is needed (native engines may lack one). */
function ascii(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return text;
}

/**
 * Keeps one event stream open until `stop`. Every attempt has a number: whatever an earlier attempt
 * still delivers is ignored, and ending an attempt releases its timers, reader and request.
 */
export function createConnection(options: ConnectionOptions) {
  const random = options.random ?? Math.random;
  let attempt = 0;
  let stopped = false;
  let suspended = false;
  const retries = options.retries ?? newRetryState();
  let abort: AbortController | null = null;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let watchdog: Timer;
  let retry: Timer;
  let notice: Timer;
  let stable: Timer;
  let poll: ReturnType<typeof setInterval> | undefined;
  let status: LiveStatus = 'ok';
  /** Ready now, and ready for long enough to count as working. */
  let live = false;
  let proven = false;

  function say(next: LiveStatus) {
    if (status === next) return;
    status = next;
    options.onStatus(next);
  }

  function release() {
    attempt += 1;
    clearTimeout(watchdog);
    clearTimeout(stable);
    live = false;
    proven = false;
    abort?.abort();
    abort = null;
    reader?.cancel().catch(() => undefined);
    reader = null;
  }

  function quiet() {
    clearTimeout(notice);
    notice = undefined;
    clearInterval(poll);
    poll = undefined;
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    release();
    clearTimeout(retry);
    retry = undefined;
    quiet();
  }

  /** Not live: say so after a while, or at once when it keeps failing. */
  function degrade() {
    if (retries.failures >= FAILURES_BEFORE_PAUSED) {
      clearTimeout(notice);
      notice = undefined;
      say('paused');
      if (poll === undefined) poll = setInterval(options.onPoll, POLL_MS);
      return;
    }
    if (notice === undefined && status === 'ok') {
      notice = setTimeout(() => {
        notice = undefined;
        say('reconnecting');
      }, NOTICE_AFTER_MS);
    }
  }

  function again(delay: number) {
    degrade();
    clearTimeout(retry);
    retry = setTimeout(() => {
      retry = undefined;
      void connect();
    }, delay);
  }

  function failed(retryAfterSeconds?: number) {
    release();
    retries.failures += 1;
    const wait = backoff(retries.failures, random());
    const told =
      retryAfterSeconds === undefined ? 0 : retryAfterSeconds * 1000 + Math.round(random() * 1000);
    const delay = Math.max(wait, told);
    retries.notBefore = Date.now() + delay;
    if (told > 0) retries.serverNotBefore = Math.max(retries.serverNotBefore, Date.now() + told);
    again(delay);
  }

  function handle(message: ServerMessage) {
    if (message.type === 'ready') {
      live = true;
      quiet();
      retries.notBefore = 0;
      retries.serverNotBefore = 0;
      clearTimeout(stable);
      stable = setTimeout(() => {
        proven = true;
        retries.failures = 0;
      }, STABLE_MS);
      say('ok');
      options.onReady();
    } else if (message.type === 'change') {
      options.onChange(message.areas);
    } else if (message.reason === 'access_ended' || message.reason === 'trip_deleted') {
      stop();
      options.onLost();
    } else if (message.reason !== 'server_shutdown' && proven) {
      // A working stream the server ended on purpose: come back at once, nothing is wrong.
      release();
      again(Math.round(random() * 1000));
    } else {
      // Also a stream closed before it ever proved itself: reopening at once could loop.
      failed();
    }
  }

  /** At once, unless an earlier failure said to wait longer. */
  function begin() {
    degrade();
    const wait = retries.notBefore - Date.now();
    if (wait <= 0) {
      void connect();
      return;
    }
    clearTimeout(retry);
    retry = setTimeout(() => {
      retry = undefined;
      void connect();
    }, wait);
  }

  async function connect() {
    if (stopped || suspended) return;
    release();
    const mine = attempt;
    const current = () => !stopped && attempt === mine;
    const controller = new AbortController();
    abort = controller;
    watchdog = setTimeout(() => current() && failed(), CONNECT_TIMEOUT_MS);
    try {
      const response = await options.open(controller.signal);
      if (!current()) {
        response.body?.cancel().catch(() => undefined);
        return;
      }
      const type = response.headers.get('content-type') ?? '';
      if (response.status !== 200 || !type.includes('text/event-stream') || !response.body) {
        const after = parseRetryAfter(response.headers.get('retry-after'));
        response.body?.cancel().catch(() => undefined);
        if (response.status === 404 || response.status === 400) {
          const gone = await options.confirmLost(controller.signal);
          if (!current()) return;
          if (gone) return stop();
        }
        return failed(after);
      }
      const body = response.body.getReader();
      reader = body;
      const parser = createParser((event, data) => {
        // Nothing after a close, and nothing for an attempt that is over.
        if (!current()) return;
        const message = interpret(event, data);
        if (message) handle(message);
      });
      for (;;) {
        clearTimeout(watchdog);
        watchdog = setTimeout(() => current() && failed(), SILENCE_MS);
        const { done, value } = await body.read();
        if (!current()) return;
        if (done) break;
        parser.push(ascii(value));
        if (!current()) return;
      }
      failed();
    } catch (error) {
      if (!current()) return;
      // The session is over or belongs to someone else: the auth state takes it from here.
      if (
        error instanceof ApiError &&
        (error.kind === 'session_expired' || error.kind === 'session_changed')
      ) {
        stop();
        return;
      }
      failed();
    }
  }

  return {
    start() {
      if (stopped) return;
      begin();
    },
    /** Nobody is looking: closes the stream and every timer, keeping what has gone wrong. */
    pause() {
      if (stopped || suspended) return;
      suspended = true;
      release();
      clearTimeout(retry);
      retry = undefined;
      quiet();
    },
    resume() {
      if (stopped || !suspended) return;
      suspended = false;
      begin();
    },
    /** For the Refresh action: do not wait out the backoff (the server's own wait still holds). */
    retryNow() {
      if (stopped || live || retry === undefined || Date.now() < retries.serverNotBefore) return;
      clearTimeout(retry);
      retry = undefined;
      void connect();
    },
    stop,
  };
}
