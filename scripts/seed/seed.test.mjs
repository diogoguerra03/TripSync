// Tests of the seed mechanism against an isolated, throwaway PostgreSQL cluster.
//   SEED_TEST_PORT=15439 SEED_TEST_USER=tripsync node --test scripts/seed/seed.test.mjs
// Needs a server on 127.0.0.1 where the role can create databases (trust auth is fine). Each run creates its own
// scratch databases, applies the application's migrations to them with psql, and drops them again.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MARKER, SeedError, firstMondayAtLeast, run, settings } from './seed.mjs';

const PORT = process.env.SEED_TEST_PORT;
const ROLE = process.env.SEED_TEST_USER ?? 'tripsync';
const PSQL = process.env.SEED_PSQL ?? 'psql';
const MIGRATIONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../backend/src/main/resources/db/migration');
const SUFFIX = Math.random().toString(16).slice(2, 10);
const DB = `seed_qa_${SUFFIX}`;
const OTHER_DB = `seed_qa_x_${SUFFIX}`; // a second database: looks like Supabase
const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const EMAIL_A = 'qa.owner@example.test';
const EMAIL_B = 'qa.other@example.test';
const START = '2099-03-01';

const skip = PORT ? false : 'SEED_TEST_PORT is not set';

function psql(db, input, args = []) {
  const r = spawnSync(PSQL, ['-X', '-w', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', PORT, '-U', ROLE, '-d', db, ...args],
    { input, encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PGCLIENTENCODING: 'UTF8' } });
  if (r.status !== 0) throw new Error(`psql failed: ${r.stderr}`);
  return r.stdout.trim();
}
const scalar = (sqlText, db = DB) => psql(db, sqlText);

const base = (over = {}) => ({
  PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, SEED_PSQL: PSQL === 'psql' ? undefined : PSQL,
  SEED_DB: DB, SEED_DB_USER: ROLE, SEED_PORT: PORT, SEED_USER_EMAIL: EMAIL_A, SEED_START_DATE: START, ...over,
});
const attempt = (mode, over) => run(mode, base(over));
const refused = (mode, over, pattern) => assert.throws(() => attempt(mode, over), (e) => e instanceof SeedError && pattern.test(e.message));

function migrate(db) {
  psql(db, '');
  const files = readdirSync(MIGRATIONS).filter((f) => /^V\d+__/.test(f)).sort((a, b) => Number(a.match(/^V(\d+)/)[1]) - Number(b.match(/^V(\d+)/)[1]));
  for (const f of files) psql(db, readFileSync(path.join(MIGRATIONS, f), 'utf8'), ['--single-transaction']);
  psql(db, `CREATE TABLE flyway_schema_history (version varchar(50), success boolean NOT NULL);
            INSERT INTO flyway_schema_history SELECT n::text, true FROM generate_series(1, ${files.length}) n;`);
}

const TABLES = ['users', 'trips', 'trip_members', 'activities', 'trip_participants', 'expenses', 'expense_shares', 'bookings', 'checklists', 'checklist_items'];
const counts = (db = DB) => psql(db, TABLES.map((t) => `SELECT '${t}', count(*) FROM ${t}`).join(' UNION ALL ') + ' ORDER BY 1');
const SEED_TRIPS = `owner_id = '${USER_A}' AND name IN ('Spring in Lisbon — Deterministic QA','Edinburgh City Break — Complete demo','Summer in Rome — Future AI testing','Weekend in Porto — Empty states')`;

before(() => {
  if (skip) return;
  psql('postgres', `CREATE DATABASE ${DB} ENCODING 'UTF8' TEMPLATE template0 LOCALE 'C'`);
  psql('postgres', `CREATE DATABASE ${OTHER_DB} ENCODING 'UTF8' TEMPLATE template0 LOCALE 'C'`);
  migrate(DB);
  migrate(OTHER_DB);
  for (const db of [DB, OTHER_DB]) {
    psql(db, `BEGIN; INSERT INTO users (id, email, display_name) VALUES ('${USER_A}', '${EMAIL_A}', 'QA Owner'), ('${USER_B}', '${EMAIL_B}', 'QA Other');
      INSERT INTO trips (id, owner_id, name, destination_city, destination_country, start_date, end_date) VALUES
        ('aaaaaaaa-0000-4000-8000-000000000001', '${USER_A}', 'My own trip', 'Oslo', 'NO', '2099-01-01', '2099-01-03'),
        ('bbbbbbbb-0000-4000-8000-000000000001', '${USER_B}', 'Spring in Lisbon — Deterministic QA', 'Lisbon', 'PT', '2099-01-01', '2099-01-03');
      INSERT INTO trip_members (trip_id, user_id, role) VALUES
        ('aaaaaaaa-0000-4000-8000-000000000001', '${USER_A}', 'OWNER'), ('bbbbbbbb-0000-4000-8000-000000000001', '${USER_B}', 'OWNER');
      INSERT INTO activities (trip_id, title, position, created_by) VALUES ('aaaaaaaa-0000-4000-8000-000000000001', 'Mine', 0, '${USER_A}'); COMMIT;`);
  }
  psql(OTHER_DB, `CREATE SCHEMA auth; COMMENT ON DATABASE ${OTHER_DB} IS '${MARKER}';`);
});

after(() => {
  if (skip) return;
  for (const db of [DB, OTHER_DB]) psql('postgres', `DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
});

test('settings: nothing is defaulted and unsafe values are refused before any connection', () => {
  const ok = { SEED_DB: 'd', SEED_DB_USER: 'u', SEED_USER_EMAIL: 'a@b.co', SEED_START_DATE: '2099-01-01' };
  assert.equal(settings(ok).host, '127.0.0.1');
  for (const missing of ['SEED_DB', 'SEED_DB_USER', 'SEED_USER_EMAIL']) {
    assert.throws(() => settings({ ...ok, [missing]: '' }), /required/);
  }
  for (const host of ['10.0.0.5', 'db.example.com', 'abc.supabase.co', '0.0.0.0', '127.0.0.1.evil.com', '']) {
    if (host) assert.throws(() => settings({ ...ok, SEED_HOST: host }), /loopback/);
  }
  for (const db of ['a;drop', 'postgresql://u@h/d', 'a b', 'x"y', '1abc', 'a=b']) {
    assert.throws(() => settings({ ...ok, SEED_DB: db }), /plain database name/);
  }
  assert.throws(() => settings({ ...ok, SEED_USER_EMAIL: "a'; drop@x.co" }), /plain email/);
  assert.throws(() => settings({ ...ok, SEED_START_DATE: '2020-01-01' }), /future/);
  assert.throws(() => settings({ ...ok, SEED_START_DATE: '2099-02-31' }), /real date/);
  assert.throws(() => settings({ ...ok, SEED_PORT: '99999' }), /port/);
  assert.equal(new Date(`${firstMondayAtLeast(30, new Date(2026, 11, 6))}T00:00:00Z`).getUTCDay(), 1);
  assert.equal(firstMondayAtLeast(30, new Date(2026, 11, 6)), '2027-01-11');
});

test('a remote host is refused without connecting', { skip }, () => {
  refused('seed', { SEED_HOST: '203.0.113.7' }, /loopback/);
});

test('a database that was never approved is refused and left untouched', { skip }, () => {
  const before = counts();
  refused('seed', {}, /not been approved/);
  refused('check', {}, /not been approved/);
  assert.equal(counts(), before);
});

test('a database that looks like Supabase is refused even with the marker', { skip }, () => {
  refused('seed', { SEED_DB: OTHER_DB }, /Supabase/);
  refused('approve', { SEED_DB: OTHER_DB, SEED_CONFIRM: OTHER_DB }, /Supabase/);
});

test('approve needs the database name repeated, then marks only that database', { skip }, () => {
  refused('approve', {}, /SEED_CONFIRM/);
  refused('approve', { SEED_CONFIRM: 'other' }, /SEED_CONFIRM/);
  attempt('approve', { SEED_CONFIRM: DB });
  assert.equal(scalar(`SELECT shobj_description(oid, 'pg_database') FROM pg_database WHERE datname = '${DB}'`, 'postgres'), MARKER);
});

test('an unknown or ambiguous account is refused and nothing is written', { skip }, () => {
  const before = counts();
  refused('seed', { SEED_USER_EMAIL: 'nobody@example.test' }, /exactly one local account.*found 0/);
  psql(DB, `INSERT INTO users (id, email, display_name) VALUES ('33333333-3333-4333-8333-333333333333', 'DUP@example.test', 'D1'), ('44444444-4444-4444-8444-444444444444', 'dup@example.test', 'D2')`);
  refused('seed', { SEED_USER_EMAIL: 'dup@example.test' }, /found 2/);
  psql(DB, `DELETE FROM users WHERE email ILIKE 'dup@example.test'`);
  assert.equal(counts(), before);
});

test('check writes nothing', { skip }, () => {
  const before = counts();
  const out = attempt('check');
  assert.match(out, /database \| seed_qa_/);
  assert.match(out, /seed trips already present \| 0/);
  assert.equal(counts(), before);
});

test('seed creates the four trips and keeps every existing row', { skip }, () => {
  const existing = psql(DB, `SELECT md5(string_agg(t::text, ',' ORDER BY id)) FROM trips t WHERE id IN ('aaaaaaaa-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000001')`);
  const out = attempt('seed');
  assert.match(out, /Spring in Lisbon — Deterministic QA \| 17 \| 3 \| 6 \| 0/);
  assert.match(out, /Edinburgh City Break — Complete demo \| 16 \| 5 \| 9 \| 3/);
  assert.match(out, /Summer in Rome — Future AI testing \| 13 \| 2 \| 2 \| 0/);
  assert.match(out, /Weekend in Porto — Empty states \| 0 \| 0 \| 0 \| 0/);
  assert.equal(scalar(`SELECT count(*) FROM trips WHERE ${SEED_TRIPS}`), '4');
  assert.equal(scalar(`SELECT count(*) FROM trips WHERE owner_id = '${USER_A}' AND id::text LIKE '5eed%'`), '4');
  assert.equal(psql(DB, `SELECT md5(string_agg(t::text, ',' ORDER BY id)) FROM trips t WHERE id IN ('aaaaaaaa-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000001')`), existing);
  assert.equal(scalar(`SELECT count(*) FROM activities WHERE title = 'Mine'`), '1');
  assert.equal(scalar(`SELECT count(*) FROM trip_members WHERE trip_id IN (SELECT id FROM trips WHERE ${SEED_TRIPS}) AND role = 'OWNER' AND user_id = '${USER_A}'`), '4');
  // dates are in the future and follow the chosen start
  assert.equal(scalar(`SELECT min(start_date) FROM trips WHERE ${SEED_TRIPS}`), START);
  assert.equal(scalar(`SELECT (end_date - start_date + 1) FROM trips WHERE name LIKE 'Spring in Lisbon%' AND owner_id = '${USER_A}'`), '4');
  assert.equal(scalar(`SELECT (end_date - start_date + 1) FROM trips WHERE name LIKE 'Edinburgh%'`), '5');
  assert.equal(scalar(`SELECT (end_date - start_date + 1) FROM trips WHERE name LIKE 'Summer in Rome%'`), '7');
  assert.equal(scalar(`SELECT (end_date - start_date + 1) FROM trips WHERE name LIKE 'Weekend in Porto%'`), '3');
});

test('Porto is genuinely empty and every other trip is internally consistent', { skip }, () => {
  const porto = `(SELECT id FROM trips WHERE name LIKE 'Weekend in Porto%' AND owner_id = '${USER_A}')`;
  for (const t of ['activities', 'bookings', 'expenses', 'checklists', 'trip_participants', 'expense_shares']) {
    assert.equal(scalar(`SELECT count(*) FROM ${t} WHERE trip_id = ${porto}`), '0', t);
  }
  assert.equal(scalar(`SELECT budget_minor IS NULL FROM trips WHERE id = ${porto}`), 't');
  // the deferred allocation trigger already ran at COMMIT; check the totals anyway
  assert.equal(scalar(`SELECT count(*) FROM expenses e WHERE e.amount_minor <> (SELECT sum(share_minor) FROM expense_shares s WHERE s.expense_id = e.id)`), '0');
  assert.equal(scalar(`SELECT count(*) FROM checklist_items WHERE completed_at IS NOT NULL`), '6');
  assert.equal(scalar(`SELECT count(*) FROM checklist_items WHERE completed_at IS NULL`), '6');
});

test('seeding again adds nothing and changes nothing, even after an edit', { skip }, () => {
  psql(DB, `UPDATE activities SET title = 'Edited by hand' WHERE title = 'Rossio Square' AND trip_id::text LIKE '5eed%'`);
  const before = counts();
  const fingerprint = psql(DB, `SELECT md5(string_agg(a::text, ',' ORDER BY id)) FROM activities a`);
  attempt('seed');
  attempt('seed');
  assert.equal(counts(), before);
  assert.equal(psql(DB, `SELECT md5(string_agg(a::text, ',' ORDER BY id)) FROM activities a`), fingerprint);
  assert.equal(scalar(`SELECT count(*) FROM activities WHERE title = 'Edited by hand'`), '1');
});

test('a second account gets its own, separate trips', { skip }, () => {
  const before = scalar(`SELECT count(*) FROM trips`);
  attempt('seed', { SEED_USER_EMAIL: EMAIL_B });
  assert.equal(scalar(`SELECT count(*) FROM trips`), String(Number(before) + 4));
  assert.equal(scalar(`SELECT count(*) FROM trips WHERE owner_id = '${USER_B}' AND id::text LIKE '5eed%'`), '4');
  attempt('remove', { SEED_USER_EMAIL: EMAIL_B, SEED_CONFIRM: DB });
  assert.equal(scalar(`SELECT count(*) FROM trips WHERE owner_id = '${USER_B}' AND id::text LIKE '5eed%'`), '0');
  assert.equal(scalar(`SELECT count(*) FROM trips WHERE ${SEED_TRIPS.replace(USER_A, USER_A)}`), '4');
});

test('remove and reset need the confirmation', { skip }, () => {
  refused('remove', {}, /SEED_CONFIRM/);
  refused('reset', { SEED_CONFIRM: 'nope' }, /SEED_CONFIRM/);
  assert.equal(scalar(`SELECT count(*) FROM trips WHERE ${SEED_TRIPS}`), '4');
});

test('remove deletes only the seed-owned records', { skip }, () => {
  const mine = psql(DB, `SELECT md5(string_agg(x::text, ',' ORDER BY 1)) FROM (
      SELECT t::text FROM trips t WHERE id IN ('aaaaaaaa-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000001')
      UNION ALL SELECT a::text FROM activities a WHERE title = 'Mine') x(x)`);
  attempt('remove', { SEED_CONFIRM: DB });
  assert.equal(scalar(`SELECT count(*) FROM trips WHERE id::text LIKE '5eed%'`), '0');
  for (const t of ['activities', 'bookings', 'expenses', 'expense_shares', 'checklists', 'checklist_items', 'trip_participants']) {
    assert.equal(scalar(`SELECT count(*) FROM ${t} WHERE ${t === 'activities' ? "title <> 'Mine'" : 'true'}`), '0', t);
  }
  assert.equal(scalar(`SELECT count(*) FROM trips`), '2');
  assert.equal(scalar(`SELECT count(*) FROM trips WHERE name LIKE 'Spring in Lisbon%' AND owner_id = '${USER_B}'`), '1'); // look-alike title survives
  assert.equal(psql(DB, `SELECT md5(string_agg(x::text, ',' ORDER BY 1)) FROM (
      SELECT t::text FROM trips t WHERE id IN ('aaaaaaaa-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000001')
      UNION ALL SELECT a::text FROM activities a WHERE title = 'Mine') x(x)`), mine);
});

test('a seed trip that changed owner is not removed', { skip }, () => {
  attempt('seed');
  psql(DB, `INSERT INTO trip_members (trip_id, user_id, role) SELECT id, '${USER_B}', 'MEMBER' FROM trips WHERE name LIKE 'Weekend in Porto%' AND owner_id = '${USER_A}';
            BEGIN; UPDATE trip_members SET role = 'MEMBER' WHERE role = 'OWNER' AND user_id = '${USER_A}' AND trip_id IN (SELECT id FROM trips WHERE name LIKE 'Weekend in Porto%');
            UPDATE trip_members SET role = 'OWNER' WHERE user_id = '${USER_B}' AND trip_id IN (SELECT id FROM trips WHERE name LIKE 'Weekend in Porto%');
            UPDATE trips SET owner_id = '${USER_B}' WHERE name LIKE 'Weekend in Porto%' AND owner_id = '${USER_A}'; COMMIT;`);
  attempt('remove', { SEED_CONFIRM: DB });
  assert.equal(scalar(`SELECT count(*) FROM trips WHERE name LIKE 'Weekend in Porto%' AND owner_id = '${USER_B}'`), '1');
  psql(DB, `DELETE FROM trips WHERE name LIKE 'Weekend in Porto%'`);
});

test('reset restores the pristine data in one transaction', { skip }, () => {
  attempt('seed');
  psql(DB, `UPDATE activities SET title = 'Edited by hand' WHERE title = 'Rossio Square' AND trip_id::text LIKE '5eed%'; DELETE FROM bookings WHERE trip_id::text LIKE '5eed%' AND category = 'FLIGHT'`);
  attempt('reset', { SEED_CONFIRM: DB });
  assert.equal(scalar(`SELECT count(*) FROM activities WHERE title = 'Edited by hand'`), '0');
  assert.equal(scalar(`SELECT count(*) FROM activities WHERE title = 'Rossio Square'`), '1');
  assert.equal(scalar(`SELECT count(*) FROM bookings WHERE category = 'FLIGHT'`), '3');
  assert.equal(scalar(`SELECT count(*) FROM trips WHERE ${SEED_TRIPS}`), '4');
});

test('a failure part-way leaves nothing behind (rollback)', { skip }, () => {
  attempt('remove', { SEED_CONFIRM: DB });
  const before = counts();
  psql(DB, `ALTER TABLE checklist_items ADD CONSTRAINT boom CHECK (false) NOT VALID`); // fails the LAST inserts
  try {
    assert.throws(() => attempt('seed'), (e) => e instanceof SeedError && /nothing was written/.test(e.message));
    assert.equal(counts(), before);
    // the same for a reset: the removal is undone too
    psql(DB, `ALTER TABLE checklist_items DROP CONSTRAINT boom`);
    attempt('seed');
    const seeded = counts();
    psql(DB, `ALTER TABLE checklist_items ADD CONSTRAINT boom CHECK (false) NOT VALID`);
    assert.throws(() => attempt('reset', { SEED_CONFIRM: DB }), SeedError);
    assert.equal(counts(), seeded);
  } finally {
    psql(DB, `ALTER TABLE checklist_items DROP CONSTRAINT IF EXISTS boom`);
  }
});

test('the guard itself refuses when the settings name another database', { skip }, () => {
  // seed.mjs would pass the right name; run guard.sql directly with a wrong one, as a bypass attempt
  const guard = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'guard.sql'), 'utf8');
  const bad = `BEGIN; SELECT set_config('seed.expected_db','prod',true), set_config('seed.marker','${MARKER}',true), set_config('seed.user_email','${EMAIL_A}',true);\n${guard}\nCOMMIT;`;
  assert.throws(() => psql(DB, bad), /not the selected one/);
});
