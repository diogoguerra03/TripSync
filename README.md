# TripSync

Collaborative group trip planning for Android, iOS and Web. See [PLAN.md](PLAN.md) for the full
product plan and roadmap (written in Portuguese).

> Status: initial project setup only. No authentication or business features yet.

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
- Node.js 20+ and npm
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
cd frontend && npm install && npm run web    # or: npm start, npm run android, npm run ios
```

Check it works: `curl http://localhost:8080/api/v1/health` returns `{"status":"UP"}`, and the home
screen shows "API: online". `http://localhost:8080/actuator/health` also reports database status.

On a physical device or Android emulator, `localhost` is not your computer: set
`EXPO_PUBLIC_API_URL` in `frontend/.env` to your LAN IP (or `http://10.0.2.2:8080` on the Android
emulator) and add the origin to `CORS_ALLOWED_ORIGINS` if needed (web only).

## Useful commands

| Where     | Command                                              |
| --------- | ---------------------------------------------------- |
| backend   | `./mvnw verify` (compile + tests)                    |
| frontend  | `npm run lint`, `npm run typecheck`, `npm run format` |
| database  | `docker compose down` (keeps data) / `down -v` (wipes data) |

## Configuration notes

- Backend profiles: `dev` (default) and `prod` (`SPRING_PROFILES_ACTIVE=prod`).
- The backend reads the repo-root `.env` automatically when started from `backend/`; real
  environment variables take precedence.
- Database schema changes go in `backend/src/main/resources/db/migration` (`V1__name.sql`, ...).
  Hibernate only validates the schema (`ddl-auto: validate`).
