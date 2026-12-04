import { ApiError } from '@/api/client';

import {
  backoff,
  CONNECT_TIMEOUT_MS,
  createConnection,
  NOTICE_AFTER_MS,
  POLL_MS,
  SILENCE_MS,
  STABLE_MS,
  newRetryState,
} from './connection';
import { testStream, type TestStream } from './testStream';

jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));

const tick = (ms = 0) => jest.advanceTimersByTimeAsync(ms);

/** What the next attempts answer; once it runs out, every attempt gets a fresh good stream. */
type Answer = (signal: AbortSignal) => Promise<Response>;

function setup() {
  const streams: TestStream[] = [];
  const signals: AbortSignal[] = [];
  const answers: Answer[] = [];
  const open = jest.fn((signal: AbortSignal) => {
    signals.push(signal);
    const answer = answers.shift();
    if (answer) return answer(signal);
    const stream = testStream(signal);
    streams.push(stream);
    return Promise.resolve(stream.response);
  });
  const calls = {
    onReady: jest.fn(),
    onChange: jest.fn(),
    onLost: jest.fn(),
    confirmLost: jest.fn(async () => false),
    onPoll: jest.fn(),
    onStatus: jest.fn(),
  };
  // random = 0: the shortest delay of each step, 1 s, 2 s, 4 s and so on.
  const connection = createConnection({ open, ...calls, random: () => 0 });
  return {
    connection,
    open,
    streams,
    signals,
    answers,
    ...calls,
    last: () => streams[streams.length - 1],
    status: () => calls.onStatus.mock.calls.at(-1)?.[0] ?? 'ok',
  };
}

const refused: Answer = () => Promise.reject(new TypeError('network'));
const answered =
  (status: number, headers: Record<string, string> = {}): Answer =>
  (signal) =>
    Promise.resolve(testStream(signal, status, headers).response);

/** Started, subscribed and ready. */
async function live() {
  const t = setup();
  t.connection.start();
  await tick();
  t.last().ready();
  await tick();
  return t;
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});

describe('backoff', () => {
  it('doubles, capped at 30 s', () => {
    expect([1, 2, 3, 4, 5, 6, 20].map((n) => backoff(n, 1))).toEqual([
      2000, 4000, 8000, 16000, 30000, 30000, 30000,
    ]);
  });

  it('is jittered from the first retry, never below 1 s', () => {
    expect([1, 2, 3, 6].map((n) => backoff(n, 0))).toEqual([1000, 2000, 4000, 15000]);
    expect(backoff(1, 0.5)).toBe(1500);
  });
});

describe('a working stream', () => {
  it('reports ready and changes, says nothing and stays open with heartbeats', async () => {
    const t = await live();
    expect(t.onReady).toHaveBeenCalledTimes(1);
    t.last().change('itinerary');
    await tick();
    expect(t.onChange).toHaveBeenCalledWith(['itinerary']);
    for (let beat = 0; beat < 20; beat++) {
      await tick(20_000);
      t.last().heartbeat();
    }
    await tick();
    expect(t.open).toHaveBeenCalledTimes(1);
    expect(t.onStatus).not.toHaveBeenCalled();
    t.connection.stop();
  });

  it('is given up after 60 s of silence, and opened again', async () => {
    const t = await live();
    await tick(SILENCE_MS - 1);
    expect(t.signals[0].aborted).toBe(false);
    await tick(1);
    expect(t.signals[0].aborted).toBe(true);
    expect(t.streams[0].state.cancelled).toBe(true);
    await tick(1000);
    expect(t.open).toHaveBeenCalledTimes(2);
    t.last().ready();
    await tick();
    expect(t.onReady).toHaveBeenCalledTimes(2);
    t.connection.stop();
  });

  it.each([
    ['ends', (s: TestStream) => s.end()],
    ['breaks', (s: TestStream) => s.fail()],
    ['sends nonsense without end', (s: TestStream) => s.send('x'.repeat(20_000))],
  ])('is opened again when it %s', async (_name, break_) => {
    const t = await live();
    break_(t.last());
    await tick();
    await tick(999);
    expect(t.open).toHaveBeenCalledTimes(1);
    await tick(1);
    expect(t.open).toHaveBeenCalledTimes(2);
    t.connection.stop();
  });

  it('never has two requests open', async () => {
    const t = await live();
    for (let round = 0; round < 3; round++) {
      t.last().fail();
      await tick(30_000);
      expect(t.signals.filter((signal) => !signal.aborted)).toHaveLength(1);
    }
    t.connection.stop();
  });
});

describe('failures', () => {
  it('backs off, says reconnecting after 5 s and paused after three failures, then polls', async () => {
    const t = setup();
    t.answers.push(...Array<Answer>(6).fill(refused));
    t.connection.start();
    await tick();
    expect(t.status()).toBe('ok');
    await tick(1000); // second attempt
    await tick(2000); // third attempt
    expect(t.open).toHaveBeenCalledTimes(3);
    expect(t.status()).toBe('paused');
    expect(t.onPoll).not.toHaveBeenCalled();
    await tick(POLL_MS);
    expect(t.onPoll).toHaveBeenCalledTimes(1);
    await tick(POLL_MS);
    expect(t.onPoll).toHaveBeenCalledTimes(2);
    expect(t.onStatus.mock.calls.map(([s]) => s)).toEqual(['paused']);
    t.connection.stop();
  });

  it('says reconnecting only when it lasts', async () => {
    const t = await live();
    t.last().fail();
    await tick(1000);
    await tick(NOTICE_AFTER_MS);
    // The second attempt connects but has said nothing yet.
    expect(t.status()).toBe('reconnecting');
    t.last().ready();
    await tick();
    expect(t.status()).toBe('ok');
    // A second short outage, after the second delay: too short to mention.
    t.last().fail();
    await tick(2000);
    t.last().ready();
    await tick(NOTICE_AFTER_MS * 2);
    expect(t.onStatus.mock.calls.map(([s]) => s)).toEqual(['reconnecting', 'ok']);
    t.connection.stop();
  });

  it('leaves paused, and stops polling, once it is ready again', async () => {
    const t = setup();
    t.answers.push(refused, refused, refused);
    t.connection.start();
    await tick(3000);
    expect(t.status()).toBe('paused');
    await tick(4000);
    t.last().ready();
    await tick();
    expect(t.status()).toBe('ok');
    t.last().heartbeat();
    await tick(POLL_MS);
    expect(t.onPoll).not.toHaveBeenCalled();
    t.connection.stop();
  });

  it('keeps counting when a stream dies soon after ready, so it cannot loop fast', async () => {
    const t = await live();
    for (const delay of [1000, 2000, 4000]) {
      const opened = t.open.mock.calls.length;
      t.last().end();
      await tick(delay - 1);
      expect(t.open).toHaveBeenCalledTimes(opened);
      await tick(1);
      expect(t.open).toHaveBeenCalledTimes(opened + 1);
      t.last().ready();
      await tick();
    }
    t.connection.stop();
  });

  it('forgets the failures after a stream worked for a while', async () => {
    const t = await live();
    t.last().fail();
    await tick(1000);
    t.last().ready();
    await tick(STABLE_MS);
    t.last().fail();
    await tick(1000);
    expect(t.open).toHaveBeenCalledTimes(3);
    t.connection.stop();
  });

  it('gives up an attempt that does not answer in time', async () => {
    const t = setup();
    t.answers.push(() => new Promise<Response>(() => {}));
    t.connection.start();
    await tick(CONNECT_TIMEOUT_MS);
    expect(t.signals[0].aborted).toBe(true);
    await tick(1000);
    expect(t.open).toHaveBeenCalledTimes(2);
    t.connection.stop();
  });

  it('ignores an answer that arrives after its attempt was given up', async () => {
    const t = setup();
    let late!: (response: Response) => void;
    t.answers.push(() => new Promise<Response>((resolve) => (late = resolve)));
    t.connection.start();
    await tick(CONNECT_TIMEOUT_MS + 1000);
    const stale = testStream();
    stale.ready();
    stale.closed('access_ended');
    late(stale.response);
    await tick();
    expect(stale.state.cancelled).toBe(true);
    expect(t.onReady).not.toHaveBeenCalled();
    expect(t.onLost).not.toHaveBeenCalled();
    t.connection.stop();
  });

  it.each([
    [429, '60'],
    [503, '30'],
  ])('waits as long as a %i asks', async (status, seconds) => {
    const t = setup();
    t.answers.push(
      answered(status, { 'content-type': 'application/problem+json', 'retry-after': seconds }),
    );
    t.connection.start();
    await tick(Number(seconds) * 1000 - 1);
    expect(t.open).toHaveBeenCalledTimes(1);
    await tick(1);
    expect(t.open).toHaveBeenCalledTimes(2);
    t.connection.stop();
  });

  it.each([
    ['a 500', answered(500)],
    ['a 405', answered(405)],
    ['a 200 that is not a stream', answered(200, { 'content-type': 'text/html' })],
    ['an expired token refresh that could not be reached', refused],
  ])('retries after %s without ending access', async (_name, answer) => {
    const t = setup();
    t.answers.push(answer);
    t.connection.start();
    await tick(1000);
    expect(t.open).toHaveBeenCalledTimes(2);
    expect(t.onLost).not.toHaveBeenCalled();
    expect(t.confirmLost).not.toHaveBeenCalled();
    t.connection.stop();
  });

  it.each([404, 400])('stops after a %i once the trip is confirmed gone', async (status) => {
    const t = setup();
    t.answers.push(answered(status));
    t.confirmLost.mockResolvedValue(true);
    t.connection.start();
    await tick(10 * 60_000);
    expect(t.confirmLost).toHaveBeenCalledTimes(1);
    expect(t.open).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('retries after a 404 that is not confirmed', async () => {
    const t = setup();
    t.answers.push(answered(404));
    t.connection.start();
    await tick(1000);
    expect(t.open).toHaveBeenCalledTimes(2);
    t.connection.stop();
  });

  it.each(['session_expired', 'session_changed'] as const)('stops for good on %s', async (kind) => {
    const t = setup();
    t.answers.push(() => Promise.reject(new ApiError(kind, 401, 'x')));
    t.connection.start();
    await tick(10 * 60_000);
    expect(t.open).toHaveBeenCalledTimes(1);
    expect(t.onLost).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('closed by the server', () => {
  it.each(['access_ended', 'trip_deleted'])('is over after %s', async (reason) => {
    const t = await live();
    const stream = t.last();
    // What follows in the same piece is not acted on.
    stream.send(
      `event: closed\ndata: {"reason":"${reason}"}\n\nevent: change\ndata: {"areas":["trip"]}\n\n`,
    );
    await tick(10 * 60_000);
    expect(t.onLost).toHaveBeenCalledTimes(1);
    expect(t.onChange).not.toHaveBeenCalled();
    expect(t.open).toHaveBeenCalledTimes(1);
    expect(stream.signal?.aborted).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each(['token_expired', 'lifetime', 'resync'])(
    'comes back quietly after %s',
    async (reason) => {
      const t = await live();
      await tick(STABLE_MS);
      for (let round = 1; round <= 4; round++) {
        t.last().closed(reason);
        await tick(1000);
        expect(t.open).toHaveBeenCalledTimes(round + 1);
        t.last().ready();
        await tick(STABLE_MS);
      }
      expect(t.onReady).toHaveBeenCalledTimes(5);
      expect(t.onStatus).not.toHaveBeenCalled();
      expect(t.onLost).not.toHaveBeenCalled();
      t.connection.stop();
    },
  );

  it.each(['token_expired', 'lifetime', 'resync', 'server_shutdown'])(
    'backs off when %s closes a stream that never worked',
    async (reason) => {
      const t = await live();
      t.last().closed(reason);
      await tick(1000);
      t.last().ready();
      await tick();
      t.last().closed(reason);
      await tick(1999);
      expect(t.open).toHaveBeenCalledTimes(2);
      await tick(1);
      expect(t.open).toHaveBeenCalledTimes(3);
      t.connection.stop();
    },
  );
});

describe('stop and retryNow', () => {
  it.each([
    ['while connecting', async () => setup()],
    ['while live', live],
    [
      'while waiting to retry',
      async () => {
        const t = await live();
        t.last().fail();
        await tick();
        return t;
      },
    ],
    [
      'while paused and polling',
      async () => {
        const t = setup();
        t.answers.push(refused, refused, refused);
        t.connection.start();
        await tick(3000);
        return t;
      },
    ],
  ])('leaves nothing behind when stopped %s', async (_name, arrange) => {
    const t = await arrange();
    if (t.open.mock.calls.length === 0) t.connection.start();
    const opened = t.open.mock.calls.length;
    const ready = t.onReady.mock.calls.length;
    t.connection.stop();
    t.connection.stop();
    t.connection.start();
    t.connection.retryNow();
    await tick();
    t.streams.forEach((stream) => stream.ready());
    await tick(10 * 60_000);
    expect(t.open).toHaveBeenCalledTimes(opened);
    expect(t.onReady).toHaveBeenCalledTimes(ready);
    expect(t.onPoll).not.toHaveBeenCalled();
    expect(t.signals.every((signal) => signal.aborted)).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('retries at once when asked while waiting, and does nothing while live', async () => {
    const t = await live();
    t.connection.retryNow();
    await tick();
    expect(t.open).toHaveBeenCalledTimes(1);
    t.last().fail();
    await tick();
    t.connection.retryNow();
    await tick();
    expect(t.open).toHaveBeenCalledTimes(2);
    // The retry it replaced does not run as well.
    await tick(5000);
    expect(t.open).toHaveBeenCalledTimes(2);
    t.connection.stop();
  });

  it('does not start a second request when asked while one is on its way', async () => {
    const t = setup();
    t.connection.start();
    t.connection.retryNow();
    await tick();
    expect(t.open).toHaveBeenCalledTimes(1);
    t.connection.stop();
  });
});

describe('pause and resume', () => {
  it('leaves nothing running while paused, and opens one stream again', async () => {
    const t = await live();
    t.connection.pause();
    t.connection.pause();
    expect(t.signals[0].aborted).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
    t.connection.retryNow();
    await tick(10 * 60_000);
    expect(t.open).toHaveBeenCalledTimes(1);
    t.connection.resume();
    t.connection.resume();
    await tick();
    expect(t.open).toHaveBeenCalledTimes(2);
    t.connection.stop();
  });

  it('keeps the count, the paused state and what Retry-After said', async () => {
    const t = setup();
    const limited = answered(429, { 'retry-after': '30' });
    t.answers.push(refused, refused, limited);
    t.connection.start();
    await tick(3000);
    expect(t.open).toHaveBeenCalledTimes(3);
    expect(t.status()).toBe('paused');
    for (let i = 0; i < 10; i++) {
      t.connection.pause();
      await tick(100);
      t.connection.resume();
      t.connection.retryNow();
    }
    await tick(20_000);
    expect(t.open).toHaveBeenCalledTimes(3);
    expect(t.status()).toBe('paused');
    await tick(10_000);
    expect(t.open).toHaveBeenCalledTimes(4);
    t.connection.stop();
  });

  it('keeps the backoff of an earlier connection of the same account', async () => {
    const retries = newRetryState();
    const open = jest.fn(answered(429, { 'retry-after': '30' }));
    const make = () =>
      createConnection({
        retries,
        open,
        random: () => 0,
        onReady: jest.fn(),
        onChange: jest.fn(),
        onLost: jest.fn(),
        confirmLost: jest.fn(async () => false),
        onPoll: jest.fn(),
        onStatus: jest.fn(),
      });
    const first = make();
    first.start();
    await tick();
    first.stop();
    const second = make();
    second.start();
    await tick(29_000);
    expect(open).toHaveBeenCalledTimes(1);
    await tick(1100);
    expect(open).toHaveBeenCalledTimes(2);
    second.stop();
  });
});
