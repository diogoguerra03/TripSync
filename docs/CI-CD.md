# CI/CD and repository security

Status (2026-12-19): pull requests #1 and #5 are merged into `main` (`8c2b89e`); the repository protections of section 7
are enabled; a backend image workflow run succeeded after a rerun. **No new image has been published or deployed**;
publication and deployment wait for the owner's decision. The V20 rehearsal on the restored production backup passed on
2026-12-21 (56 checks, 0 failed; the backup has three users and no trips); the remaining production-only checks are in
[DEPLOYMENT.md](DEPLOYMENT.md) section 13. Phase 13 stays open. Sections 12 to 14 are the history of the first runs.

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
`1x00000000000000000000AA`. After each export, `scripts/verify-export-turnstile.mjs` reads the bundle itself: OFF must show `turnstileConfig(undefined, undefined)` and no
site key, ON must show `("true", "1x00000000000000000000AA")` (a successful exit code alone proves neither). A third step runs `check-public-env.mjs` with `VERCEL_ENV=production` and the dummy key and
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
- no secret-looking variable or build history, and no `.env`, key, keystore or credential file **in any image layer** (section 3a);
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

### 3a. Image file and credential scan

`deploy/scripts/image-file-scan.py` reads `docker save` output and inspects **every layer**: file names (`.env*`, `*.key`, `*.p12`,
`*.pfx`, `*.jks`, `*.keystore`, SSH keys, `*.pem`/`*.crt`/`*.cer`), PEM private-key blocks and a few credential formats
(Brevo, Supabase secret, AWS, GitHub token) in every file up to 2 MB, and deletion markers (a file removed in a later layer
is still found). The first remote run flagged `/usr/share/gnupg/sks-keyservers.netCA.pem` and `/etc/ssl1.1/cert.pem`. These come
from the pinned runtime base image (`eclipse-temurin:21-jre-alpine`, digest in the Dockerfile), not from this repository (the
build context is the allow-list `.dockerignore`, and the Dockerfile copies only the extracted jar layers). This was checked directly
against the base image's layers (pulled from the registry without Docker, linux/amd64 manifest `sha256:c788d7d9...`):
`/etc/ssl1.1/cert.pem` is a symlink to `/etc/ssl/cert.pem`, which links to `/etc/ssl/certs/ca-certificates.crt` (only `CERTIFICATE`
blocks), and `/usr/share/gnupg/sks-keyservers.netCA.pem` is a 1984-byte file with a single `CERTIFICATE` block. Both are **public CA
certificates**. The image also ships the Mozilla trust store (`/etc/ssl/certs`, `/usr/share/ca-certificates/mozilla`), which the
layer-wide scan sees as well. Certificates are accepted **by exact path or trust-store location and by content** (only
`CERTIFICATE` blocks; a symlink must point inside the trust store): the same certificate in any other directory, a private key even at
an allowed path, a non-certificate in the trust store and any other key, keystore or `.env` file fail. Accepted files are counted, not
hidden: the scan prints how many it accepted. Run against the real base image layers, the scanner passes (241 public certificate
files); this also exposed that binaries such as `libgnutls.so` contain the PEM header as a string, so content rules apply to text
files only. The application layers themselves can only be scanned on a real build.
Limits: compressed contents (the application jar is deflated; the layers hold it extracted) and secrets without a recognisable
format are not detected; what never enters the build context is `.dockerignore`'s job, not this scan's. Regression tests (no Docker
needed): `python3 -m unittest discover -s deploy/tests -p 'test_image_file_scan.py'`, also run by the `repository` job.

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

## 7. Repository settings

**Enabled by the owner** (GitHub web UI; recorded from the owner's report on 2026-12-19, not readable from the repository):

- Ruleset on the default branch: pull request required (0 approvals, solo maintainer), the three `ci.yml` checks required
  and up to date, force pushes and deletion blocked, empty bypass list.
- Actions: read-only default token, full-length SHA pinning required, approval required for all external contributors'
  workflows, no creating or approving pull requests by Actions.
- Dependency graph, Dependabot alerts, security updates and grouped security updates, private vulnerability reporting,
  Secret Protection with push protection (zero open secret alerts).
- CodeQL **default setup** (GitHub-managed; standard runners; Actions, Java/Kotlin, JavaScript/TypeScript; AI scanning and
  agentic autofix off). Its first analysis succeeded with two High findings, which await review. Do not add a CodeQL
  workflow while default setup is active. CodeQL is deliberately **not** a required check yet.

The settings, for reference or to restore them (all free for public repositories):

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

Status check names appear in the ruleset list only after they have run once.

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

The full V20 release sequence, with the digest-pinned rollback target, is in [DEPLOYMENT.md](DEPLOYMENT.md) section 13.
The rehearsal confirmed that V20 applies to the restored data and that the previous image's application files start on the
V20 schema; it did not run the previous container or verify which digest Northflank runs, so step 1 above (record the
running digest) stays mandatory.

**Rollback.** _Application:_ set the service image back to the recorded previous reference (and `TRIPSYNC_EMAIL_ENABLED=false`).
_Database:_ V20 only adds the outbox table and its indexes; the old image ignores it, so rolling the image back needs no
database change. Do **not** drop the table or remove the Flyway history row to "undo" it: Flyway would refuse a re-deploy, and
the additive table is harmless. Restoring the dump is a last resort for data corruption, not for a bad image.

A backend image workflow run that failed while downloading the Maven distribution through the wrapper succeeded on a
rerun (owner report, 2026-12-19). Probably a transient download failure; the root cause was not established.

## 10. Cost

GitHub Actions is free for public repositories on standard runners; no paid runner, larger runner or paid scanner is used.
GHCR storage and transfer for public packages are free. Artifacts are short-lived (7 days for failure reports, 30 for the SBOM,
1 day for the image file) and the Actions cache is evicted by GitHub when it exceeds its limit, so neither accumulates cost.
Do not enable billing or "metered" extras. A full backend test run takes about six minutes locally; runner time is not
metered for public repositories, but a limit on concurrent jobs applies.

## 11. Remaining limitations and blockers

- Update 2026-12-21: GHCR publication has run (backend image from `e2300fa`, deployed by digest; see
  [PHASE-13-CLOSURE.md](PHASE-13-CLOSURE.md)). The remaining open items are those listed below.
- Five Moderate frontend tooling advisories are deferred and one CodeQL alert awaits the owner's decision
  ([SECURITY-REVIEW.md](SECURITY-REVIEW.md)).
- Docker is not installed locally; start-up time and memory measured on a runner are not Northflank figures.
- Production CAPTCHA: real token validation was observed by the owner; rejection of a missing/invalid token still needs a
  controlled check. Native Android/iOS CAPTCHA is unsupported (web release only). No CSP. Supabase "Require current password"
  stays disabled until recovery compatibility is verified on a non-production project. Access JWTs live until expiry (3600 s)
  after other sessions are revoked.
- Brevo: IP blocking is disabled on purpose (dynamic Northflank egress IPs); open/click tracking could not be fully turned off
  in the current dashboard, so do not claim it is disabled.
- Production: V20 on live PostgreSQL (the restored-data rehearsal passed locally, 2026-12-21), live email delivery and acceptance, real-device Change password, Phase 13 acceptance and
  human-relevance acceptance remain open.

## 12. First remote run (pull request #1, 2026-12-18): findings and corrections

| Finding                                                               | Root cause (from the logs and the repository)                                                                                                                                                                                                                                                                                                                                                                                                                                     | Correction                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BearerFilterChainTest`: 5 errors, "SUPABASE_URL is not set"          | The test imports the real `SecurityConfig`, whose `jwtDecoder` bean reads `tripsync.auth.supabase-url`. `application.yml` imports the repo-root `.env`, which exists only on the developer machine, so the test had always been passing on that file. A clean clone reproduces the failure.                                                                                                                                                                                       | The test now states the (never contacted) placeholder URL itself. JWT validation and production configuration are unchanged.                                                                                                                                                                                                                                                        |
| `ActivityLocationMigrationTest`: 24 errors "too many clients already" | Not a leak in that test (its scratch-schema connection is closed in `close()`). Spring caches every distinct test context and each cached context keeps a Hikari pool open: 22 explicit pools totalling 101 connections plus 6 default pools of 10, against PostgreSQL's default of 100. Which tests were still holding connections depended on execution order, so Windows passed and Linux did not. In a clean clone the old configuration peaked at **91** of 100 connections. | Test-only: pools keep no idle connection beyond 10 s (`minimum-idle=0`, `idle-timeout=10000`) and at most 8 contexts are cached (`spring.test.context.cache.maxSize=8`, which closes an evicted context's pool). The CI database keeps its default limit (no raised `max_connections`). Peak after the change: **31**. Production pool settings and the Aiven budget are untouched. |
| `WikidataFeasibilityTest`: 1 skipped                                  | `theBlindSheetNamesNoArm...` used `assumeTrue` on `D:/tmp/live-geoapify-12.3C1/raw`, a folder of saved live geocoding answers that exists only on the developer machine. It needed only four city centres, not live data.                                                                                                                                                                                                                                                         | The test uses fixed synthetic centres, so it always runs and needs no network or key. The skip-detection step stays and no test is exempted.                                                                                                                                                                                                                                        |
| Frontend post-job cache error                                         | `actions/setup-node` ran `pnpm store path` from the repository root, where no `package.json` pins pnpm, so Corepack fetched its own latest pnpm 12.30.1 (store `v11`) while the install in `frontend/` used the pinned 10.12.1 (store `v10`); the cache path never existed.                                                                                                                                                                                                       | `setup-node` no longer caches. pnpm is activated in `frontend/`, checked equal to `packageManager`, its store path resolved there, cached with `actions/cache` (key: OS, pnpm version, lockfile hash; restore-key without the hash) and checked to exist and be non-empty after the install. `--frozen-lockfile` and the lockfile are unchanged.                                    |
| Smoke test: 1 of 38 failed                                            | Public CA certificates of the base image were reported as credentials.                                                                                                                                                                                                                                                                                                                                                                                                            | Section 3a.                                                                                                                                                                                                                                                                                                                                                                         |

Everything else in that run passed: TypeScript, ESLint, Expo lint, Prettier, 4294 Jest tests, both exports and scans, the production
rejection of the dummy key, image build, `linux/amd64`, Java 21, non-root, the five configuration refusals, all 20 Flyway
migrations, health, an anonymous 401/403, start-up about 98 s at 0.2 vCPU and 285 MiB of 512 MiB (runner observations, not
Northflank figures). Trivy, the SBOM and publication were not reached.

**Expected on a pull request:** the `ci` and `publish` jobs of _Backend image_ are skipped (they exist only for manual runs from
`main`). That is by design, not a defect.

### Second remote run: two frontend Jest failures (2026-12-18)

The backend, repository hygiene and linux/amd64 image jobs passed. The frontend job failed on two tests in
`passwordRecoveryClient.test.ts` ("time limits": an email request and an exchange whose answer body stalls; 4296 passed, 2 failed).

**Root cause: a race in the tests between real and fake time, not a defect in the application.** Supabase prepares a recovery
request with real asynchronous work (the PKCE challenge is hashed by Node's `crypto.subtle` on its thread pool) before it calls
`fetch`, and the 15 s request deadline in `withDeadline` is created only when `fetch` is reached. The tests started the work and
advanced fake time at once. When the first hash was slow (cold start on a loaded runner) `fetch` had not been called yet, so the
deadline timer was created after the clock had moved and never fired: `settled` stayed false. That unfinished request then
stayed alive, and when it later reached `fetch` it consumed the one-shot mock meant for the next test's `ask()`, which therefore
got "Could not reach the server" (the second failure). Reproduced locally by loading the machine with CPU burners: the first test
failed 4 runs out of 4 with `fetch` called 0 times after the clock advanced (probe output); with the fix 4 out of 4 pass under the same load.
WSL was available but has no Linux Node and the checkout's `node_modules` is Windows-native, so the Linux run itself was not reproduced.

**Fix (test only; request timeouts and authentication code unchanged):** a helper `untilFetched()` waits for the `fetch` call
itself (event-driven, no sleep, no polling, no retry) before fake time advances. It is used by every fake-time test that depends on
the per-request deadline (`limited()`, the hanging exchange, the token-refresh update). Verified: 30 of 30 consecutive runs of the
file pass (both Jest projects), then the full suite with the CI command (181 suites, 4298 tests).

### Intermittent failure in the Phase 14.1 pull request (2026-12-21): deferred

`passwordRecoveryClient.test.ts` failed once in the frontend job of PR #7; re-running the failed job passed. The cause was not
investigated and the test was not changed, so the fix above should not be assumed to have removed every timing sensitivity in
that file. Tracked as a deferred test-reliability issue (see [PLAN.md](../PLAN.md), Phase 14). No application code is involved.

## 13. Still to be verified by the next run (owner)

The corrected pnpm cache (cold and restored), the new export checks, the layer scan on the real image (including that the two
paths hold only certificates), Trivy and its gate, the SBOM and the artifact hand-off, and, later and manually, the publish job.
Nothing in this section has passed yet.

## 14. First run (owner)

1. Review and push the local commits (a branch and a pull request give the cleanest first check).
2. Confirm `CI` passes. Fix anything it finds in a new commit.
3. Configure the package access (section 4), then run _Backend image_ without "publish" and read its summary and logs.
4. Only after both are green, run it from `main` with "publish" and follow section 9.
5. Apply the repository settings of section 7.
