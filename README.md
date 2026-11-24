# TripSync

Collaborative group trip planning for Android, iOS and Web. See [PLAN.md](PLAN.md) for the full
product plan and roadmap (written in Portuguese).

> Status: early frontend prototype. Trips are mock data only; there is no authentication or trips API yet.

## Stack

| Layer    | Technology                                           |
| -------- | ---------------------------------------------------- |
| Frontend | React Native, Expo (SDK 58), TypeScript, Expo Router |
| Backend  | Java 21, Spring Boot 4.2, Maven, Flyway              |
| Database | PostgreSQL 17 (Docker Compose)                       |

## Structure

```text
tripsync/
├── frontend/            # Expo app (routes in src/app, code in src/{api,components,features,theme})
├── backend/             # Spring Boot modular monolith (package per feature under com.tripsync)
├── docker-compose.yml   # PostgreSQL with a named volume
├── .env.example         # Backend/DB variables (frontend has its own: frontend/.env.example)
└── PLAN.md
```

## Prerequisites

- [Docker](https://docs.docker.com/get-docker/) with Docker Compose v2
- JDK 21 (`JAVA_HOME` set). Maven is not needed: use the included `./mvnw`
- Node.js 20+ and [pnpm](https://pnpm.io/installation) 10 (`corepack enable` works)
- Optional: Android Studio emulator / Xcode simulator / Expo Go on a phone

## Run locally

```bash
# 1. Configure environment
cp .env.example .env                         # then set POSTGRES_PASSWORD
cp frontend/.env.example frontend/.env

# 2. Database
docker compose up -d db

# 3. Backend (http://localhost:8080)
cd backend && ./mvnw spring-boot:run         # Windows: mvnw.cmd spring-boot:run

# 4. Frontend (new terminal)
cd frontend && pnpm install && pnpm web        # or: pnpm start, pnpm android, pnpm ios
```

Check it works: `curl http://localhost:8080/api/v1/health` returns `{"status":"UP"}`, and the API
status badge shows "online" (in the sidebar on wide screens, on the Profile screen on phones).
`http://localhost:8080/actuator/health` also reports database status.

On a physical device or Android emulator, `localhost` is not your computer: set
`EXPO_PUBLIC_API_URL` in `frontend/.env` to your LAN IP (or `http://10.0.2.2:8080` on the Android
emulator) and add the origin to `CORS_ALLOWED_ORIGINS` if needed (web only).

## Current screens

- **My Trips** (`/`): trips split into Upcoming and Past, as responsive cards (1 to 3 columns). Data
  is typed **mock data** (`frontend/src/features/trips/mockTrips.ts`); status is derived from the
  dates. The "New trip" button is disabled for now. There is no authentication yet.
- **Profile** (`/profile`): placeholder. Shows the API status badge on phones.
- **Navigation**: left sidebar (brand, links, API status badge) from 768px wide, bottom tab bar on
  phones.

## Makefile shortcuts

A root `Makefile` is a single entry point (needs GNU Make and Node.js; works on Windows, Linux and
macOS through `scripts/dev.mjs`). It does not run `pnpm install` or start Docker: do those first.

| Command                         | What it does                                                    |
| ------------------------------- | --------------------------------------------------------------- |
| `make help`                     | List commands                                                   |
| `make run`                      | Spring Boot + Expo Web together; Ctrl+C stops both              |
| `make run-backend`              | Spring Boot only (uses `./mvnw`, requires Java 21)              |
| `make run-frontend TAG=web`     | Expo Web only (`TAG` is `web` (default), `android` or `ios`)    |
| `make test`                     | Jest + `mvnw verify`                                            |
| `make lint`                     | `pnpm lint` + `pnpm typecheck`                                  |
| `make build`                    | Backend jar (`mvnw -DskipTests package`) + `expo export` (web)  |

If either process in `make run` exits, the other is stopped and the exit code is propagated.
Windows: install Make with `choco install make` or `scoop install make`.

## Useful commands

| Where    | Command                                                                  |
| -------- | ------------------------------------------------------------------------ |
| backend  | `./mvnw verify` (compile + tests)                                        |
| frontend | `pnpm start` / `pnpm web` / `pnpm android` / `pnpm ios` (dev server)     |
| frontend | `pnpm typecheck`, `pnpm lint`, `pnpm format:check` (`pnpm format` fixes) |
| frontend | `pnpm test` (Jest, `jest-expo` preset)                                   |
| database | `docker compose down` (keeps data) / `down -v` (wipes data)              |

Frontend unit tests are pure-function tests: date parsing and trip status (`dates`), date and
participant formatting (`format`), upcoming/past partition and sorting (`partitionTrips`) and the
grid column breakpoints (`columnsFor`). There are no component or end-to-end tests yet.

## Icons

Icons use [`@react-native-vector-icons/ionicons`](https://github.com/oblador/react-native-vector-icons)
14.0.0 with `expo-font` ~58.0.12, not `@expo/vector-icons`, which the Expo docs mark as to be
deprecated and not recommended ([Expo Vector Icons guide](https://docs.expo.dev/guides/icons/),
[migration post](https://expo.dev/blog/moving-away-from-expo-vector-icons)). The package loads its
font through `expo-font` at runtime, so it needs no config plugin and works in Expo Go and on web
(dynamic loading is supported on Expo SDK 52 and later; see its
[Expo setup guide](https://github.com/oblador/react-native-vector-icons/blob/master/docs/SETUP-EXPO.md)).
Current project: Expo SDK 58 (`expo` ~58.0.26).

## Configuration notes

- Backend profiles: `dev` (default) and `prod` (`SPRING_PROFILES_ACTIVE=prod`).
- The backend reads the repo-root `.env` automatically when started from `backend/`; real
  environment variables take precedence.
- `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` (a `sb_publishable_...` key only, never secret/service_role; required
  in `prod`) configure Supabase. Email verification is described in
  `docs/supabase-email-verification-check.md`.
- Email verification throttle (`tripsync.auth.email-verification.throttle.*` in `backend/src/main/resources/application.yml`):
  `per-user-per-minute` (30), `max-tracked-users` (10000), `global-concurrent` (20), `global-per-minute` (120).
  Allowed ranges: 1..300, 100..100000, 1..200, 1..10000; additionally `per-user-per-minute` x `max-tracked-users`
  must not exceed 1000000 (startup validation fails otherwise).
  Applied before every Supabase verification call; excess requests get `429 verification_throttled` with
  `Retry-After`. Counters are per backend instance (N instances allow N times the limits; there is no shared store).
- Invitation resend records the send (and applies a 60 s cooldown and the 30-per-hour limit) but sends no email until
  a real `InvitationNotifier` is installed.
- Database schema changes go in `backend/src/main/resources/db/migration` (`V1__name.sql`, ...).
  Hibernate only validates the schema (`ddl-auto: validate`).
- Migration V5 (invitation send events) needs a stop-and-migrate deploy: stop all pre-V5 backend instances before applying
  it, and only resume invitation create/resend once every instance runs V5-compatible code (no rolling deploy).
