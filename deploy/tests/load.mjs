// Bounded, realistic portfolio-project workload against the backend, for the resource measurements of phase 13.2.
// Runs in a throw-away node container on the test network; talks to a disposable backend and the Supabase double only.
//
//   BASE=http://m132-be:8080 MINT=https://supabase.test/mint USERS=30 ACTIVITIES=33 SSE_PER_USER=2 CONCURRENCY=16 DURATION=60
//   WRITE_RATIO=0.1 node load.mjs
//
// Output: one JSON object with latency percentiles per operation, error counts and stream statistics.
import { performance } from 'node:perf_hooks';
import { randomUUID } from 'node:crypto';

const env = (k, d) => process.env[k] ?? d;
const BASE = env('BASE', 'http://localhost:8080');
const MINT = env('MINT', 'https://supabase.test/mint');
const USERS = Number(env('USERS', 30));
const ACTIVITIES = Number(env('ACTIVITIES', 33));
const SSE_PER_USER = Number(env('SSE_PER_USER', 2));
const CONCURRENCY = Number(env('CONCURRENCY', 16));
const DURATION = Number(env('DURATION', 60)) * 1000;
const WRITE_RATIO = Number(env('WRITE_RATIO', 0.1));

const lat = new Map(); // op -> number[]
const errors = new Map(); // op -> {status -> count}
const rec = (op, ms, status) => {
  if (!lat.has(op)) lat.set(op, []);
  lat.get(op).push(ms);
  if (status >= 400 || status === 0) {
    const e = errors.get(op) ?? {};
    e[status] = (e[status] ?? 0) + 1;
    errors.set(op, e);
  }
};
const pct = (a, p) => (a.length ? a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor((p / 100) * a.length))] : null);

async function call(op, token, method, path, body) {
  const t = performance.now();
  let status = 0;
  try {
    const r = await fetch(BASE + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    status = r.status;
    const text = await r.text();
    rec(op, performance.now() - t, status);
    return { status, json: text ? safe(text) : null };
  } catch {
    rec(op, performance.now() - t, 0);
    return { status: 0, json: null };
  }
}
const safe = (t) => {
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
};

async function mint(sub, email) {
  const r = await fetch(`${MINT}?sub=${sub}&email=${encodeURIComponent(email)}&ttl=3000`);
  return r.text();
}

const streams = { opened: 0, refused: 0, events: 0, heartbeats: 0, firstEventMs: [], dropped: 0, closedEvents: 0 };
async function sse(token, tripId, until) {
  const t = performance.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), Math.max(0, until - Date.now()));
  try {
    const r = await fetch(`${BASE}/api/v1/trips/${tripId}/events`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
      signal: ac.signal,
    });
    if (r.status !== 200) {
      streams.refused++;
      return;
    }
    streams.opened++;
    let first = true;
    const dec = new TextDecoder();
    for await (const chunk of r.body) {
      const s = dec.decode(chunk);
      if (first) {
        streams.firstEventMs.push(performance.now() - t);
        first = false;
      }
      streams.events += (s.match(/^event:/gm) ?? []).length;
      streams.heartbeats += (s.match(/^:hb/gm) ?? []).length;
      streams.closedEvents += (s.match(/^event: ?closed/gm) ?? []).length;
    }
    if (Date.now() < until - 2000) streams.dropped++;
  } catch {
    if (Date.now() < until - 2000) streams.dropped++;
  } finally {
    clearTimeout(timer);
  }
}

const users = [];
const setupStart = performance.now();
for (let i = 0; i < USERS; i++) {
  const sub = randomUUID();
  const email = `load${i}@example.test`;
  users.push({ sub, email, token: await mint(sub, email) });
}
// Data: one trip per user, ACTIVITIES activities each (ACTIVITIES*USERS rows overall).
await Promise.all(
  users.map(async (u) => {
    const r = await call('setup.createTrip', u.token, 'POST', '/api/v1/trips', {
      name: `Load trip ${u.email}`,
      destinationCity: 'Lisbon',
      destinationCountry: 'PT',
      startDate: '2027-03-01',
      endDate: '2027-03-10',
      description: 'Synthetic data for the phase 13.2 measurements.',
    });
    u.trip = r.json?.id;
    for (let k = 0; k < ACTIVITIES && u.trip; k++) {
      await call('setup.createActivity', u.token, 'POST', `/api/v1/trips/${u.trip}/activities`, {
        title: `Activity ${k}`,
        date: `2027-03-0${1 + (k % 9)}`,
        description: 'x'.repeat(200),
        locationName: `Place ${k}`,
      });
    }
  }),
);
const setupMs = performance.now() - setupStart;
const live = users.filter((u) => u.trip);

const t0 = Date.now();
const until = t0 + DURATION;
const streamJobs = [];
for (const u of live) for (let k = 0; k < SSE_PER_USER; k++) streamJobs.push(sse(u.token, u.trip, until));
await new Promise((r) => setTimeout(r, 1500));

let ops = 0;
async function worker() {
  while (Date.now() < until) {
    const u = live[Math.floor(Math.random() * live.length)];
    const x = Math.random();
    if (x < WRITE_RATIO) {
      const k = Math.floor(Math.random() * 1000);
      const r = await call('write.createActivity', u.token, 'POST', `/api/v1/trips/${u.trip}/activities`, {
        title: `Live ${k}`,
        date: '2027-03-05',
      });
      if (r.status === 201 && r.json?.id) await call('write.deleteActivity', u.token, 'DELETE', `/api/v1/trips/${u.trip}/activities/${r.json.id}`);
    } else if (x < 0.4) await call('read.activities', u.token, 'GET', `/api/v1/trips/${u.trip}/activities`);
    else if (x < 0.65) await call('read.trip', u.token, 'GET', `/api/v1/trips/${u.trip}`);
    else if (x < 0.8) await call('read.trips', u.token, 'GET', '/api/v1/trips');
    else if (x < 0.9) await call('read.members', u.token, 'GET', `/api/v1/trips/${u.trip}/members`);
    else await call('read.me', u.token, 'GET', '/api/v1/me');
    ops++;
    await new Promise((r) => setTimeout(r, 20 + Math.random() * 60)); // think time: a user is not a tight loop
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));
await Promise.allSettled(streamJobs);

const out = {
  config: { USERS, ACTIVITIES, SSE_PER_USER, CONCURRENCY, DURATION_s: DURATION / 1000, WRITE_RATIO },
  setup: { ms: Math.round(setupMs), tripsCreated: live.length },
  requests: ops,
  requestsPerSecond: +(ops / (DURATION / 1000)).toFixed(1),
  latencyMs: Object.fromEntries(
    [...lat].filter(([k]) => !k.startsWith('setup.')).map(([k, v]) => [k, { n: v.length, p50: +pct(v, 50).toFixed(1), p95: +pct(v, 95).toFixed(1), p99: +pct(v, 99).toFixed(1), max: +Math.max(...v).toFixed(1) }]),
  ),
  setupLatencyMs: Object.fromEntries([...lat].filter(([k]) => k.startsWith('setup.')).map(([k, v]) => [k, { n: v.length, p50: +pct(v, 50).toFixed(1), p95: +pct(v, 95).toFixed(1) }])),
  errors: Object.fromEntries(errors),
  streams: { ...streams, firstEventMs: { p50: pct(streams.firstEventMs, 50) && +pct(streams.firstEventMs, 50).toFixed(1), p95: pct(streams.firstEventMs, 95) && +pct(streams.firstEventMs, 95).toFixed(1) } },
};
console.log(JSON.stringify(out));
