# TripSync

A collaborative trip planner for groups: one shared place for the itinerary, map, bookings, expenses and checklists,
with every member's changes appearing live.

[![CI](https://github.com/diogoguerra03/TripSync/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/diogoguerra03/TripSync/actions/workflows/ci.yml)
[![Live demo](https://img.shields.io/badge/live_demo-tripsync--frontend--omega.vercel.app-0f766e)](https://tripsync-frontend-omega.vercel.app)
![Java 21](https://img.shields.io/badge/Java-21-informational)
![Spring Boot 4.2](https://img.shields.io/badge/Spring_Boot-4.2-6db33f)
![PostgreSQL 18](https://img.shields.io/badge/PostgreSQL-18-336791)

**Live demo: <https://tripsync-frontend-omega.vercel.app>** (web). It runs on free-tier infrastructure with a single
backend instance, so the first request after idle time can be slow. Sign-up uses a real email address; there is no shared
demo account.

TripSync is a portfolio project, built to explore the hard parts of a small multi-user product: concurrent edits,
authorization boundaries, safe retries, background email and a deployment pipeline that fits a zero-cost budget. It is a
demo for a handful of users, not a service with an availability or scale commitment.

## Screenshots

_Screenshots, an animated walkthrough and a demonstration video will be added in Phase 14.3. This section is a
placeholder on purpose: nothing here is mocked up._

## Features

- **Trips and members.** Trips with dates, destination, currency and optional budget. One owner (transferable) and any number of members; invitations by email or username.
- **Itinerary.** Activities with category, status, local-time scheduling, location and manual ordering within a day.
- **Maps and routing.** Web map (MapLibre GL) with numbered markers per day, place search, walking and driving legs between activities, and warnings when a leg does not fit the schedule.
- **Bookings.** Flights, trains, accommodation and more, with local times and time zones kept exactly as entered, linked to itinerary activities.
- **Expenses.** Equal or exact splits, per-member balances, recorded settlements and suggested transfers. Amounts are integers in minor units; there is no floating point.
- **Checklists.** Shared, assignable and ordered, with templates.
- **Live updates.** Changes made by one member appear for the others through Server-Sent Events.
- **Rule-based planning suggestions.** Trip insights (budget exceeded, overlaps, nights without accommodation), shorter day orderings, and itinerary suggestions built from real place candidates. These do not use a language model.
- **Invitation emails.** Sent from a transactional outbox through Brevo; every invitation also appears in the invitee's in-app inbox.

**Not part of the current release:** AI features (a Gemini provider exists behind an internal boundary but is connected
to nothing user-facing and is disabled in production); native Android and iOS builds (the app is validated as a web
app; native was only tested manually in Expo Go during development); native maps; public transport routing.

## Technology

| Area           | Technology                                                                                        |
| -------------- | ------------------------------------------------------------------------------------------------- |
| Backend        | Java 21, Spring Boot 4.2 (Web MVC, Security, Data JPA, Actuator), Maven; modular monolith, one package per feature |
| Database       | PostgreSQL 18 in production (17 locally), Flyway (20 forward-only migrations), HikariCP           |
| Frontend       | Expo SDK 58, React Native Web, TypeScript, Expo Router, TanStack Query                            |
| Identity       | Supabase Auth (email/password, Google OAuth); the backend is a stateless OAuth2 resource server   |
| Integrations   | MapLibre GL + OpenFreeMap, Geoapify, Unsplash, Wikidata, Brevo, Cloudflare Turnstile              |
| Infrastructure | Vercel (frontend), Northflank (backend container), Aiven (PostgreSQL), GitHub Actions and GHCR    |

## Architecture

![TripSync system architecture: users reach a static Expo web app on Vercel, which calls a Spring Boot API container on Northflank over HTTPS REST and SSE; the API uses PostgreSQL 18 on Aiven over verified TLS, validates Supabase JWTs, sends invitations through Brevo and queries Geoapify; Cloudflare Turnstile protects sign-in.](docs/assets/architecture/system-architecture.svg)

The browser loads a static Expo web export from Vercel, signs in with Supabase Auth (email/password or Google, behind a
Cloudflare Turnstile challenge) and then talks to the Spring Boot API directly with a bearer JWT over HTTPS REST and one
SSE stream. The API validates tokens against Supabase's public keys, reads and writes PostgreSQL 18 on Aiven over
`verify-full` TLS with a restricted role, and calls Geoapify and Brevo only when configured. Frontend and backend deploy
independently on separate origins, which costs a CORS configuration but keeps each on a free plan. The diagram shows
selected production integrations only; Unsplash, OpenFreeMap tiles and Wikidata, AI and native clients are not drawn.
Editable source and the other diagrams: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#architecture-diagrams).

**Why these choices**

- **Modular monolith.** A trip's data changes atomically in one transaction, and one container fits a 512 MB budget. The cost is that features share a database and release together.
- **Flyway owns the schema.** JPA runs with `ddl-auto: validate`, so the schema changes only through reviewed, forward-only migrations.
- **Supabase for identity.** The API never stores a password and only validates a standard JWT.
- **Database locks and versions instead of a message bus.** Correctness is easier to reason about for a small collaborative domain, at the price that writes to one trip serialise.
- **SSE sends "something changed", not the data.** Authorization stays on a single read path and there is no replay state to keep. Every event costs the client a re-read, and it works on a single instance only.

## Engineering highlights

Each item below is implemented in this repository and covered by tests; the linked documents say where.

![Backend architecture: requests pass a Spring Security filter chain with ES256 JWT validation, then REST controllers with validation, application services that use TripAccess, transactions, trip-row locks, version checks and idempotency, then repositories to PostgreSQL; SSE notifications fire after commit and an email worker claims outbox rows asynchronously.](docs/assets/architecture/backend-architecture.svg)

A request passes the default-deny security filter chain, then thin REST controllers that validate input, then application
services, which are the only place that decides authorization (`TripAccess`), opens transactions, takes trip-row locks,
compares versions and applies idempotency keys. Repositories do the SQL. Two things leave the request path on purpose:
SSE change notifications, registered to fire after commit, and email, written to an outbox in the same transaction and
sent later by a worker. The diagram is a logical view, not a package dependency graph.

**Authorization in one place.** `TripAccess` is the only authorization rule; controllers never decide. The role is read
from `trip_members` on every call and never cached, so removing a member takes effect on the next request. A non-member
and a non-existent trip are indistinguishable (identical `404`), so trip IDs cannot be probed.

**Optimistic locking and concurrency control.** Activity edits carry a version, compared under a trip-row lock
(`SELECT ... FOR UPDATE`); a stale write gets `409`, and the app keeps what the user typed for review. Membership
changes, ownership transfer, invitation acceptance and trip deletion serialise on the same row. Insights are computed in
one `REPEATABLE READ` read-only transaction so membership and data come from the same moment.

**Idempotency and safe retries.** Creating an expense or settlement carries a client-generated key, enforced by a unique
constraint, so a retry after a lost response returns the original record. A client that never saw an answer can cancel
the key; a "cancellation tombstone" row, backed by database triggers, guarantees the creation will never happen, even
against an older application instance still running during a deployment. Invitation creation uses partial unique indexes
with `ON CONFLICT DO NOTHING`.

**Expense allocation and settlement.** Splits use exact integer arithmetic: an equal split gives everyone `total / n`
and the first `total % n` participants (in a defined, database-consistent order) one extra minor unit, so shares always
add up to the total. Suggested transfers are derived on demand by deterministic debtor-creditor matching. The code is
explicit that this is not guaranteed to be the fewest possible payments.

**Real-time collaboration over SSE.** Events are handed to the hub from a transaction `afterCommit` hook, so a client
can never be told about uncommitted data, and creating one outside a transaction fails fast. Streams are bounded (per
user and in total), each has one writer so a slow client blocks only itself, send a 20 s heartbeat, and close when
access ends, the token expires or the server shuts down. Delivery is best effort by design: clients re-read after every
`ready`. The owner manually confirmed live updates between authenticated browser sessions in production; this is manual acceptance evidence, not an automated or independently reproduced result.

**Transactional email outbox.** The invitation, its send event and the outbox row are written in one transaction; a
single worker claims rows with `FOR UPDATE SKIP LOCKED` and calls the provider with no database connection held.
Only failures that provably sent nothing are retried; anything ambiguous becomes `UNCERTAIN` and is never retried
automatically. The `ACCEPTED` status means the provider returned 2xx, not that the email was delivered, and the project
does not claim exactly-once delivery.

![Transactional email outbox sequence: the invitation request writes the invitation and the email intent in one database transaction; a separate worker claims the pending row with SKIP LOCKED and a lease, checks the daily budget, calls Brevo with no transaction open, and persists the outcome as ACCEPTED, PENDING for retry, UNCERTAIN, FAILED or SKIPPED.](docs/assets/architecture/transactional-email-outbox.svg)

The invitation and the email intent commit together, so a provider outage can never fail an invitation. The worker claims
rows under a lease, reserves one unit of a persistent daily budget, and calls Brevo with no database transaction open.
Retries are limited to failures known to have sent nothing (a connection that never opened, an explicit `429`); an
ambiguous outcome becomes `UNCERTAIN` and is not retried automatically. The diagram shows a simplified email-enabled path.

**Persistent email quotas and rate limiting.** A daily budget is reserved with one atomic
`INSERT ... ON CONFLICT DO UPDATE ... WHERE used < limit` before each send, survives restarts and is shared between
instances. Per-recipient and per-inviter daily limits sit on top of the existing per-invitation and per-trip limits.
The budget counts only this application's email, not the provider account as a whole.

**Authentication.** Spring Security as a stateless resource server accepting only ES256 JWTs from the Supabase JWKS,
with issuer, audience and mandatory expiry checks; default-deny with only health endpoints public. Google OAuth is
handled by Supabase. Cloudflare Turnstile protects sign-in, sign-up and password flows on the web and is verified by
Supabase; native clients are not supported.

**Fail-closed production configuration.** `ProductionConfigGuard` runs before any bean and refuses to start the `prod`
profile without verified database TLS (`verify-full`), exact `https` CORS origins, an https Supabase URL and a
publishable (not secret) key, and refuses an administrator database role. Messages name the setting, never its value.

**Least-privilege database roles.** Flyway runs as a migration role that owns the schema. The application runs as a role
with DML only: no DDL, no `TRUNCATE`, no access to `flyway_schema_history`, with a connection limit sized to the
provider's. The checks are scripted ([deploy/postgres/](deploy/postgres/)) and were run before and after the V20
migration in production.

**Container hardening and a measured resource budget.** Layered jar, JRE-only Alpine base pinned by digest, non-root
user, no secrets in layers (scanned), a private management port. The JVM settings (160 MB heap, serial GC, C1-only JIT)
were measured on the real image under the production limits of 0.2 vCPU and 512 MB, because that constraint, not cost,
shaped them.

**Delivery pipeline.** GitHub Actions run backend tests against a real PostgreSQL 18 service container with Flyway, and
the frontend checks and exports. Image publication is a deliberate manual step that rebuilds nothing: the validated image
file from the CI run is smoke-tested, scanned with Trivy (fixed critical vulnerabilities block publication), given an
SBOM, pushed under an immutable tag and given a provenance attestation. Actions are pinned by commit SHA. Production runs
a pinned image digest, not a tag.

The pipeline is drawn in [CI/CD and deployment](#cicd-and-deployment) below.

**Backup, restore and rollback.** A production dump was restored into an isolated cluster and the V20 migration and a
rollback to the previous image's application files were rehearsed on it before deployment. Rollback needs no down
migration. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#13-v20-release-backup-deployment-and-rollback).

## Testing and quality

| What                          | Evidence                                                                                                  |
| ----------------------------- | --------------------------------------------------------------------------------------------------------- |
| Backend test suite            | 5528 passing tests, owner-reported; JUnit and Spring slices against a real PostgreSQL (Testcontainers locally, a service container in CI) |
| Frontend test suite           | 4298 passing tests (Jest, React Native Testing Library, plus a jsdom project for ARIA, keyboard and focus)  |
| CI on every pull request      | Backend tests with the check that no database test was skipped; TypeScript, ESLint, Prettier; web export checks |
| Deployment integration tests  | Docker-based tests in `deploy/tests/` for configuration refusal, TLS, authentication, CORS, streams and database roles; run locally by the owner, not in CI |
| Rehearsals                    | V20 migration and rollback rehearsed on synthetic data and on a restored production backup (56 passed, 0 failed) |

Automated tests, rehearsals and production smoke tests are different kinds of evidence, and the project records them
separately: see the [Phase 13 closure report](docs/PHASE-13-CLOSURE.md). There is no automated browser end-to-end suite
in CI and no production load test.

## Security

- Stateless bearer-token authentication; every route except health requires a valid token. No cookie ever authenticates a request, which is why CSRF protection is disabled ([reasoning and a regression test](docs/SECURITY-REVIEW.md)).
- Membership-based authorization on every trip route, with identical responses for "not a member" and "does not exist".
- PostgreSQL over TLS with `sslmode=verify-full` and a pinned CA; separate migration and application roles.
- CORS restricted to the frontend origin; static security headers on the frontend; the Actuator management port is private.
- Only public `EXPO_PUBLIC_*` values reach the browser; the build fails on a non-https API URL or a secret-looking variable, and the web export is scanned for credentials.
- CodeQL and Dependabot are enabled, GitHub Actions are pinned by SHA, and `main` requires a pull request and passing CI (solo maintainer, so no required reviewer).

Security is a continuing process here, not a finished state. Open items are listed under
[Known limitations](#known-limitations) and in [docs/SECURITY-REVIEW.md](docs/SECURITY-REVIEW.md). No scanner result is
treated as proof that the application is secure, and no alert has been dismissed to make a report look clean.

## CI/CD and deployment

| Component      | Provider                                                                 |
| -------------- | ------------------------------------------------------------------------ |
| Frontend       | Vercel (Hobby), static Expo web export, deployed automatically from `main` |
| Backend        | Northflank free plan (0.2 vCPU, 512 MB), Docker image pinned by digest   |
| Database       | Aiven free PostgreSQL (1 CPU, 1 GB RAM, 1 GB storage, 20 connections)    |
| Authentication | Supabase                                                                 |
| Registry       | GitHub Container Registry                                                |

![CI/CD pipeline: pull requests run full CI against a protected main branch; Vercel deploys the frontend automatically from main; a manual workflow run on main repeats full CI, builds and validates the backend image once, scans it with Trivy, publishes it to GHCR with an SBOM and provenance attestation, and the owner then deploys the pinned digest to Northflank by hand, with rollback to a known prior digest.](docs/assets/architecture/cicd-pipeline.svg)

Pull requests run the full CI; `main` is protected and requires those checks. The frontend deploys automatically from
`main` through Vercel. The backend does not: a manual workflow run repeats the full CI for the selected commit, builds the
image once, smoke-tests and scans it (a fixable critical finding blocks publication), and publishes it to GHCR. Rolling it
out to Northflank is a separate manual step by digest. CodeQL and Dependabot run independently and are not part of that
gate.

Backend deployment is manual by design: publish the validated image, record its digest, back up, check privileges,
deploy the digest, check again. The full procedure and rollback are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) and
[docs/CI-CD.md](docs/CI-CD.md). The recurring-cost target is zero, and that shaped the design: a measured JVM budget, a
connection budget that tolerates two overlapping instances during a deploy, and no reverse proxy.

## Local development

Prerequisites: Docker with Compose v2, JDK 21, Node.js 20+, pnpm 10 and a free [Supabase](https://supabase.com) project.

```bash
cp .env.example .env                      # set POSTGRES_PASSWORD, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY
cp frontend/.env.example frontend/.env    # set EXPO_PUBLIC_SUPABASE_URL, EXPO_PUBLIC_SUPABASE_ANON_KEY

docker compose up -d db                   # PostgreSQL 17

cd backend && ./mvnw spring-boot:run      # http://localhost:8080 (Windows: mvnw.cmd)
cd frontend && pnpm install && pnpm web   # in a new terminal
```

Check: `curl http://localhost:8080/api/v1/health` returns `{"status":"UP"}`. Geoapify and Unsplash keys are optional;
without them place search, routes and covers answer `503`.

```bash
cd backend && ./mvnw verify               # needs PostgreSQL
cd frontend && pnpm typecheck && pnpm lint && pnpm format:check && pnpm test
```

`make run`, `make test`, `make lint` and `make build` wrap the same commands. Google sign-in setup notes are in the
[historical reference](docs/DEVELOPMENT_HISTORY.md#google-sign-in).

## Known limitations

- **Scale and availability.** One backend instance on a shared 0.2 vCPU; a deploy or crash is a visible outage of about 45 s. SSE state and provider limits are per instance. There is no high-availability design and no load test. Resource observations in production (about 360 MiB of memory, six database connections) come from a short period of light traffic and say nothing about long-term stability or scale.
- **Operations.** Aiven's managed backups exist (owner saw a latest backup about 23 hours old and an oldest about five days old), but there is no independent off-site backup procedure; only a manual backup and restore were verified, and the managed backups were never restored. Northflank and Aiven dashboards give provider monitoring (reviewed manually by the owner), but there is no external uptime monitoring, application-level observability or automated alerting. There is no backend continuous deployment, and the free database can be suspended by its provider.
- **Abuse protection.** No per-IP rate limiting in front of the API, no Content-Security-Policy, and provider spend is limited only by in-memory counters that reset on restart.
- **Authentication.** Cloudflare Turnstile is web-only; rejection of an invalid token still needs a controlled check. Supabase "Require current password" is off until its interaction with password recovery is verified. Access tokens stay valid until expiry (one hour) after other sessions are revoked.
- **Email.** `ACCEPTED` is provider acceptance, not delivery, and no delivery webhook is consumed. Email tracking could not be fully disabled in the provider dashboard.
- **Dependencies.** Five Moderate advisories in frontend development tooling (`glob`, `minimatch`) are open, deliberately deferred and documented; one CodeQL alert about disabled CSRF protection awaits the owner's decision. See [docs/SECURITY-REVIEW.md](docs/SECURITY-REVIEW.md).
- **Product.** Native apps and native maps are not validated; the place and routing providers' terms need review before any public launch; account deletion and a privacy policy do not exist yet; some acceptance scenarios were never verified (listed in the closure report).
- **Licence.** No open-source licence has been chosen yet, so by default all rights are reserved.

Roadmap: the remaining portfolio work (screenshots, a demonstration video, CV and interview material) is tracked in
[PLAN.md](PLAN.md) as Phase 14. No new features are planned while the project is feature-frozen.

## Documentation

- [docs/PHASE-13-CLOSURE.md](docs/PHASE-13-CLOSURE.md): production evidence, residual risks and maintenance tasks
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): architecture, domain model, flows and trade-offs
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): production infrastructure, release sequence and rollback
- [docs/CI-CD.md](docs/CI-CD.md): GitHub Actions, image publication and repository security
- [docs/SECURITY-REVIEW.md](docs/SECURITY-REVIEW.md): CodeQL and Dependabot review
- [docs/EMAIL.md](docs/EMAIL.md): the email outbox, limits and behaviour
- [docs/TURNSTILE.md](docs/TURNSTILE.md): Cloudflare Turnstile configuration and rollback
- [docs/DEVELOPMENT_HISTORY.md](docs/DEVELOPMENT_HISTORY.md): historical development record (not current)
- [PLAN.md](PLAN.md): the detailed development plan and phase log (in Portuguese)
