# TripSync

Collaborative group trip planning: one shared place for the itinerary, map, bookings, expenses and checklists, with
every member's changes appearing live.

[![CI](https://github.com/diogoguerra03/TripSync/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/diogoguerra03/TripSync/actions/workflows/ci.yml)
[![Live demo](https://img.shields.io/badge/live_demo-tripsync--frontend--omega.vercel.app-0f766e)](https://tripsync-frontend-omega.vercel.app)
![Java 21](https://img.shields.io/badge/Java-21-informational)
![Spring Boot](https://img.shields.io/badge/Spring_Boot-4.2-6db33f)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-18-336791)
![Expo](https://img.shields.io/badge/Expo-React_Native_%2B_TypeScript-1f2937)

**Live demo:** <https://tripsync-frontend-omega.vercel.app>. It runs on free-tier infrastructure, so the first request
after idle time can be slow.

Planning a trip with friends is scattered across chats, spreadsheets and booking emails, and nobody knows which version
is current. TripSync keeps one trip per group, with an owner and members, and updates everyone as changes happen.

**What it does:** a shared itinerary with a map, route legs, bookings, split expenses with balances and settlements,
checklists, invitations by email or username, and rule-based planning suggestions.

**What is worth a look technically:**

- A Spring Boot modular monolith with database-level concurrency control: versioned edits under row locks, `ON CONFLICT` idempotency, and consistent snapshot reads.
- Live collaboration over Server-Sent Events that are only announced after the transaction commits.
- Supabase JWT validation (ES256) with a single membership-based authorization component.
- A fail-closed production profile, verified TLS to PostgreSQL, and separate migration and application database roles.
- Deterministic itinerary optimisation, with the AI provider kept behind its own boundary.
- A JVM tuned and measured to run in 512 MB and 0.2 vCPU on free-tier cloud services.

## Key features

**Trips and members**

- Trips with dates, destination, currency, optional budget and an Unsplash cover photo; My Trips groups them as active, upcoming and past.
- One owner per trip (ownership can be transferred), any number of members. Invitations by email or username; an invitation is bound to an immutable user ID, so a changed username cannot redirect it.
- Members can leave; the owner can remove members. Removal takes effect on the next request.

**Itinerary**

- Activities with category, status (planned, completed, cancelled), local-time scheduling, optional location, and manual ordering within a day.
- Edits carry a version: a concurrent change returns `409` and the app keeps what the user typed for review.

**Maps and routing**

- Web map (MapLibre GL, OpenFreeMap tiles) with numbered markers per day or for the whole trip; place search by Geoapify.
- Walking and driving routes between consecutive activities, with schedule warnings when a leg does not fit.

**Bookings, expenses, checklists**

- Bookings (flight, train, bus, car rental, accommodation, restaurant, activity, other) with local times and time zones kept as entered, confirmation references and links to itinerary activities.
- Shared expenses split among participants, per-member balances, recorded settlements, an optional budget and statistics. Amounts are integers in minor units (no floating point).
- Shared checklists with templates, assignment and ordering.

**Live collaboration**

- Server-Sent Events push "something changed" signals per trip area (itinerary, expenses and so on) after the change commits; clients re-read the affected data.

**Smart planning** (see [below](#ai-and-smart-planning))

- Trip insights (budget exceeded, overlapping activities, nights without accommodation and similar), day-order suggestions that shorten a day's path, and itinerary suggestions built from real place candidates.

The original per-phase feature notes are kept as [historical documentation](docs/DEVELOPMENT_HISTORY.md).

## Technology stack

| Area                  | Technology                                                                                                                        |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Frontend              | Expo (SDK 58), React Native 0.88 with React Native Web, TypeScript, Expo Router, TanStack Query                                   |
| Backend               | Java 21, Spring Boot 4.2 (Web MVC, Security, Data JPA, Validation, Actuator), Maven; a modular monolith, one package per feature  |
| Database              | PostgreSQL (17 locally, 18.7 in production), Flyway migrations (19, forward-only), HikariCP                                       |
| Authentication        | Supabase Auth (email/password and Google OAuth); the backend is an OAuth2 resource server                                         |
| Maps and integrations | MapLibre GL with OpenFreeMap; Geoapify (places, routes, candidates); Unsplash (covers); Wikidata (destination landmark snapshots); Brevo (invitation emails, off by default, see [docs/EMAIL.md](docs/EMAIL.md)) |
| AI                    | Gemini provider behind an internal abstraction; disabled in production                                                            |
| Testing               | JUnit and Spring test slices with Testcontainers or a local PostgreSQL; Jest with React Native Testing Library and jsdom          |
| Infrastructure        | Vercel, Northflank (Docker), Aiven PostgreSQL, GitHub and GitHub Container Registry                                               |

Choices worth a sentence: a **modular monolith** keeps transactions simple (a trip's data changes atomically) while
packages stay independent; **JPA validates but never generates** the schema (`ddl-auto: validate`), so Flyway is the
only source of schema changes; **Supabase** handles identity so the API never stores passwords.

## System architecture

```mermaid
flowchart LR
    user(["Browser / mobile web"])

    subgraph runtime["Runtime"]
        fe["Vercel<br/>static Expo web export"]
        sb["Supabase Auth<br/>JWT + Google OAuth"]
        api["Northflank<br/>Spring Boot container<br/>Java 21"]
        db[("Aiven PostgreSQL 18<br/>TLS verify-full")]
    end

    subgraph ext["External providers"]
        map["OpenFreeMap tiles"]
        geo["Geoapify<br/>places, routes"]
        uns["Unsplash covers"]
    end

    user -->|loads app| fe
    user -->|sign in| sb
    user -->|"HTTPS REST + SSE<br/>Bearer JWT"| api
    user -->|"map tiles (MapLibre)"| map
    api -->|"validate JWT via JWKS"| sb
    api -->|"JDBC, TLS"| db
    api -.->|"if key configured"| geo
    api -.->|"if key configured"| uns

    subgraph deploy["Deployment (not runtime traffic)"]
        gh["GitHub monorepo"]
        ghcr["GitHub Container Registry<br/>versioned backend image"]
    end

    gh ==>|"push: automatic build"| fe
    gh -.->|"manual image build and push"| ghcr
    ghcr -.->|"manual deploy of a pinned tag"| api
```

Solid lines are runtime traffic. Dotted lines are integrations that need an API key. The frontend deploys
automatically from GitHub through Vercel; the backend image is built and deployed manually. Details:
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Engineering highlights

**Authorization in one place.** `TripAccess` is the only authorization rule: services call it, controllers never
decide. Access comes from the membership table on every call (no caching, so a removal is immediate), and a
non-member and a missing trip are indistinguishable (identical `404`), which avoids leaking which trips exist.

**Concurrency without lost updates.** Activity edits compare a version under a trip-level lock (`SELECT ... FOR UPDATE`)
and answer `409` on a stale write, even for a no-op. Membership changes, ownership transfer, invitation acceptance and
trip deletion serialise on the same row. Invitation creation uses partial unique indexes with `ON CONFLICT DO NOTHING`.

**Consistent reads.** Trip insights are computed in one `REPEATABLE READ` read-only transaction, so membership and
data belong to the same moment.

**Real-time that cannot announce uncommitted data.** Changes are handed to the event hub from a transaction
synchronization `afterCommit` hook, and creating one outside a transaction fails fast. Streams are bounded (per user
and in total), written by one writer each so a slow client blocks only itself, send a 20 s heartbeat, and close when
access ends, the token expires or the server shuts down. Delivery is best effort by design: a client re-reads after
every `ready`.

**JWT validation.** Spring Security as a stateless resource server accepting only ES256 tokens from the Supabase
JWKS, with issuer, audience and mandatory expiry checks. Default-deny: only the health endpoints are public.

**Fail-closed production configuration.** `ProductionConfigGuard` runs before any bean and refuses to start the `prod`
profile without a verifying TLS mode for the database, exact `https` CORS origins, an https Supabase URL and a
publishable (not secret) Supabase key, and refuses the provider's administrator role for the application or Flyway. Messages name the setting, never the value.

**Least-privilege database roles.** Flyway runs as a migration role that owns the schema; the application runs as a
role with DML only (no DDL, no `TRUNCATE`, no access to `flyway_schema_history`) and a connection limit sized for the
provider's 20 connections. The privilege checks are scripted (`deploy/postgres/`).

**Bounded caches and provider limits.** Route and destination caches are in-memory LRU with TTL, entry and size
bounds, and distrust a clock that moved backwards. Every outbound provider call goes through per-user and global rate
limits and concurrency gates, so a free API quota cannot be exhausted by one account. These limits are per instance and
are not spending caps.

**Deterministic itinerary optimisation.** Day-order suggestions search for a shorter path through a day's unscheduled
activities (optimal by dynamic programming up to 12 movable stops, heuristic beyond), only suggest a change that saves at least 300 m and 10 %, and
refuse when any point lacks coordinates. Proposals are opaque AES-256-GCM tokens, so the server stores nothing and a
tampered or foreign token does not open.

**AI behind a provider boundary.** A package-private `AiProvider` is reachable only through `AiService`, which applies
a budget and a circuit breaker; failures fall back instead of retrying. See [AI and smart planning](#ai-and-smart-planning).

**Running a JVM in 512 MB and 0.2 vCPU.** The image uses a layered jar, JRE-only Alpine base pinned by digest, a
non-root user, C1-only JIT, a serial GC, a 160 MB heap with capped metaspace and code cache, 20 request threads and a
pool of 6. The settings were measured locally on the real image under those limits; the constraint, not cost, shaped
them (see [Deployment](#deployment)).

**Frontend.** One breakpoint design system with tokens, reduced-motion support (durations drop to zero), 44 px touch
targets, focus trapping in sheets, ARIA/keyboard tests in jsdom, and a build step that fails if a public variable
looks like a secret or the API URL is not https.

## Security

- Stateless bearer-token authentication: Supabase ES256 JWTs checked for signature, issuer, audience and expiry; every route except health requires authentication.
- Membership-based authorization on every trip route; a non-member cannot tell a trip exists.
- PostgreSQL over TLS with `sslmode=verify-full`; separate migration and application roles, the latter without DDL rights.
- CORS restricted to the frontend origin; static security headers on the frontend; the Actuator management port is private.
- Optional Cloudflare Turnstile CAPTCHA for sign-in, sign-up, password recovery and Change password (web, off by default, verified by Supabase; native not yet supported): [docs/TURNSTILE.md](docs/TURNSTILE.md).
- Only public `EXPO_PUBLIC_*` values reach the browser; the build fails on a non-https API URL or a secret-looking variable, and the export is scanned for credentials.

Limitations (no CSP yet, no per-IP rate limiting, in-memory provider limits, not ready for public release) are listed in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#11-known-limitations).

## AI and smart planning

| Capability                                                                      | Uses a model? | State                                                                                 |
| ------------------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------- |
| Trip insights (rule-based checks)                                               | No            | Implemented                                                                           |
| Day-order suggestions (shortest path through a day)                             | No            | Implemented                                                                           |
| Itinerary suggestions from real place candidates (Geoapify, Wikidata snapshots) | No            | Implemented; working in production (owner-reported manual QA)                         |
| Gemini provider with budget and circuit breaker                                 | Yes           | Infrastructure only: not connected to any user-facing feature, disabled in production |

Smart planning is deterministic and does not depend on Gemini. Every suggestion carries its origin (`AI` or
`DETERMINISTIC`) so one can never be presented as the other.

## Testing and quality

- **Backend:** JUnit and Spring tests against a real PostgreSQL (Testcontainers or a local instance), covering persistence, authorization, concurrency, migrations and the production configuration guard.
- **Frontend:** Jest with React Native Testing Library, in a native-renderer project and a jsdom project for ARIA, keyboard and focus behaviour.
- **Static checks:** TypeScript (`tsc --noEmit`), ESLint, Prettier.
- **Build checks:** public-environment validation and a credential scan of the web export on every frontend build.
- **Deployment checks:** Docker-based integration tests in `deploy/tests/` for configuration refusal, TLS, authentication, CORS, streams and database roles, run locally.

Historical test results are recorded in [PLAN.md](PLAN.md) and [docs/DEVELOPMENT_HISTORY.md](docs/DEVELOPMENT_HISTORY.md).

## Deployment

| Component      | Provider                                         |
| -------------- | ------------------------------------------------ |
| Frontend       | Vercel (Hobby), static Expo web export           |
| Backend        | Northflank (free plan), Docker, 0.2 vCPU, 512 MB |
| Database       | Aiven free PostgreSQL 18.7                       |
| Authentication | Supabase                                         |
| Image registry | GitHub Container Registry                        |
| CI/CD          | GitHub Actions (free runners, manual image publication) |

The target cost is €0 per month, and that constraint shaped the engineering: a measured JVM budget, a 20-connection
database limit shared by two overlapping instances during a deploy, and no reverse proxy. Operational limits (single
instance, shared CPU, possible database suspension, provider quotas) and procedures are in
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Local development

Prerequisites: Docker with Compose v2, JDK 21, Node.js 20+, pnpm 10, and a free [Supabase](https://supabase.com) project.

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

`make run`, `make test`, `make lint` and `make build` wrap the same commands. Google sign-in and other setup notes are in
the [historical reference](docs/DEVELOPMENT_HISTORY.md#google-sign-in).

## Roadmap

Done: trips and collaboration, itinerary, maps and place search, expenses, checklists, bookings, live updates, routing,
deterministic smart planning, containerisation and a first cloud deployment.

Next: production verification of the Unsplash covers, place search and routing, backend CI/CD, backups with a tested restore,
a Content-Security-Policy, persistent provider-cost accounting, invitation emails, and a privacy policy with account
deletion. The detailed development record (in Portuguese) is [PLAN.md](PLAN.md).

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): architecture, domain model, flows and trade-offs
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): production infrastructure and procedures
- [docs/CI-CD.md](docs/CI-CD.md): GitHub Actions, image publication to GHCR, repository security and the release procedure
- [docs/TURNSTILE.md](docs/TURNSTILE.md): Cloudflare Turnstile configuration, rollout and rollback
- [docs/DEVELOPMENT_HISTORY.md](docs/DEVELOPMENT_HISTORY.md): historical development reference (not current)
