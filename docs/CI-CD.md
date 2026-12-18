# CI/CD and repository security

Status (2026-12-18): the workflows below are **written and linted locally but have never run on GitHub**. The first run is the
owner's controlled validation (section 12). Docker is not installed on the development machine, so the image build and
`deploy/scripts/smoke-image.sh` have **not** been executed anywhere yet. Phase 13 stays open until production deployment and
manual acceptance are complete.

Everything uses standard free GitHub-hosted Linux runners, the existing public GHCR package and no paid service. No workflow
deploys, and none holds a Vercel, Northflank, Aiven, Supabase, Brevo or Cloudflare credential.

## 1. Workflow architecture

| File                                  | Trigger                                                         | What it does                                                                                                                   | Token                                       |
| ------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| `.github/workflows/ci.yml`            | pull request to `main`, push to `main`, manual, `workflow_call` | backend tests, frontend checks and exports, repository hygiene                                                                 | `contents: read`                            |
| `.github/workflows/backend-image.yml` | pull request / push touching `backend/**`, manual               | build linux/amd64, smoke-test, scan, SBOM; **manual + main only + "publish" ticked + full CI green**: push the validated image | read-only, except the `publish` job (below) |
| `.github/dependabot.yml`              | monthly                                                         | grouped update pull requests (never merged automatically)                                                                      | n/a                                         |

`ci.yml` is also called by `backend-image.yml` for manual runs, so the publish job `needs` exactly the same backend and
frontend checks for the same commit. A pull request from a fork gets a read-only token and no secret; it can build and
validate but cannot publish. No workflow uses `pull_request_target`.

## 2. CI

**Backend** (Java 21 Temurin, Maven Wrapper, PostgreSQL 18 service container like production): `sh mvnw -B -ntp test`, the
whole suite including Flyway migrations, the production-configuration guard tests and the PostgreSQL integration tests.
The database is the established opt-in of `TestDatabase` (`TRIPSYNC_TEST_DB_*`) with throw-away credentials that exist only in
the workflow file, and `TRIPSYNC_TEST_DB_REQUIRED=true`, so a missing database is a failure. A step then fails the job if
any test was skipped. Before the tests, frozen fixtures under `backend/src/test/resources` and `backend/mvnw` must be LF in
the index (`.gitattributes`). Maven dependencies are cached by `setup-java`; test reports are uploaded **only on failure**
(7 days). No provider (Gemini, Brevo, Geoapify, Unsplash, Supabase) is contacted: the tests fake them.

**Frontend** (Node 24 as used locally, pnpm 10.12.1 from `packageManager` via Corepack): `pnpm install --frozen-lockfile`,
`tsc --noEmit`, `eslint .`, `expo lint`, `pnpm run format:check`, Jest (`--ci --maxWorkers=2`), then the production web export
twice with safe placeholders (`https://api.example.test`, `https://example.supabase.co`, a fake publishable key) and
`scan-export.mjs` on each: challenge **off**, and challenge **on** with Cloudflare's documented dummy site key
`1x00000000000000000000AA`. A third step runs `check-public-env.mjs` with `VERCEL_ENV=production` and the dummy key and
**requires it to fail**, so the production guard cannot be weakened unnoticed. No production Turnstile key or Supabase
value is ever used.

**Repository hygiene:** no tracked `.env`, key or certificate files (except `.env.example`); every `uses:` is pinned to a
40-character commit SHA; all `*.sh` parse.

## 3. Backend image

Built from `backend/Dockerfile` and its allow-list `.dockerignore` (only `pom.xml`, `mvnw`, the wrapper properties and
`src/main`; no `.env`, tests or local files can enter the context). The platform is **linux/amd64 only**. Base images are
pinned by digest in the Dockerfile. The image is exported to a file, never pushed from the build step, and layer cache uses
the free GitHub Actions cache (`mode=min`).

`deploy/scripts/smoke-image.sh` validates **that exact image** (the same file is what gets published). It checks:

- image `linux/amd64`, non-root `10001:10001`, entrypoint, default `prod` profile, revision label equals the commit, Java 21;
- no secret-looking variable, no secret-looking build history, no `.env`/key/certificate file in the filesystem;
- the `prod` profile **refuses** a CORS wildcard, `sslmode=disable` to an external host, an `http` Supabase URL, a missing
  password and no configuration at all, without printing the password;
- start-up against a throw-away PostgreSQL 18 with the Northflank limits (`--cpus 0.2 --memory 512m`, no swap, read-only
  root, no capabilities): readiness UP, health and liveness UP, anonymous API request refused, public health route answers;
- Flyway: no failed migration and as many applied migrations as `V*.sql` files in the repository (20 today);
- container still running and not OOM-killed, no `ERROR` in the start-up log, password absent from the log;
- it prints start-up time and memory. These are **GitHub-runner figures, not Northflank performance**.

Containers and the network are removed on exit, also after a failure. The same script runs by hand on Pop!_OS or any Linux
with Docker: `IMG=<image> EXPECTED_SHA=<sha> deploy/scripts/smoke-image.sh`.

**Vulnerability policy:** Trivy scans the image. A **CRITICAL** vulnerability **with a fixed version available** fails the run
and blocks publication; HIGH and CRITICAL findings are also printed (informational). Unfixed findings are not reported as
failures because nothing can be done about them yet. There is no ignore file: nothing is suppressed silently. If a base-image
update fixes a blocking finding, bump the digest in the Dockerfile. If the scanner itself is unavailable the run fails (a
release is a rare, manual event). A CycloneDX **SBOM** is stored as a workflow artifact (30 days).

## 4. Publication to GHCR

Manual only: **Actions > Backend image > Run workflow**, branch `main`, tick **publish**. The `publish` job runs only if the
event is `workflow_dispatch`, `publish` is ticked, the ref is `refs/heads/main`, the repository is `diogoguerra03/TripSync`,
`ci` and `build-validate` succeeded. It is the only job with `packages: write` (plus `id-token`/`attestations: write` for
provenance) and it runs no repository code: it downloads the validated image file, confirms its image ID equals the one that
passed the smoke test, logs in with the automatic `GITHUB_TOKEN`, and pushes.

Tags (immutable; the job **fails** if either already exists, and there is no `latest`):

- `<pom version without -SNAPSHOT>-<12-char sha>`, for example `0.0.1-1a2b3c4d5e6f` (the convention of `build-image.sh`);
- `sha-<full 40-char commit sha>`.

A build provenance attestation (GitHub artifact attestations, free for public repositories) is created for the pushed digest.
The job summary lists image, tags, commit, **digest**, architecture, size, commit date and the exact reference to paste into
Northflank: `ghcr.io/diogoguerra03/tripsync-backend@sha256:<digest>`. Verify later with
`gh attestation verify oci://ghcr.io/diogoguerra03/tripsync-backend@sha256:<digest> --repo diogoguerra03/TripSync`.

**Package access (owner action, once).** The existing package was created before this workflow, probably with a personal
token, so it may not be connected to the repository and the workflow token could be refused (`403`). In GitHub: your profile >
Packages > `tripsync-backend` > Package settings > **Manage Actions access** > Add repository `TripSync` with role **Write**.
If a "Connect repository" option is shown, connect it too. Do **not** change the visibility (it must stay public so Northflank
can pull without credentials) and do not delete existing versions. Storage and bandwidth of public packages are free; keep the
number of versions modest anyway and delete only superseded versions by hand once a newer one is verified in production.

## 5. Pinned actions

Every action is pinned to a full commit SHA (resolved with `git ls-remote`, not guessed); the comment shows the version.
Dependabot (github-actions ecosystem) proposes updates; review the diff before merging.

| Action                            | Version | Commit                                     |
| --------------------------------- | ------- | ------------------------------------------ |
| `actions/checkout`                | v7.0.1  | `3d3c42e5aac5ba805825da76410c181273ba90b1` |
| `actions/setup-java`              | v6.3.0  | `d1374f8ac74474200d16ef8ecee22c7ae7a51880` |
| `actions/setup-node`              | v7.2.0  | `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` |
| `actions/upload-artifact`         | v7.0.2  | `cf430e030ddbb5b0abf93d22962f4752f3646cd9` |
| `actions/download-artifact`       | v8.0.2  | `9000827ccba6bdab643e8b6fd33ac0654aef8333` |
| `actions/attest-build-provenance` | v4.2.2  | `4d101475d8b20a2381f78447822ac1eab6504dd8` |
| `docker/setup-buildx-action`      | v4.4.1  | `f87e5991a6d7451dcb8d9637bfbc97413f497069` |
| `docker/build-push-action`        | v7.4.0  | `c3c9e263c25d99ce0380d002d59b67737d91b0dc` |
| `docker/login-action`             | v4.8.0  | `8aa5831fb8d48d8f76594c7ddde61ae58019f550` |
| `aquasecurity/trivy-action`       | v0.36.0 | `ed142fd0673e97e23eac54620cfb913e5ce36c25` |

Third-party actions (Docker, Aqua) are the only non-GitHub code that runs. Their SHAs were looked up once; they were not
audited line by line. The Trivy action downloads the scanner and its vulnerability database at run time.

## 6. Workflow security assumptions

Explicit `permissions` everywhere (default `contents: read`); `persist-credentials: false` on checkout; no secret is needed
except the automatic `GITHUB_TOKEN` of the publish job; untrusted event data (branch names, titles) is never interpolated
into shell commands (only `github.sha`, outputs computed from `pom.xml` and the pinned values are used, all through `env:`
or fixed text); no environment dump; artifacts hold only test reports, the SBOM and, for one day, the image file (which
contains no secrets, see section 3); caches hold dependencies only. Build and publish are separate jobs so untrusted
pull-request code never runs next to a write token. The publish job trusts the `validated-image` artifact produced earlier in
the same run (artifact names are per-run).

## 7. Repository settings (owner, GitHub web UI; nothing here was changed by this work)

All are available on the free plan for public repositories.

1. **Settings > Actions > General > Workflow permissions:** "Read repository contents and packages permissions"; **untick**
   "Allow GitHub Actions to create and approve pull requests". "Fork pull request workflows": require approval for first-time
   contributors (or all outside collaborators).
2. **Settings > Advanced Security (Code security):** enable **Dependency graph**, **Dependabot alerts**, **Dependabot security
   updates**, **Secret scanning** and **Push protection**. Version updates come from `dependabot.yml` once it is on `main`.
3. **Settings > Rules > Rulesets > New branch ruleset** for `main` (solo maintainer, so no required approvals):
   - Restrict deletions; Block force pushes.
   - Require a pull request before merging, with **0** required approvals.
   - Require status checks to pass: `Backend (Java 21, PostgreSQL 18)`, `Frontend (Node 24, pnpm)`, `Repository hygiene`
     (the job names of `ci.yml`). Do **not** require the `Backend image` checks: they are path-filtered, and a skipped required
     check stays pending forever.
   - Leave bypass empty, or add yourself only as an emergency path.
4. **Settings > Environments** is not used (no deployment from Actions).

Activate the ruleset only after the first successful CI run, because the status check names appear in the list only once they
have run.

## 8. Vercel and the pull-request flow

The Vercel Git integration is unchanged (no token, no deploy workflow). Vercel deploys **every push to `main`** by itself, so
a CI failure after a direct push does **not** stop that deployment. To get "CI first", work through pull requests: the
ruleset above makes `main` mergeable only after CI is green, and Vercel then deploys the merged commit. Vercel also builds a
Preview for each pull request.

**Preview caveat.** Production Supabase has CAPTCHA on and the production Turnstile key exists only in Vercel Production.
A Preview built from the same Supabase project has no site key, so sign-in, sign-up, password recovery and Change password in
a Preview are rejected by Supabase (`captcha_failed`); this also applies to a local dev server pointed at that project. The
shared Preview configuration is therefore **not** a safe test environment. Options (see [TURNSTILE.md](TURNSTILE.md) section 2):
a separate Supabase project for Preview and local use (CAPTCHA off, or on with Cloudflare's dummy secret and the dummy site key
in Vercel Preview), or accept that Previews are for UI review only. Do not copy the production site key into Preview.

## 9. Deploying a validated image to Northflank (manual)

Northflank deployment stays manual; no Northflank API key is given to GitHub.

Prerequisites to check first (they are not automated and local success does not prove production success):

- `deploy/postgres/migrator-grants.sql` default privileges exist for `tripsync_migrator`, so the new `email_outbox` table (V20)
  is readable and writable by `tripsync_app`. After the deploy run `verify-privileges.sql` as `avnadmin`; every row must be `t`.
- Aiven's built-in backup and restore behaviour for the free plan was **not verified**. Take your own logical backup before the
  deploy (V20 is additive, but a backup is cheap):
  `pg_dump "host=<host> port=<port> dbname=tripsync_prod user=avnadmin sslmode=verify-full sslrootcert=<ca.pem>" -Fc -f tripsync-before-v20.dump`
  with `PGPASSWORD` set in your shell; keep the file off the repository. A restore needs an empty target database (never restore over production unprompted).

Procedure:

1. In Northflank, note the **current image reference** (ideally its digest) of the running service: this is the rollback target.
2. Run the _Backend image_ workflow on `main` with **publish** ticked; wait for all jobs to pass.
3. Copy the reference from the job summary: `ghcr.io/diogoguerra03/tripsync-backend@sha256:<digest>`.
4. Confirm `TRIPSYNC_EMAIL_ENABLED=false` in the Northflank service (it must stay false for this deploy).
5. Set the service image to that reference and deploy. Expect an outage of about 45 s (single instance).
6. Watch the logs: Flyway applies V20 (`email_outbox`), no `ERROR`, readiness UP; check `/api/v1/health`, memory and CPU.
7. Verify existing behaviour: sign in, trips, invitations without email.
8. Only then set `TRIPSYNC_EMAIL_ENABLED=true`, redeploy/restart, and run the checklist of [EMAIL.md](EMAIL.md) section 6.
9. Monitor database connections (limit 20), memory, CPU and the outbox worker for a day.

**Rollback.** _Application:_ set the service image back to the recorded previous reference (and `TRIPSYNC_EMAIL_ENABLED=false`).
_Database:_ V20 only adds the outbox table and its indexes; the old image ignores it, so rolling the image back needs no
database change. Do **not** drop the table or remove the Flyway history row to "undo" it: Flyway would refuse a re-deploy, and
the additive table is harmless. Restoring the dump is a last resort for data corruption, not for a bad image.

## 10. Cost

GitHub Actions is free for public repositories on standard runners; no paid runner, larger runner or paid scanner is used.
GHCR storage and transfer for public packages are free. Artifacts are short-lived (7 days for failure reports, 30 for the SBOM,
1 day for the image file) and the Actions cache is evicted by GitHub when it exceeds its limit, so neither accumulates cost.
Do not enable billing or "metered" extras. A full backend test run takes about six minutes locally; runner time is not
metered for public repositories, but a limit on concurrent jobs applies.

## 11. Remaining limitations and blockers

- CI and the image workflow have not run on GitHub; the image build, smoke test, Trivy, SBOM, attestation and GHCR push are unverified.
- Docker is not installed locally; start-up time and memory measured on a runner are not Northflank figures.
- Production CAPTCHA: real token validation was observed by the owner; rejection of a missing/invalid token still needs a
  controlled check. Native Android/iOS CAPTCHA is unsupported (web release only). No CSP. Supabase "Require current password"
  stays disabled until recovery compatibility is verified on a non-production project. Access JWTs live until expiry (3600 s)
  after other sessions are revoked.
- Brevo: IP blocking is disabled on purpose (dynamic Northflank egress IPs); open/click tracking could not be fully turned off
  in the current dashboard, so do not claim it is disabled.
- Production: V20 verification, live email delivery and acceptance, real-device Change password, Phase 13 acceptance and
  human-relevance acceptance remain open.

## 12. First run (owner)

1. Review and push the local commits (a branch and a pull request give the cleanest first check).
2. Confirm `CI` passes. Fix anything it finds in a new commit.
3. Configure the package access (section 4), then run _Backend image_ without "publish" and read its summary and logs.
4. Only after both are green, run it from `main` with "publish" and follow section 9.
5. Apply the repository settings of section 7.
