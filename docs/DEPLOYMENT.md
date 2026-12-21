# Deployment

This is the current production deployment (established 2026-12-17) and the procedure to reproduce it. It is
deliberately short where [deploy/northflank.md](../deploy/northflank.md) already has the step-by-step detail, which
this document links to rather than repeats. That guide was written before the first deployment and still marks
platform behaviour as "unverified"; where the two differ, this document describes what was confirmed.

## 1. Current production infrastructure

| Component      | Provider                  | Configuration                                                   |
| -------------- | ------------------------- | --------------------------------------------------------------- |
| Frontend       | Vercel                    | Hobby plan, static Expo web export, root directory `frontend/`  |
| Backend        | Northflank                | Free sandbox plan, Docker image from GHCR, 0.2 vCPU, 512 MB RAM |
| Database       | Aiven                     | Free PostgreSQL 18.7, 1 CPU, 1 GB RAM, 20 connections           |
| Authentication | Supabase                  | JWT-based authentication, Google OAuth                          |
| Source         | GitHub                    | monorepo                                                        |
| Registry       | GitHub Container Registry | versioned backend image                                         |

- Frontend: <https://tripsync-frontend-omega.vercel.app>
- Backend API: <https://http--tripsync-backend--m9q4mpgtqltc.code.run>

Target recurring cost is €0, using free plans. That is a target, not a guarantee that provider usage can never be
billed; check each provider's terms.

**Confirmed at deployment (2026-12-17):**

- Backend image built from source commit `c2023d2`; frontend production build from commit `b529de1`; the Vercel
  deployment completed.
- Spring Boot started on Java 21 and Flyway validated all 19 migrations.
- The database connection uses TLS with `sslmode=verify-full` and the Aiven CA certificate.
- Separate application and migration roles are configured; the application's access to `flyway_schema_history` was
  revoked.
- Unauthenticated API requests return `401`; the Northflank readiness probe returns `200`.
- Port 8080 is public over HTTPS; management port 8081 is private.
- CORS is configured for the Vercel origin.
- The production frontend export succeeded; the credential scan found no matches in the 43 scanned files.
- An authenticated user created and viewed a trip through the deployed frontend.

**Not claimed:** production load testing, automated backups or disaster recovery, backend continuous deployment,
comprehensive end-to-end tests, production verification of Geoapify-backed features (place search, routes, candidates) and
Unsplash covers (their variables are configured in Northflank; confirmation is pending), or AI (disabled).

The earlier Oracle Cloud / VPS proposal is not the active architecture (see section 12).

## 2. Environment variables

Names only; values live in the provider consoles. Secrets are stored as platform secrets, never in the repository.
Template: [deploy/profiles/northflank-aiven.env](../deploy/profiles/northflank-aiven.env); full list with comments:
[deploy/production.env.example](../deploy/production.env.example).

### Backend (Northflank)

| Variable                                                                 | Purpose                                                                       | Secret                |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------- | --------------------- |
| `SPRING_PROFILES_ACTIVE`                                                 | `prod` (fail-closed profile; also the image default)                          | no                    |
| `DB_HOST`, `DB_PORT`, `POSTGRES_DB`                                      | Aiven endpoint and database                                                   | no                    |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`                                     | runtime role `tripsync_app`                                                   | password              |
| `FLYWAY_USER`, `FLYWAY_PASSWORD`                                         | migration role `tripsync_migrator`                                            | password              |
| `DB_SSL_MODE`                                                            | must be `verify-full` for an external host                                    | no                    |
| `DB_JDBC_OPTIONS`                                                        | `&sslrootcert=<path of the mounted CA file>`                                  | no                    |
| `DB_POOL_MAX`, `DB_POOL_MIN_IDLE`                                        | connection pool (6 and 1)                                                     | no                    |
| `SERVER_THREADS_MAX`                                                     | request threads (20)                                                          | no                    |
| `JAVA_OPTS`                                                              | JVM flags sized for 512 MB (see `deploy/profiles/northflank-aiven.env`)       | no                    |
| `SUPABASE_URL`                                                           | project URL, https                                                            | no                    |
| `SUPABASE_PUBLISHABLE_KEY`                                               | `sb_publishable_...` key only; secret and `service_role` keys are refused     | no (public by design) |
| `CORS_ALLOWED_ORIGINS`                                                   | exact frontend origin, no trailing slash or path                              | no                    |
| `TRIPSYNC_AI_ENABLED`                                                    | `false`                                                                       | no                    |
| `GEOAPIFY_API_KEY`, `UNSPLASH_ACCESS_KEY`, `TRIPSYNC_CANDIDATES_ENABLED` | optional providers; blank disables the feature (`503`)                        | keys                  |
| `SUGGESTION_PROPOSAL_SECRET`                                             | optional, at least 32 random characters; blank means a random key per process | yes                   |
| `TRIPSYNC_EMAIL_ENABLED`                                                 | `false` (default); `true` enables invitation emails (see [EMAIL.md](EMAIL.md)) | no                    |
| `BREVO_API_KEY`                                                          | Brevo v3 key; required when email is enabled                                  | yes                   |
| `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME`                                | sender verified in Brevo; display name                                        | no                    |
| `TRIPSYNC_PUBLIC_WEB_URL`                                                | https origin of the frontend (link target of the emails)                      | no                    |
| `TRIPSYNC_EMAIL_DAILY_LIMIT`                                             | application emails per UTC day (50); not a Brevo account cap                  | no                    |

### Frontend (Vercel project settings, public by nature)

| Variable                        | Purpose                                                                |
| ------------------------------- | ---------------------------------------------------------------------- |
| `EXPO_PUBLIC_API_URL`           | backend base URL; the build fails unless it is https and not localhost |
| `EXPO_PUBLIC_SUPABASE_URL`      | Supabase project URL (https)                                           |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | the publishable key (`sb_publishable_...`)                             |
| `EXPO_PUBLIC_MAP_STYLE_URL`     | optional map style override (default: OpenFreeMap)                     |
| `EXPO_PUBLIC_TURNSTILE_ENABLED` | optional; `true` turns the Cloudflare Turnstile challenge on (default off) |
| `EXPO_PUBLIC_TURNSTILE_SITE_KEY`| public Turnstile site key, needed only when the flag is `true`         |

Everything prefixed `EXPO_PUBLIC_` ends up in the browser bundle. Never put a secret there. The Turnstile **secret key** belongs only in
the Supabase dashboard, never in Vercel or Northflank. CAPTCHA is active in production (activated by the owner); see [TURNSTILE.md](TURNSTILE.md) for
rollback, the Preview strategy and the native-app limitation.

## 3. Backend image

`backend/Dockerfile` is multi-stage: a Maven Wrapper build stage and a JRE-only Alpine runtime, both base images pinned
by digest; layered jar; non-root uid 10001; graceful shutdown; OCI labels. One image serves every environment and
configuration comes only from the environment.

`deploy/scripts/build-image.sh` tags the image `<version>-<git sha>` (never `latest`) and refuses a dirty `backend/`
tree, so an image always matches a commit.

```bash
# logged in to ghcr.io with a token that has write:packages
PLATFORMS=linux/amd64 PUSH=ghcr.io/<owner>/tripsync-backend deploy/scripts/build-image.sh
```

**CI/CD:** images are built, validated and published by GitHub Actions (manual, from `main`, after CI), so the Pop!_OS
procedure below is now a fallback. See [CI-CD.md](CI-CD.md). The package must be public for Northflank to pull it without credentials; the image contains no secrets (layers, history
and build context were scanned locally). Deploy by pinning the exact tag printed by the script.

### Building and validating the amd64 image on the owner's Linux laptop (Pop!_OS), without pushing

The Windows development machine has no Docker, and none is installed there without approval. The production image must be
`linux/amd64`; Pop!_OS on an x86-64 laptop builds exactly that natively. Nothing below pushes, deploys or contacts a live service.

```bash
# 0. Prerequisites: Docker Engine with the Compose v2 and Buildx plugins (Docker's own apt repository), and your user in the
#    `docker` group (log out and in once). Check the architecture the engine builds for: it must print amd64.
docker version --format '{{.Server.Os}}/{{.Server.Arch}}'
docker buildx version && docker compose version

# 1. A clean checkout of the commit to ship (the script refuses a dirty backend/ tree).
git clone <repository> tripsync && cd tripsync && git checkout <commit>
git status --porcelain -- backend            # must print nothing

# 2. Build the image for this machine's architecture (no PUSH set: it is only loaded into the local Docker).
PLATFORMS=linux/amd64 deploy/scripts/build-image.sh
#    last lines print:  image: tripsync-backend:<version>-<12-char sha>
export IMG=tripsync-backend:<version>-<12-char sha>

# 3. Inspect what was built.
docker image inspect "$IMG" --format 'arch={{.Architecture}} os={{.Os}} user={{.Config.User}} size={{.Size}}'
#    expect: arch=amd64 os=linux user=10001:10001 (non-root)
docker image inspect "$IMG" --format '{{json .Config.Labels}}'     # OCI labels: revision = the commit you checked out
docker history --no-trunc "$IMG" | grep -i -E 'key|secret|password|token' || echo "no secret-looking layer text"

# 4. The disposable deployment integration tests (throw-away containers, certificates and a fake Supabase on 127.0.0.1;
#    they never touch a real database or provider). T_ROOT is where they keep their scratch files (default /root/t132).
T_ROOT="$HOME/t132" deploy/tests/run-integration.sh all
#    one PASS/FAIL line per assertion, summary at the end, exit status 1 on any failure.

# 5. Clean up what the tests created (all named t132*).
docker ps -a --filter name=t132 -q | xargs -r docker rm -f
docker volume ls -q --filter name=t132 | xargs -r docker volume rm
docker network ls -q --filter name=t132 | xargs -r docker network rm
```

Record the image tag, the `arch=amd64` line and the final PASS/FAIL summary in the deployment notes. Only after that, and with
the owner's approval, push with `PLATFORMS=linux/amd64 PUSH=ghcr.io/<owner>/tripsync-backend deploy/scripts/build-image.sh` as above.
The backend test suite does not need Docker: `cd backend && ./mvnw -B test` (PostgreSQL-backed tests need the database variables of
[DEVELOPMENT_HISTORY.md](DEVELOPMENT_HISTORY.md), or run with `-DexcludedGroups=db` for the offline part).

## 4. Northflank service

Create a **Deployment** service from the external image. Details and rationale: [deploy/northflank.md](../deploy/northflank.md) sections 3 to 5.

- Plan: `nf-compute-20` (0.2 vCPU, 512 MB), one instance.
- Port 8080, HTTP, public (the platform terminates TLS). Do not publish 8081.
- No command override; the entrypoint runs `java $JAVA_OPTS -jar /app/app.jar`.
- Health check: `GET /api/v1/health` on port 8080. Measured start-up at this size is about 37 to 45 s, so use an initial
  delay of at least 90 s. Do not use `/actuator/health/readiness`: it lives on the private management port.
- Variables from section 2; passwords as secrets.
- The Aiven CA as a secret file readable by uid 10001 (for example `/etc/secrets/aiven-ca.pem`, matching `DB_JDBC_OPTIONS`).
- Keep the termination grace at 30 s or more (the backend drains within 25 s).

## 5. Aiven PostgreSQL and role separation

Free PostgreSQL 18.7, database `tripsync_prod`, 20 connections in total. Three roles:

| Role                | Used by                               | May                                                                                                       |
| ------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `avnadmin`          | the owner, by hand, only to provision | everything; refused by the application                                                                    |
| `tripsync_migrator` | Flyway at start-up                    | create objects in `public`; owns every table and sequence                                                 |
| `tripsync_app`      | the running backend                   | SELECT/INSERT/UPDATE/DELETE and sequence use; no DDL, no `TRUNCATE`, no access to `flyway_schema_history` |

Procedure (scripts in [deploy/postgres/](../deploy/postgres/), passwords through `PGPASSWORD` in your shell, never in a file):

1. As `avnadmin`: `provision-roles.sql` (revokes PUBLIC defaults, sets connection limits: app 12, migrator 2).
2. As `tripsync_migrator`: `migrator-grants.sql` (default privileges for future objects).
3. Deploy the backend; Flyway creates the schema as the migrator.
4. As `tripsync_migrator`, **again**: `migrator-grants.sql`. The first deployment creates `flyway_schema_history` with
   default grants that let the application role read and write it; this run revokes that. The application never touches
   that table, but the window between first start and this step is real.
5. As `avnadmin`: `verify-privileges.sql`; every row must be `t`.

Connection budget: pool 6; a deploy can briefly run two instances (12) plus one Flyway connection, worst case 14 of 20.

## 6. TLS certificate setup

pgjdbc with `verify-full` reads the CA from a file; it does not use the Java trust store and does not accept
`sslrootcert=system` in the driver version used (measured). So:

1. Download the project CA from the Aiven console.
2. Store it as a Northflank secret file (public information; a world-readable mode is fine).
3. Set `DB_SSL_MODE=verify-full` and `DB_JDBC_OPTIONS=&sslrootcert=<that path>`.

A root-owned `0400` file makes start-up fail with `Could not open SSL root certificate file`; the container runs as
uid 10001, so the file must be readable by it. The start-up guard refuses `DB_JDBC_OPTIONS` that override certificate
verification (`sslfactory`, `sslhostnameverifier` and similar).

## 7. Vercel (frontend)

- Project root directory: `frontend/`. `frontend/vercel.json` sets the build command
  `node scripts/check-public-env.mjs && npx expo export --platform web`, the output directory `dist`, the SPA rewrite,
  and four static security headers (`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options: DENY`,
  `Permissions-Policy`).
- `check-public-env.mjs` fails the build if `EXPO_PUBLIC_API_URL` is missing, not https or localhost, if the Supabase
  URL or key is invalid, or if any public variable looks like a secret.
- `scan-export.mjs` scans the export for credential patterns.
- Vercel deploys every push to `main` by itself; GitHub Actions CI does not gate it. Merge through pull requests with required CI
  checks (see [CI-CD.md](CI-CD.md) section 8).
- Set the variables from section 2 in the project's Production environment **before** deploying, or the build fails by design.
- Deployment is automatic on push to the connected branch. A failed build should not replace the live deployment;
  confirm in the deployment list.

## 8. Supabase authentication

Configured by the owner in the Supabase and Google Cloud consoles; the repository holds no secrets for it.

- Redirect URLs must include `https://<frontend origin>/auth/callback`; Site URL is the production origin.
- Google OAuth client: authorized redirect URI `https://<project-ref>.supabase.co/auth/v1/callback`; authorized
  JavaScript origin is the production origin. Client ID and secret are set only in the Supabase dashboard.
- The backend validates tokens against the project's JWKS (ES256, issuer, audience, expiry); it needs only the URL and the
  publishable key.
- Password recovery and email verification need Supabase's email settings. Custom SMTP through Brevo was set up and a real sign-up
  confirmation email was received (reported by the owner). The branded templates in
  [supabase/email-templates/](../supabase/email-templates/README.md) are prepared but **not applied**; applying them is a manual
  dashboard step with its own guide. Invitation emails sent by the backend are described in [EMAIL.md](EMAIL.md)
  (off by default, needs explicit approval and a production check). **Brevo's blocking of unauthorised IPs (an account-wide setting: it applies to every API key of the Brevo account) must be resolved first** (Northflank has no
  guaranteed static egress IP; see [EMAIL.md](EMAIL.md) section 4). Profile > Change password needs no deployment setting; whether Supabase
  asks for a confirmation code is controlled by its "secure password change" setting. See also
  [supabase-email-verification-check.md](supabase-email-verification-check.md).

See [DEVELOPMENT_HISTORY.md](DEVELOPMENT_HISTORY.md#google-sign-in) for the full sign-in behaviour.

## 9. Health checks and verification

| Check                                    | Expected                                                                                     |
| ---------------------------------------- | -------------------------------------------------------------------------------------------- |
| `GET <api>/api/v1/health`                | `200`, `{"status":"UP"}`, no details                                                         |
| `GET <api>/api/v1/trips` without a token | `401`                                                                                        |
| Browser request from the frontend origin | CORS headers present for that origin only                                                    |
| Logs at start-up                         | "Successfully applied N migrations" (or validated), no secret values, no `permission denied` |
| Frontend                                 | sign in, create a trip, reload and see it                                                    |
| `verify-privileges.sql`                  | all rows `t`                                                                                 |

Port 8081 (`/actuator/health/readiness`) is reachable only inside the container.

## 10. Troubleshooting

| Symptom                                              | Likely cause                                                                                                                                                                                          |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start-up stops naming a setting                      | `ProductionConfigGuard`: missing or unsafe value (non-https CORS origin, `DB_SSL_MODE` not `verify-full`, `avnadmin` configured, secret Supabase key). The message names the setting, never the value |
| `Could not open SSL root certificate file`           | CA file missing, wrong path in `DB_JDBC_OPTIONS`, or not readable by uid 10001                                                                                                                        |
| `permission denied for schema public` at first start | `FLYWAY_USER` and `FLYWAY_PASSWORD` not set, so Flyway used the runtime role                                                                                                                          |
| Restart loops before the health check passes         | initial delay too short; start-up takes about 40 s at 0.2 vCPU                                                                                                                                        |
| Browser reports a network error right after a deploy | platform `502`/`503` answers carry no CORS headers while the instance restarts (about 45 s)                                                                                                           |
| Vercel build fails                                   | `EXPO_PUBLIC_*` missing or invalid; the log names the variable, not the value                                                                                                                         |
| Frontend loads but sign-in or API calls fail         | `CORS_ALLOWED_ORIGINS` differs from the exact frontend origin, or `EXPO_PUBLIC_API_URL` is wrong                                                                                                      |
| Place search, routes or covers return `503`          | provider key not configured (expected until configured)                                                                                                                                               |
| Database errors after a period of inactivity         | free database may be powered off or suspended by the provider; wake it from the console                                                                                                               |
| "too many connections"                               | pool larger than the budget, or a second instance overlapping; keep `DB_POOL_MAX=6`                                                                                                                   |

## 11. Free-tier limitations

- A single backend instance on a shared 0.2 vCPU: CPU, not memory, is the limit (measured locally at about 43 requests/s;
  this is a demo for a handful of users, not a load figure for production).
- Start-up about 40 s; every deploy or crash is a visible outage of roughly 45 s.
- The free database can be suspended by the provider; Aiven's backup, idle and maintenance rules were not verified.
- External provider quotas (Geoapify, Unsplash, Supabase) apply and are enforced in the application only by in-memory
  counters that reset on restart.
- No reverse proxy: the per-IP limits of the Nginx alternative do not exist here.
- The ingress's handling of long-lived event streams (buffering, idle timeout) was not verified in production.

## 12. Current manual procedure and pending improvements

**Deploying a backend change (manual):** commit; build and push the image with `build-image.sh`; set the Northflank
service to the new exact tag; wait for the health check; re-run `migrator-grants.sql` only if a migration created new
objects that need it (default privileges normally cover them); check the health endpoint and logs.

**Deploying the frontend:** push to the connected branch; Vercel builds automatically.

**CI/CD** (`.github/workflows/`, [CI-CD.md](CI-CD.md)) passes on GitHub; image publication is manual and paused pending the
[security review](SECURITY-REVIEW.md), and deploying the published digest to Northflank stays manual.

**Pending operational work:** an independent off-site backup procedure and a restore test of the provider-managed backups (Aiven's managed backups exist; owner-confirmed 2026-12-21),
per-IP rate limiting in front of the API, a Content-Security-Policy (report-only trial first), persistent provider-cost
accounting, external uptime monitoring and automated alerting (provider dashboards exist), production verification of Geoapify and Unsplash features, and a privacy policy with
account deletion. The ordered list is in [PLAN.md](../PLAN.md), Phase 13.

## 13. V20 release: backup, deployment and rollback

### What has been confirmed (2026-12-19 and 2026-12-21)

- **Backup and restore.** The owner took a custom-format dump of production (PostgreSQL 18.7, 19 tables with data) and
  restored it into an isolated local cluster. Restoring with **PostgreSQL 18.1 failed** on a `pg_attver` compatibility
  error; with **18.7** it succeeded. Restore with a server and client at least as new as the source's minor version, and
  treat a backup as unproven until it has been restored.
- **The dump carries ownership and ACLs.** `--no-owner --no-acl` only skips them on restore. A rehearsal of migrations
  and privileges must restore **with** them. At backup time production had the migrator's default privileges for new
  tables and sequences, DML for the runtime role on the 18 application tables and nothing on `flyway_schema_history`.
- **V20 and rollback, on synthetic data:** V20 applies through the application; the previous image's jar starts on the
  V20 schema (Flyway warns that the schema is newer than its latest migration, and continues), serves requests and
  deletes trips that have outbox rows. No down migration is needed.
- **V20 and rollback, on the restored production backup (2026-12-21, run by the owner, 56 passed, 0 failed):** PostgreSQL
  18.7 on an isolated loopback cluster; backup SHA-256 verified; restored with ownership and ACLs; V19 to V20 applied by
  the application's own Flyway configuration; existing rows and history preserved; all 11 new constraints and 8 indexes
  present; runtime permissions verified before and after V20 without re-running the grants; unauthorised DDL and access
  to `flyway_schema_history` refused; no queued emails and no email budget used. The application files extracted from the
  previous GHCR image then started on the V20 schema, changed nothing, and the new version rolled forward cleanly. The
  original restored baseline was unchanged.
- **What that rehearsal is not.** It is distinct from the synthetic rehearsal (generated users and trips, with traffic) and
  from the old revision's 5476 regression tests (code against the V20 schema, no production data). The production backup
  holds **three users and no trips**, so no real trip, invitation or outbox row was exercised, and on this copy the old
  version was only started and health-checked. Only the application files of the previous image ran, **not the full
  previous container**.

The previous image is `ghcr.io/diogoguerra03/tripsync-backend@sha256:973390c7c7ffbae4a707e4f8780d921dbf0dc4ac721c3de23273754d7ea463dd`
(tag `0.0.1-c2023d2799ca`, revision `c2023d2`). Northflank is configured by tag, so which digest is actually running
has not been independently verified.

### Sequence

1. ~~Run the rehearsal on the restored copy and require zero failures.~~ Done on 2026-12-21 (56/56). Drop the copy
   `tripsync_rehearsal_v20` and its roles when reviewed; repeat the rehearsal if the backup or the migrations change.
2. In Northflank, set the running service to the **digest** above (not the tag), and confirm it is healthy. This
   fixes the rollback target before anything changes. Keep it noted outside the repository too.
3. Publish the new image ([CI-CD.md](CI-CD.md) section 4) and note its digest.
4. Take a fresh backup with `pg_dump` 18.7 or later and record its SHA-256.
5. As `avnadmin`, run `verify-privileges.sql`: every row `t`. Stop if not.
6. Confirm `TRIPSYNC_EMAIL_ENABLED=false`, `FLYWAY_USER`/`FLYWAY_PASSWORD` are the migrator and `POSTGRES_USER` is the
   runtime role.
7. Deploy the new image **by digest**. In the logs expect `Migrating schema "public" to version "20 - create email
   outbox"`, readiness UP and no `ERROR`.
8. Run `verify-privileges.sql` again, check `flyway_schema_history` shows V20 successful and `email_outbox` is empty.
9. Check `/api/v1/health`, sign-in, trips and an invitation. Watch connections, memory and CPU.
10. Enable email only later and separately ([EMAIL.md](EMAIL.md) section 6).

### Rollback

1. Set `TRIPSYNC_EMAIL_ENABLED=false`, then set the image to the previous **digest** and deploy.
2. Change nothing in the database. Never drop the new tables, delete the history row, run `flyway repair` or restore
   the dump to "undo" V20.
3. Expect one Flyway warning about a newer schema. This relies on Flyway's default of ignoring future migrations; do
   not set `spring.flyway.ignore-migration-patterns` without re-testing rollback.
4. The previous version cannot resend a username invitation (it answers 409) and sends no application email.
5. **If email had already been enabled:** unsent `PENDING` rows stay in `email_outbox` and are sent when the new version
   returns with email on, possibly long after the invitation. Review them before re-enabling. Invitations sent while
   rolled back are never emailed. Not reachable on the first deploy, which keeps email off.

### Production-only checks that remain

Not provable from a restored copy: the digest Northflank actually runs (pin it first); a fresh backup; `verify-privileges.sql`
as `avnadmin` before and after, including role attributes, memberships, limits and database `CONNECT`; V20 on live Aiven,
start-up and memory at 0.2 vCPU / 512 MB and the connection budget during the overlap; the previous image as a whole
container; behaviour with real trips; email kept off, then live email checks; acceptance and human relevance acceptance.

### Outcome (2026-12-21)

The release was published, deployed by digest and checked in production by the owner; the evidence, its limits and the residual
risks are in [PHASE-13-CLOSURE.md](PHASE-13-CLOSURE.md). The recommendation below is the one given before the deployment and is
kept as a record.

### Recommendation (2026-12-21, before deployment)

Publishing the image: **GO** (it changes nothing in production). Deploying: the rehearsal gate is cleared, but deploy only
after the checks above; until then **NO-GO**.

The restored dump is the last resort for data corruption only, into an empty database, with the writes since the backup
lost.

## 14. Alternative deployments (not the active one)

The same image and code also run on a single VM with Docker Compose and Nginx; this was the earlier plan and remains
documented and tested locally, but nothing is deployed that way.

- `docker-compose.prod.yml`: backend, Nginx and an optional PostgreSQL container (profile `local-db`); two networks with
  the data network internal, read-only file systems, dropped capabilities, resource limits, log rotation.
- [deploy/nginx/](../deploy/nginx/): TLS 1.2/1.3, redirect, REST proxy, SSE location without buffering, per-IP request
  and stream limits, hidden Actuator.
- [deploy/production.env.example](../deploy/production.env.example) and [deploy/profiles/](../deploy/profiles/): variable
  names and sizing profiles for a 4 GB VM and a 1 GB VM with an external database.
- [deploy/tests/](../deploy/tests/): the Docker-based integration and measurement tooling (Linux with Docker).
- Rationale, sizing tables, Nginx behaviour and measurements: the Phase 13.2 section of [DEVELOPMENT_HISTORY.md](DEVELOPMENT_HISTORY.md).

The VM options assumed Oracle Cloud's free tier, where capacity was not available; Northflank and Aiven replaced it.
