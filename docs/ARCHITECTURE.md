# TripSync architecture

This document describes the system as implemented and deployed. Where something is implemented but not validated in
production, it says so. The feature-by-feature record is [DEVELOPMENT_HISTORY.md](DEVELOPMENT_HISTORY.md); the deployment procedure is
[DEPLOYMENT.md](DEPLOYMENT.md).

## Architecture diagrams

Four approved diagrams, each an SVG export with its editable [Draw.io](https://www.drawio.com/) source, in
[assets/architecture/](assets/architecture/). Edit the `.drawio` file and re-export the SVG; do not edit the SVG by hand.

| Diagram | SVG | Editable source | Shows |
| --- | --- | --- | --- |
| System architecture | [svg](assets/architecture/system-architecture.svg) | [drawio](assets/architecture/system-architecture.drawio) | Production topology and selected integrations |
| Backend architecture | [svg](assets/architecture/backend-architecture.svg) | [drawio](assets/architecture/backend-architecture.drawio) | Request path, services, persistence, SSE and the email worker (logical view) |
| Transactional email outbox | [svg](assets/architecture/transactional-email-outbox.svg) | [drawio](assets/architecture/transactional-email-outbox.drawio) | Atomic write, lease-based claim, outcomes and retry boundaries (simplified, not exactly-once) |
| CI/CD pipeline | [svg](assets/architecture/cicd-pipeline.svg) | [drawio](assets/architecture/cicd-pipeline.drawio) | Pull request CI, manual image publication and deployment, automatic frontend deployment |

The Mermaid diagrams below are kept because they carry detail the SVGs omit (OpenFreeMap, Unsplash and Wikidata in
section 1, the domain model, the authentication sequence, the smart-planning flow). Further diagrams (authentication and
authorization, concurrent editing and SSE, idempotency and cancellation, entity-relationship, database roles, migration and
rollback) are optional future documentation, not planned work.

## 1. System overview

```mermaid
flowchart LR
    user(["Browser / mobile web"])
    fe["Vercel<br/>static Expo web export"]
    sb["Supabase Auth<br/>(JWT, Google OAuth)"]
    api["Northflank<br/>Spring Boot 4.2, Java 21<br/>8080 public, 8081 private"]
    db[("Aiven PostgreSQL 18.7<br/>sslmode=verify-full")]
    tiles["OpenFreeMap<br/>tiles and style"]
    geo["Geoapify<br/>places, routes, candidates"]
    uns["Unsplash<br/>cover photos"]
    wd["Wikidata<br/>landmark snapshots (operator CLI)"]

    user -->|static assets| fe
    user -->|"sign in, token refresh"| sb
    user -->|"REST + SSE over HTTPS<br/>Authorization: Bearer"| api
    user -->|"tiles (MapLibre, in the browser)"| tiles
    api -->|"JWKS (ES256 keys)"| sb
    api -->|"Flyway (migrator role)<br/>HikariCP (app role)"| db
    api -.->|"key required"| geo
    api -.->|"key required"| uns
    wd -.->|"manual refresh, stored in db"| db
```

Three properties define the topology:

- **The browser talks to the API directly.** Nothing is proxied through Vercel. The API is a separate origin, so CORS
  is an explicit allow-list of the frontend origin.
- **The backend never sees a password.** Supabase issues the tokens; the backend only verifies them against the
  project's public keys.
- **The map is rendered in the browser.** Tile and style requests go from the browser to OpenFreeMap; the backend is
  involved only in place search, routing and candidate retrieval, which are Geoapify calls.

Dotted lines are integrations that need an API key. Geoapify and Unsplash are implemented and their variables are
configured in Northflank, but their behaviour in production has not been explicitly confirmed yet.

## 2. Backend

A **modular monolith**: one Spring Boot application, one package per feature under `com.tripsync`. Feature packages are
`trip`, `invitation`, `itinerary`, `booking`, `expense`, `checklist`, `realtime`, `routing`, `places`, `cover`,
`planning`, `snapshot`, `ai`, `user`, `auth`, `config`, `health` and `common`. Packages expose small interfaces
(for example `TripChanges`, `TripParticipation`, `ItineraryStops`) rather than their repositories, so the itinerary
does not reach into the expense tables.

Layering inside a feature is conventional: controller (HTTP and validation), service (transactions and rules),
repository (Spring Data JPA, plus native SQL where locking or `ON CONFLICT` is needed). Controllers never decide
authorization.

**Errors** are `application/problem+json` produced by one handler, with generic details and no stack traces
(`ApiExceptionHandler`, and `server.error.*` kept at its safe defaults). Feature-specific conditions have stable
machine-readable codes (for example `409` for a stale version, `429` with `Retry-After` for a throttled provider,
`503` for an unconfigured or exhausted provider).

**Inputs** use strict deserialisers (no silent coercion of dates or strings) and bounded body reading with per-endpoint
caps.

### Frontend

An Expo (React Native) application with Expo Router, built and shipped as a **static web export**; Android and iOS
builds run from the same code but have not been validated on devices beyond a manual Android test during development.
`src/app` holds routes, `src/api` the typed API client (a single `fetch` wrapper that distinguishes HTTP, network,
timeout, invalid-response and session errors), `src/features/<area>` the screens and logic per area, and `src/theme`
the design tokens. Server state uses TanStack Query. The `realtime` feature consumes the event stream and invalidates
the affected queries. Maps are MapLibre GL on the web; native apps show the list only.

## 3. Domain model

Tables come from 19 Flyway migrations (`V1` to `V19`).

```mermaid
erDiagram
    users ||--o{ trip_members : "belongs to"
    trips ||--o{ trip_members : has
    trips ||--o{ trip_invitations : has
    trips ||--o{ activities : has
    trips ||--o{ bookings : has
    trips ||--o{ expenses : has
    trips ||--o{ settlements : has
    trips ||--o{ checklists : has
    trips ||--o{ trip_participants : has
    expenses ||--o{ expense_shares : "split into"
    checklists ||--o{ checklist_items : has
    bookings }o--o| activities : "may link"
```

Not drawn: `trip_departures` (who left and when, so an old invitation cannot silently readd someone),
`trip_invitation_sends`, `creation_cancellations` (tombstones for uncertain creations), `suggestion_applications`
(idempotency record for applied suggestions), and `destination_snapshots` / `snapshot_places` (Wikidata landmark data).

Rules that shape the model:

- A trip has **exactly one owner** and any number of members, stored in `trip_members`; ownership can be transferred
  and the old owner becomes a member.
- Activity times are **local to the destination** and never converted between time zones; bookings keep the entered
  local time plus an IANA zone.
- Money is stored as **integer minor units** with a currency per trip; shares and settlements are integers.
- Usernames are a mutable public identifier; **authorization and invitations bind to the immutable user ID**.

## 4. Authentication and authorization

```mermaid
sequenceDiagram
    participant B as Browser
    participant S as Supabase Auth
    participant A as API (Spring Security)
    participant D as PostgreSQL
    B->>S: sign in (password or Google)
    S-->>B: access token (ES256 JWT)
    B->>A: request + Authorization: Bearer
    A->>S: fetch JWKS (cached by the decoder)
    A->>A: verify signature (ES256 only), issuer, audience, exp
    A->>D: membership lookup for this trip and user
    D-->>A: role or nothing
    A-->>B: 200, 403 (member without the role) or 404 (not a member)
```

- **Authentication** is a stateless OAuth2 resource server. Only ES256 is accepted; issuer, audience and `exp` are
  mandatory. Only `GET /api/v1/health` and the Actuator health paths are public; everything else is default-deny.
  There are no cookies, so CSRF protection is disabled deliberately and CORS runs without credentials.
- **Authorization** is one component, `TripAccess`: the role is read from `trip_members` on every call, never from the
  request and never cached. A non-member and a non-existent trip produce identical `404` responses; a member without the
  needed role gets `403`. Owner-only operations: edit and delete the trip, remove members, transfer ownership,
  manage the cover, invite.
- **Provisioning:** a user row is created on first use, race-free, so a first request can arrive before `GET /me`.
- **Email trust:** an email invitation is honoured only for an account whose email Supabase reports as verified
  (`GET /auth/v1/user`), behind a throttle.
- The username gate ("choose a username before anything else") is enforced in the frontend, not by the API.

## 5. Database architecture

- **Schema ownership.** Flyway is the only way the schema changes; Hibernate runs with `ddl-auto: validate`. Migrations
  are forward-only and strict in production (`validate-on-migrate`, no out-of-order, no baseline, `clean` disabled).
  Flyway takes a PostgreSQL advisory lock, so it needs a direct connection, not a transaction-mode pooler.
- **Two roles.** `tripsync_migrator` runs Flyway on its own connection and owns every object. `tripsync_app` is the
  runtime role: DML and sequence use only, no DDL, no `TRUNCATE`, no temporary tables, no access to
  `flyway_schema_history`. Role connection limits (app 12, migrator 2) keep two overlapping instances plus Flyway inside
  the provider's 20 connections. The provider administrator (`avnadmin`) is refused by the start-up guard for either.
  Scripts: `deploy/postgres/`.
- **Transactions and consistency.**
  - Writes that must be serialised lock the trip row (`SELECT ... FOR UPDATE`): activity edits, membership changes,
    ownership transfer, invitation acceptance, trip patch and delete.
  - Activity updates are conditional on a version (`updateIfUnchanged`); a stale version is a `409`, even for a no-op.
  - Invitation creation and participant rows use partial unique indexes and `ON CONFLICT DO NOTHING`.
  - Several services use explicit `REPEATABLE READ` read-only transactions (insights, bookings and checklist
    snapshots) so one response reads one consistent state.
  - Read-modify-write paths run at `READ COMMITTED` with the locks above rather than relying on a stricter global
    isolation level.
  - Destination snapshot activation takes `pg_try_advisory_xact_lock` so a second refresh of the same destination
    cannot interleave.
- **Connection pool.** HikariCP sized by `DB_POOL_MAX` (6 in production), keep-alive 4 min and max lifetime 25 min,
  both below typical idle cut-offs of managed providers; initialization fails after 30 s so a restart policy retries.
- **Transport.** TLS with `sslmode=verify-full` and the provider CA mounted as a file. pgjdbc does not use the Java
  trust store for this mode and does not accept `sslrootcert=system` in the version used (measured), so the CA file is
  required.

## 6. Real-time updates

Server-Sent Events at `GET /api/v1/trips/{tripId}/events`, authenticated like any other route.

1. A service changes data inside a transaction and calls `TripChanges.changed(tripId, areas...)`.
2. `CommittedTripChanges` registers the notification as an `afterCommit` synchronization. Announcing outside a
   transaction throws, so a notification can never precede its commit.
3. `RealtimeHub` (in memory, per instance) records the changed _areas_ (`TRIP`, `MEMBERS`, `ITINERARY`, `FINANCE`,
   `BOOKINGS`, `CHECKLISTS`) for each subscribed stream; one dispatcher re-reads the trip's members from committed data
   once per changed trip; one writer per stream does the I/O.
4. The event says which areas changed, not their content. Clients re-read through the normal authorized API.

Streams are bounded (5 per user, 200 per instance in the documented configuration), heartbeat every 20 s, closed after
30 min, when the token expires, when the member is removed, when the trip is deleted, and on shutdown (clients are told to
reconnect first). Nothing is stored or replayed: **whenever delivery cannot be trusted the stream is closed** and the
client resynchronises. Because state is in memory, multiple backend instances would not see each other's changes; the
deployment is a single instance.

Behaviour of Northflank's ingress with long-lived streams was not verified in production.

## 7. External integrations

| Integration   | Used for                                               | Where it runs                                                | Failure behaviour                                  |
| ------------- | ------------------------------------------------------ | ------------------------------------------------------------ | -------------------------------------------------- |
| Supabase Auth | tokens (JWKS), email verification lookup               | backend and browser                                          | no valid token, no access                          |
| OpenFreeMap   | map style and tiles                                    | browser only                                                 | map does not draw; lists keep working              |
| Geoapify      | place search, walking/driving routes, place candidates | backend only                                                 | `503` codes; manual locations never depend on it   |
| Unsplash      | cover search and choice                                | backend only (images load from Unsplash URLs in the browser) | `503 cover_unavailable`; saved covers keep working |
| Wikidata      | landmark snapshots for destinations                    | operator-run CLI, stored in the database                     | requests never call Wikidata live                  |
| Brevo         | invitation notification emails (and Supabase SMTP)     | backend worker (HTTPS API); Supabase uses its SMTP           | invitations never depend on it; outbox, no retry of ambiguous sends |

Every outbound call goes through shared gates: per-user and global rate limits, concurrency caps, bounded response
sizes and timeouts, and no automatic retry (the JDK client's retry is limited to one). The limits are in memory per
instance: a restart resets them, and they are not spending caps. Provider keys exist only in the backend environment.
Attribution links returned by providers are carried through the API and displayed.

**Invitation emails (Phase 13, off by default).** A PostgreSQL transactional outbox (`email_outbox`) is written in the same
transaction as the invitation; one worker thread delivers it through Brevo with no transaction held during the request,
`SKIP LOCKED` claims, bounded retries only for provably-unsent failures, no automatic retry of ambiguous outcomes (Brevo documents
no idempotency key), a persistent daily budget (`email_daily_budget`) and per-recipient and per-inviter limits. The email is
built at send time from the current invitation, so revoked, accepted or expired invitations are never sent. Unlike the in-memory
limits above, the email budget survives restarts. Details: [EMAIL.md](EMAIL.md).

## 8. Smart planning and AI architecture

```mermaid
flowchart TD
    req["POST .../itinerary-suggestions"] --> cand["CandidateService<br/>Geoapify + destination snapshot"]
    cand --> rules["CandidateRules<br/>filter, dedupe, rank, select"]
    rules --> strat{"SuggestionStrategy"}
    strat -->|"in use"| det["DeterministicSuggestions<br/>origin = DETERMINISTIC"]
    strat -.->|"not wired"| ai["AI via AiService<br/>origin = AI, falls back to deterministic"]
    det --> prop["Proposal: AES-256-GCM token<br/>(nothing stored)"]
    prop --> apply["POST .../itinerary-suggestion-applications<br/>re-validates, applies in one transaction"]
```

- **Insights** (`GET .../insights`): nine deterministic checks computed on demand in one `REPEATABLE READ` read-only
  transaction (budget exceeded, activities outside the trip dates, overlapping activities, nights without accommodation
  and so on). Nothing is stored or sent to a provider.
- **Day order** (`POST .../day-order-suggestions`): a shorter path through a day's unscheduled, planned activities.
  Optimal by dynamic programming up to 12 movable stops, heuristic beyond. Distances are straight-line; a change must
  save at least 300 m and 10 %. It refuses when any point lacks coordinates or is transport. Applying a suggestion is a
  separate, validated call.
- **Itinerary suggestions**: candidates come from Geoapify plus an optional Wikidata landmark snapshot held in the
  database; the deterministic strategy shares the chosen places among days by direction from their centre and assigns a
  part of the day. Candidate retrieval is off unless `TRIPSYNC_CANDIDATES_ENABLED` is set and a key exists.
- **AI foundation** (`com.tripsync.ai`): an `AiProvider` interface (package-private, one Gemini implementation), an
  `AiService` that is the only way in, a request budget, and a circuit breaker (open on server errors, timeouts and
  network failures, half-open probes, never retries). It is **not connected to any endpoint**: the only
  `SuggestionStrategy` in use is deterministic, and `SuggestionOrigin` exists so an AI plan, when added, can never be
  presented as a deterministic one. AI is disabled in production (`TRIPSYNC_AI_ENABLED=false`).
- **Proposals as tokens.** A suggestion proposal is an opaque, authenticated token, so the server keeps no proposal
  state; a changed, truncated or foreign token fails to open and the apply step re-checks the trip.

Offline quality gates for candidates (including a pending human relevance review) are in
[hybrid-candidates-12.3C.1G.md](hybrid-candidates-12.3C.1G.md) and [live-validation-12.3B.md](live-validation-12.3B.md).

## 9. Security boundaries

| Boundary        | Control                                                                                                                             |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Internet to API | HTTPS terminated by Northflank; authentication on every route except health; strict CORS to one origin; header and body size limits |
| API to database | TLS `verify-full`; separate migrator and application roles; connection limits per role                                              |
| Management      | Actuator on port 8081 bound to `127.0.0.1` in the container, health only, no details; not exposed                                   |
| Browser bundle  | only `EXPO_PUBLIC_*`; build-time check and export scan for credential patterns; Supabase publishable key only                       |
| Providers       | keys only in backend environment; per-user and global limits; attribution preserved                                                 |
| Startup         | `ProductionConfigGuard` fails closed before any bean is created                                                                     |
| Image           | non-root uid 10001, JRE-only base pinned by digest, no secrets in layers (checked locally)                                          |

## 10. Decisions and trade-offs

| Decision                                              | Why                                                                        | Cost                                                     |
| ----------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------- |
| Modular monolith                                      | atomic multi-table changes, one deployable, fits 512 MB                    | features share a database and release together           |
| Supabase for identity                                 | no password storage, Google OAuth, standard JWT                            | external dependency; the username gate is client-side    |
| Database locks and versions instead of a message bus  | correctness is easier to reason about for a small team domain              | writes to one trip serialise                             |
| SSE with "what changed" signals, not payloads         | one authorization path; no replay state                                    | every event costs a re-read; single instance only        |
| Deterministic planning first, AI behind a boundary    | predictable, testable, free to run                                         | suggestions are simple rules, not language-model quality |
| In-memory caches and rate limits                      | no extra infrastructure                                                    | per instance, reset on restart, not spending caps        |
| Static web export on Vercel, API on a separate origin | free hosting, independent deploys                                          | CORS configuration; no edge rate limiting                |
| Docker image, one image for every environment         | same artefact locally and in production; configuration is environment only | image is built and deployed manually today               |
| PostgreSQL outbox for email, no queue service                       | atomic with the invitation; no new infrastructure; restart-safe            | polling worker; `ACCEPTED` is provider acceptance, not delivery |
| Free tiers as a design constraint                     | forced measured resource budgets                                           | a shared 0.2 vCPU, about 40 s start-up, single instance  |

## 11. Known limitations

- Single backend instance; every deploy or crash is a visible outage of roughly 45 s. Real-time state and provider
  limits are per instance.
- No per-IP rate limiting in front of the API; unauthenticated flooding of a 0.2 vCPU instance is cheap.
- No Content-Security-Policy; no independent off-site backups (Aiven's managed backups exist but were not restored; one manual backup was restored); no backend CD; no production load test.
- Provider spend is limited by in-memory counters only. Geoapify and Unsplash terms need review before public release
  ([PLAN.md](../PLAN.md) section 15).
- Invitation emails work in production (one end-to-end delivery confirmed by the owner, 2026-12-21; see
  [PHASE-13-CLOSURE.md](PHASE-13-CLOSURE.md)) but are controlled by a setting; delivery is not observed by the application (no webhook),
  and a gmail.com sender may land in spam. Invitations always appear in the invitee's in-app inbox.
- Native (Android and iOS) apps are not validated beyond a manual development test; native maps are not implemented.
- Routing, place search, candidates and covers are implemented and tested. Itinerary suggestions (Geoapify candidates) and map markers were confirmed in production by the owner's manual QA; production verification of covers (Unsplash), place search and routing is still pending.
- Gemini is not connected to any user-facing feature.
