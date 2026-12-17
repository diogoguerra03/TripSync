> **Status note (2026-12-17):** this architecture has since been deployed; what was confirmed is summarised in [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md). The text below is the original pre-deployment guide: its *measured* and *unverified* markers describe what was known when it was written.

# Deploying the backend on Northflank (Developer Sandbox) with Aiven Free PostgreSQL

Architecture C of Phase 13.2. Nothing here has been executed against Northflank or Aiven: the sizes, the database roles and
the start-up behaviour were **measured locally** (marked *measured*); everything about the platforms themselves is marked
*unverified* and must be checked while following this guide (Phase 13.3).

Targets: Northflank Developer Sandbox, Europe-West (London), one always-on service on `nf-compute-20` (0.2 shared vCPU,
512 MB); Aiven Free PostgreSQL 18.7, database `tripsync_prod`, **20 connections maximum**; roles `avnadmin` (provider
administrator, used only to provision), `tripsync_migrator` (Flyway) and `tripsync_app` (runtime). Frontend:
`https://tripsync-frontend-omega.vercel.app`.

## 0. Order of operations (read first)

The frontend build **fails by design** until `EXPO_PUBLIC_API_URL` is set to an https, non-localhost URL
(`frontend/scripts/check-public-env.mjs`). A failed Vercel build does not replace the live deployment (*assumed*, standard
Vercel behaviour; check the deployment list), but do not rely on it: **do not merge or push the Phase 13.2 `vercel.json`
change before step 7.**

1. Database roles and grants (section 1), as `avnadmin` then as `tripsync_migrator`.
2. Publish the image to GHCR and make the package public (section 2).
3. Create the Northflank service with its secrets and the CA secret file (sections 3-5), deploy, wait for *healthy*.
4. Re-run `migrator-grants.sql` as the migrator and `verify-privileges.sql` as the administrator (section 1, steps 4-5).
5. Check `https://<northflank-url>/api/v1/health` and the logs (no password, "Successfully applied N migrations").
6. Add nothing to Supabase or Google (already configured by the owner). Confirm `CORS_ALLOWED_ORIGINS` holds exactly the Vercel origin.
7. **Only now** set `EXPO_PUBLIC_API_URL=https://<northflank-url>` in the Vercel project (Production), then deploy the frontend.
8. Sign in with Google from the Vercel site and create a trip (the production sign-in flow has never been validated).

## 1. Least-privilege database roles (`deploy/postgres/`)

*Measured* on a disposable PostgreSQL 18.7 over verify-full TLS with a non-superuser administrator that owns the database
(`deploy/tests/run-integration.sh roles`: 45/45).

What the roles are allowed to do:

| Role | Used by | May | May not |
| --- | --- | --- | --- |
| `avnadmin` | the owner, by hand, only to provision | everything | be configured anywhere in the application (the guard refuses it) |
| `tripsync_migrator` | Flyway at start-up (`FLYWAY_USER`) | CONNECT, CREATE in `public`; owns every table, sequence, function and `flyway_schema_history` | have a connection pool (limit 2, one connection while starting) |
| `tripsync_app` | the running backend (`POSTGRES_USER`) | CONNECT, USAGE on `public`; SELECT/INSERT/UPDATE/DELETE on tables; USAGE/SELECT on sequences | create, alter, drop or truncate anything; touch `flyway_schema_history`; create temporary tables |

Procedure (passwords through `PGPASSWORD` in your shell, never in a file in the repository; add
`sslmode=verify-full sslrootcert=<aiven-ca.pem>` to every connection):

1. As `avnadmin`: `psql "<conninfo>" -v ON_ERROR_STOP=1 -v db=tripsync_prod -v migrator=tripsync_migrator -v app=tripsync_app -f deploy/postgres/provision-roles.sql`
   (revokes the PUBLIC defaults, grants connect/schema usage, sets connection limits 12 for the app and 2 for the migrator).
2. As `tripsync_migrator`: `psql "<conninfo>" -v ON_ERROR_STOP=1 -v app=tripsync_app -f deploy/postgres/migrator-grants.sql`
   (default privileges for every future table and sequence the migrator creates, so a new migration needs no extra step).
3. Deploy the backend (section 3). Flyway creates the schema as the migrator.
4. **Again** as `tripsync_migrator`: `migrator-grants.sql`. The first deployment created `flyway_schema_history` with the default
   grants, which made it readable and writable by the app role (*measured*); this run revokes that. The window is the time between
   the first successful start and this step; the application never reads or writes that table. A later migration does not recreate
   the table, so the revoke persists (*measured*: a later migration's new table is usable by the app, the history stays closed).
5. As `avnadmin`: `psql ... -v migrator=tripsync_migrator -v app=tripsync_app -f deploy/postgres/verify-privileges.sql`: all 10 rows must show `t`.

Only the owner of an object can grant on it, and a provider administrator that is not a superuser cannot use
`ALTER DEFAULT PRIVILEGES FOR ROLE <other role>`; that is why step 2 runs as the migrator (*measured* with such an administrator).
The scripts need PostgreSQL 15 or later (the `public` schema no longer grants CREATE to everyone). The roles must be created
by `avnadmin` (the creator holds the ADMIN OPTION that `ALTER ROLE ... CONNECTION LIMIT` needs on PostgreSQL 16+; *measured*).

**Connection budget (20):** runtime pool 6 (`DB_POOL_MAX=6`, min idle 1). A deployment may overlap the old and the new instance:
12 runtime connections, enforced by the role limit. Flyway uses one extra direct connection per start (limit 2), and it is closed
once the application is up (*measured*: no `tripsync-migrate` session remains). Worst case 14 of 20; the remaining 6 are
for the provider's own sessions and for you. *Measured* with the final production configuration (below): the app role never
exceeded 6.

## 2. Image on GHCR (public)

Publishing is done by the owner; Phase 13.2 published nothing. The image is the same one built from `backend/Dockerfile`
(base images pinned by digest, tag `<version>-<git sha>`, never `latest`).

```
# 1. commit backend/ first (the script refuses a dirty tree: an image must match a commit). Then, logged in to GHCR with a
#    classic token that has write:packages (echo "$GHCR_TOKEN" | docker login ghcr.io -u <github-user> --password-stdin):
PLATFORMS=linux/amd64 PUSH=ghcr.io/<owner>/tripsync-backend deploy/scripts/build-image.sh
# prints the exact reference (tag <version>-<sha>, and the digest after the push): deploy that, never "latest"
```

Then on GitHub: Packages → the package → Package settings → Change visibility → **Public** (a first push is private, and
Northflank cannot pull a private image without credentials). The image holds no secrets (*measured*: layers, history and
build context scanned), so a public image is safe. Build for `linux/amd64` for Northflank (*assumed*: the sandbox runs x86-64;
verify in the service details; the Dockerfile also builds `linux/arm64`, boot tested only under emulation).

## 3. Service on Northflank

New service → **Deployment** (external image) → image path `ghcr.io/<owner>/tripsync-backend:<version>-<sha>` (public: no
credentials). Pin the exact tag; do not use `latest`.

- Resources: `nf-compute-20`, 1 instance (*unverified*: that the plan allows it in London).
- Port: **8080**, protocol HTTP, **public** (managed HTTPS ingress terminates TLS; no Nginx container exists in this architecture).
- No command override: the image entrypoint is `java $JAVA_OPTS -jar /app/app.jar`.
- **Health check** (*start-up measured at 0.2 vCPU: Spring "Started" in 37-41 s, healthy in 44-45 s*):
  - readiness/liveness: HTTP `GET /api/v1/health`, port 8080 (public by design, no details);
  - initial delay **at least 90 s** (twice the measurement, the shared CPU may be slower), period 15 s, timeout 5 s, failure threshold 5;
  - do **not** use `/actuator/health/readiness`: it exists only on the management port 8081, bound to 127.0.0.1 inside the container, which the platform cannot reach.
  - Field names and defaults in Northflank's form are *unverified*.
- The image's own `HEALTHCHECK` (wget on 8081) is ignored by most orchestrators; it does not matter.
- Graceful stop: the backend closes event streams and drains in-flight requests within 25 s (`SHUTDOWN_TIMEOUT`); keep the platform's termination grace at 30 s or more (*unverified* how the sandbox sets it).

## 4. Environment variables (Northflank "Runtime variables"; secrets as **Secrets**, not plain variables)

Values from `deploy/profiles/northflank-aiven.env` (examples only; real values only in Northflank):

| Name | Value | Kind |
| --- | --- | --- |
| `SPRING_PROFILES_ACTIVE` | `prod` | plain |
| `DB_HOST`, `DB_PORT` | Aiven service host and port | plain |
| `POSTGRES_DB` | `tripsync_prod` | plain |
| `POSTGRES_USER` | `tripsync_app` | plain |
| `POSTGRES_PASSWORD` | the app role's password | **secret** |
| `FLYWAY_USER` | `tripsync_migrator` | plain |
| `FLYWAY_PASSWORD` | the migrator's password | **secret** |
| `DB_SSL_MODE` | `verify-full` (the application refuses anything else for a non-internal host) | plain |
| `DB_JDBC_OPTIONS` | `&sslrootcert=/etc/secrets/aiven-ca.pem` | plain |
| `DB_POOL_MAX` / `DB_POOL_MIN_IDLE` | `6` / `1` | plain |
| `SERVER_THREADS_MAX` | `20` | plain |
| `JAVA_OPTS` | `-Xmx160m -Xms96m -XX:MaxMetaspaceSize=136m -XX:ReservedCodeCacheSize=48m -XX:TieredStopAtLevel=1 -Xss384k -XX:+UseSerialGC -XX:+ExitOnOutOfMemoryError -XX:-UsePerfData -XX:MaxDirectMemorySize=32m` | plain |
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` | plain |
| `SUPABASE_PUBLISHABLE_KEY` | the `sb_publishable_...` key (public by design) | plain |
| `CORS_ALLOWED_ORIGINS` | `https://tripsync-frontend-omega.vercel.app` (exact origin, no trailing slash or path) | plain |
| `TRIPSYNC_AI_ENABLED` | `false` | plain (the default; Gemini stays off) |

If `FLYWAY_USER`/`FLYWAY_PASSWORD` are not set, Flyway uses the runtime role, which cannot create tables: the first start then
stops with `permission denied for schema public` (the safe failure). The application refuses to start if either user is `avnadmin`
(*measured*) and never prints a value.

## 5. Aiven CA certificate as a secret file

Download the project CA from the Aiven console (Overview → CA certificate) and store it as a Northflank **secret file** with the
path `/etc/secrets/aiven-ca.pem` (*unverified*: Northflank's secret-file feature and its mount path; adapt `DB_JDBC_OPTIONS` to the
real path). The JDBC driver does not use the Java trust store for `verify-full`, and `sslrootcert=system` does not work in this
driver version (*measured*), so this file is required; without it the service stops at start-up naming the missing file.

**Permissions:** the container runs as uid **10001**, not root. The file must be readable by that user (mode 0444/0644 or group
access). *Measured:* a root-owned 0400 file makes start-up fail with `Could not open SSL root certificate file ...`; a 0644 file
works. A CA certificate is public information, so a world-readable mode is acceptable. If Northflank mounts secret files 0400
root, set the file's permission in its form (*unverified*) or the container's user/group setting to a group that can read it.

## 6. What the final production configuration measured

Real image, PostgreSQL 18.7 with `ssl=on`, `verify-full` with the CA mounted, Flyway as the migrator, runtime as `tripsync_app`
(roles provisioned with the scripts), `--memory 512m` (swap equal), `--cpus 0.2`, pool 6 / min idle 1, 20 threads, C1-only JIT,
`max_connections=20` on the database (*measured*, x86-64, local):

| Run | Start | Idle RSS | Peak RSS | Throughput | Read p50 / p95 | Streams | App DB connections (max) | Errors |
| --- | ---: | ---: | ---: | ---: | --- | --- | ---: | --- |
| light | Spring 38.2 s, healthy 44.4 s | 280 MiB | 309 MiB | 43.2 req/s (CPU 19.9 % of 0.2) | 25-31 / 74-78 ms | 20 open, 0 dropped | 6 | 0 |
| 200 streams | Spring 37.1 s, healthy 44.5 s | 277 MiB | 342 MiB (cgroup 361) | 43.2 req/s | 22-28 / 72-75 ms | 200 open, 0 refused, first event 4.5 s p50 | 6 | 0 |

Pool 8 (earlier) and pool 6 give the same throughput on 0.2 vCPU (42.7 vs 43.2 req/s): the CPU, not the pool, is the limit. Pool 6
is the production value. No OOM kill, no restart.

## 7. Without Nginx: what is gone, what remains, and free mitigations

Gone (they lived in Nginx): per-IP request limit (20 req/s) and stream limit (25 per IP), connection limits, the 64 KB edge body
limit and method filter, HSTS and security headers on error pages, slow-client timeouts at the edge, an access log without query strings.

Still in force (*measured*/read from code): authentication on every route except health; 20 worker threads; Tomcat connection
timeout 20 s, keep-alive 30 s, accept queue 50, 16 KB headers, 64 KB form and swallow limits, request bodies read with a hard cap
by the controllers (up to 96 KB for the largest); at most 200 simultaneous event streams in the application; strict CORS; the
runtime role is limited to 12 database connections and to DML only.

Residual risks and options inside the free tier (none is implemented; each needs your decision):

1. **Unauthenticated flooding on 0.2 vCPU is cheap to cause**: a few dozen requests/s saturate the CPU (*measured*: 43 req/s is the ceiling), and the
   public health path is reachable by anyone. Options: (a) a free Cloudflare proxy in front of a custom domain with its free rate-limiting rule
   (*unverified*: terms and limits, needs a domain, and Northflank must then accept the proxy); (b) a small in-application per-IP limiter,
   which means trusting `X-Forwarded-For` from the ingress (a code change, about a day, not done); (c) check whether Northflank offers ingress limits (*unverified*); (d) accept the risk for a portfolio project and monitor.
2. **Event-stream abuse**: authenticated users only, capped at 200 per instance; one account can hold many streams. Option: a per-user cap (code change).
3. **Forwarded headers**: `server.forward-headers-strategy=native` trusts `X-Forwarded-*` only from Tomcat's default internal ranges. If the ingress
   address is outside them (*unverified*), the scheme is seen as http; the application does not use the client address or scheme for any decision today.
4. **Errors from the platform** (502/503/504 while starting or restarting) carry no CORS headers: the browser reports a network error. Expected during the ~45 s restarts.
5. **Single instance, ~45 s restart**: every deployment and every crash is a visible outage (no overlap unless the platform starts the new instance first).
6. **Secrets** live in the platform's secret store (no `docker inspect` exposure as in Compose); rotate by editing the secrets and restarting.
7. **Aiven free plan rules** (idle disconnects, power-off, backups, maintenance windows) are *unverified*; Hikari's keepalive (4 min) and max lifetime (25 min) are set below typical cut-offs.

## 8. Not verified until the real deployment (Phase 13.3)

CPU share of the "shared" vCPU under neighbours; ingress buffering and idle/total timeouts for `text/event-stream` (the backend sends a heartbeat every 20 s and closes a stream after 30 min);
secret-file support, path and permissions; the health-check form; the image architecture; termination grace; the ingress address range; Aiven's CA, host and port, idle and power-off rules; the first Google sign-in against production.
