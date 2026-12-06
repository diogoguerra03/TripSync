#!/usr/bin/env node
// Local development demo data. Usage (through the Makefile): make seed-check | seed-approve | seed | seed-remove | seed-reset
// Everything goes through psql into ONE transaction; nothing here reads .env, calls an API or creates an account.
// Settings come from SEED_* environment variables (the Makefile passes them through) and PGPASSWORD for the password.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** What a database must carry to be seeded (set deliberately, once, by `make seed-approve`). */
export const MARKER = 'tripsync:local-dev-seed-approved';
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
const DB_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;
const ROLE_NAME = /^[A-Za-z_][A-Za-z0-9_.-]{0,62}$/;
const EMAIL = /^[^\s'"\;$<>]+@[^\s'"\;$<>]+\.[^\s'"\;$<>]+$/;
const DAY = 86_400_000;

const HELP = `TripSync local demo data (local development databases only)

  make seed-check    Run every safety check and show what would be touched; writes nothing
  make seed-approve  Mark the database as approved for seeding (once per database; asks for SEED_CONFIRM)
  make seed          Add the four demo trips for the account (idempotent; never changes an existing row)
  make seed-remove   Delete only the seed trips of the account (needs SEED_CONFIRM=<database>)
  make seed-reset    seed-remove, then seed, in one transaction (needs SEED_CONFIRM=<database>)

Settings (all explicit; there is no default database or account):
  SEED_DB=tripsync_dev            database name
  SEED_USER_EMAIL=you@example.com the EXISTING local account that will own the trips
  SEED_DB_USER=postgres           database role
  SEED_HOST=127.0.0.1             loopback only (127.0.0.1, ::1 or localhost)
  SEED_PORT=5432
  SEED_START_DATE=YYYY-MM-DD      first day of the first trip (default: the first Monday 30+ days from now)
  SEED_CONFIRM=<database>         repeat the database name to approve, remove or reset
  PGPASSWORD                      the role's password, if it needs one (never printed)
  SEED_PSQL=path\\to\\psql         only if psql is not on PATH or in C:\\Program Files\\PostgreSQL
`;

export class SeedError extends Error {}

function fail(message) {
  throw new SeedError(message);
}

export function firstMondayAtLeast(days, from = new Date()) {
  const d = new Date(Date.UTC(from.getFullYear(), from.getMonth(), from.getDate()) + days * DAY);
  while (d.getUTCDay() !== 1) d.setTime(d.getTime() + DAY);
  return d.toISOString().slice(0, 10);
}

/** Validates the settings; throws SeedError before any connection is made. */
export function settings(env, today = new Date()) {
  const need = (name) => {
    const v = (env[name] ?? '').trim();
    if (!v) fail(`${name} is required (no default: the database and account must be chosen explicitly).`);
    return v;
  };
  const db = need('SEED_DB');
  if (!DB_NAME.test(db)) fail('SEED_DB must be a plain database name (letters, digits, underscore).');
  const user = need('SEED_DB_USER');
  if (!ROLE_NAME.test(user)) fail('SEED_DB_USER must be a plain role name.');
  const email = need('SEED_USER_EMAIL');
  if (!EMAIL.test(email)) fail('SEED_USER_EMAIL is not a plain email address.');
  const host = (env.SEED_HOST ?? '127.0.0.1').trim().toLowerCase();
  if (!LOOPBACK.has(host)) fail('SEED_HOST must be a loopback address (127.0.0.1, ::1 or localhost). Remote hosts are never seeded.');
  const port = (env.SEED_PORT ?? '5432').trim();
  if (!/^[0-9]{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) fail('SEED_PORT is not a valid port.');
  const start = (env.SEED_START_DATE ?? '').trim() || firstMondayAtLeast(30, today);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || Number.isNaN(Date.parse(`${start}T00:00:00Z`))
    || new Date(`${start}T00:00:00Z`).toISOString().slice(0, 10) !== start) {
    fail('SEED_START_DATE must be a real date, YYYY-MM-DD.');
  }
  const tomorrow = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) + DAY);
  if (new Date(`${start}T00:00:00Z`) < tomorrow) fail('SEED_START_DATE must be in the future.');
  return { db, user, email, host, port, start, confirm: (env.SEED_CONFIRM ?? '').trim() };
}

function findPsql(env) {
  if (env.SEED_PSQL) {
    if (!existsSync(env.SEED_PSQL)) fail('SEED_PSQL does not exist.');
    return env.SEED_PSQL;
  }
  const probe = spawnSync('psql', ['--version'], { encoding: 'utf8' });
  if (!probe.error && probe.status === 0) return 'psql';
  const root = 'C:\\Program Files\\PostgreSQL';
  if (existsSync(root)) {
    const versions = readdirSync(root).filter((v) => /^\d+$/.test(v)).sort((a, b) => Number(b) - Number(a));
    for (const v of versions) {
      const exe = path.join(root, v, 'bin', 'psql.exe');
      if (existsSync(exe)) return exe;
    }
  }
  return fail('psql not found. Put it on PATH or set SEED_PSQL.');
}

const q = (s) => `'${String(s).replaceAll("'", "''")}'`;
const sql = (name) => readFileSync(path.join(HERE, name), 'utf8');

/** The whole script of one run: one transaction, guard first. */
export function script(cfg, mode) {
  const set = (name, value) => `PERFORM set_config('${name}', ${q(value)}, true);`;
  const settingsSql = `DO $settings$ BEGIN ${[
    set('seed.expected_db', cfg.db), set('seed.marker', MARKER), set('seed.require_marker', mode === 'approve' ? 'off' : 'on'),
    set('seed.user_email', cfg.email), set('seed.base_date', cfg.start),
  ].join(' ')} END $settings$;`;
  const parts = ['BEGIN;', settingsSql, sql('guard.sql')];
  if (mode === 'approve') parts.push(`COMMENT ON DATABASE "${cfg.db}" IS ${q(MARKER)};`);
  if (mode === 'remove' || mode === 'reset') parts.push(sql('reset-data.sql'));
  if (mode === 'seed' || mode === 'reset') parts.push(sql('seed-data.sql'));
  if (mode === 'check') parts.push(CHECK_SQL);
  parts.push('COMMIT;');
  return parts.join('\n');
}

const CHECK_SQL = `
CREATE FUNCTION pg_temp.sid(key text) RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT overlay(md5('tripsync-seed:v1:' || current_setting('seed.user_id') || ':' || key) placing '5eed' from 1 for 4)::uuid
$$;
SELECT 'database', current_database(), 'server ' || coalesce(inet_server_addr()::text, 'unix socket') || ', PostgreSQL ' || current_setting('server_version');
SELECT 'account', u.display_name, 'trips of this account: ' || (SELECT count(*) FROM trips WHERE owner_id = u.id)
  FROM users u WHERE u.id = current_setting('seed.user_id')::uuid;
SELECT 'seed trips already present', count(*)::text, ''
  FROM trips WHERE owner_id = current_setting('seed.user_id')::uuid
   AND id IN (pg_temp.sid('trip:lisbon'), pg_temp.sid('trip:edinburgh'), pg_temp.sid('trip:rome'), pg_temp.sid('trip:porto'));
`;

/** Runs one mode. Returns psql's output. Throws SeedError on any refusal or failure. */
export function run(mode, env = process.env) {
  const cfg = settings(env);
  if (['approve', 'remove', 'reset'].includes(mode) && cfg.confirm !== cfg.db) {
    fail(`This changes database "${cfg.db}". Repeat its name to confirm: SEED_CONFIRM=${cfg.db}`);
  }
  const childEnv = {
    PATH: env.PATH ?? env.Path ?? '',
    SystemRoot: env.SystemRoot ?? '',
    PGCLIENTENCODING: 'UTF8',
    ...(env.PGPASSWORD ? { PGPASSWORD: env.PGPASSWORD } : {}),
  };
  const res = spawnSync(
    findPsql(env),
    ['-X', '-w', '-q', '-A', '-t', '-F', ' | ', '-v', 'ON_ERROR_STOP=1', '-h', cfg.host, '-p', cfg.port, '-U', cfg.user, '-d', cfg.db, '-f', '-'],
    { input: script(cfg, mode), encoding: 'utf8', env: childEnv },
  );
  if (res.error) fail(`could not run psql: ${res.error.message}`);
  if (res.status !== 0) {
    const msg = (res.stderr || '').split('\n').find((l) => /ERROR|FATAL|refused/.test(l)) ?? 'psql failed';
    fail(`nothing was written. ${msg.replace(/^psql:.*?:\d+: /, '').trim()}`);
  }
  return res.stdout.split(String.fromCharCode(13)).join("").trim();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  const modes = ['check', 'approve', 'seed', 'remove', 'reset'];
  if (!modes.includes(mode)) {
    console.log(HELP);
    process.exit(mode === undefined || mode === 'help' ? 0 : 2);
  }
  try {
    const out = run(mode);
    console.log(out);
    console.log(`\n[seed] ${mode}: done.`);
  } catch (e) {
    if (!(e instanceof SeedError)) throw e;
    console.error(`\n[seed] refused: ${e.message}`);
    process.exit(1);
  }
}
