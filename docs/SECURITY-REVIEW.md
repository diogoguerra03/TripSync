# Security review (Phase 13)

Review of the first CodeQL and Dependabot results (2026-12-19). Scanners report patterns and known advisories; an empty
or shorter list is **not** evidence that the application is secure. Nothing was dismissed on GitHub.

## CodeQL #1: disabled certificate validation (test code)

`deploy/tests/browser-xo.mjs` is a manual, local browser test run by `deploy/tests/run-integration.sh` (not by CI). It is
in no deployment artifact: the backend image context admits only `pom.xml`, the Maven wrapper and `src/main`
(`backend/.dockerignore`), and Vercel builds `frontend/` only.

It turned verification off in two places. Now:

- Node verifies chain and host name against the disposable CA of `make-test-cert.sh`, and the test also asserts that the
  certificate is refused without that CA and for a host name outside it.
- Chrome is given the SHA-256 pin of the test server's public key (`--ignore-certificate-errors-spki-list`) instead of
  `--ignore-certificate-errors`. **Limitation:** for that one key Chrome ignores every certificate error, host name
  included; it does not validate a CA chain. Installing the test CA in the machine's trust store would, and was rejected
  because it changes the machine for all programs. Chain and host name are covered by the Node checks.
- `run-integration.sh` no longer uses `NODE_TLS_REJECT_UNAUTHORIZED=0` (`NODE_EXTRA_CA_CERTS` instead).

Production TLS, the Aiven `verify-full` setting and the production configuration guard are unchanged.

## CodeQL #2: Spring CSRF protection disabled

**Decision: keep it disabled.** CSRF abuses a credential that the browser attaches by itself. The API has none:

- The only credential is a Supabase ES256 JWT in the `Authorization` header, which the client code sets. No cookie,
  query parameter, form field, HTTP Basic or client certificate authenticates a request, and the backend sets no cookie.
- The session policy is `STATELESS`. CORS allows listed origins only, with credentials off.
- The web app keeps the Supabase session in browser storage and sends the header explicitly; native does the same; the
  event stream uses `fetch` with `credentials: 'omit'`.

Statelessness alone would not be enough: the
[Spring Security guidance](https://docs.spring.io/spring-security/reference/features/exploits/csrf.html) says so, because
a stateless application authenticating with a cookie or HTTP Basic is still exposed. It recommends CSRF protection for
any request a browser user could make and names non-browser clients as the case for disabling it, so this project departs
from the general recommendation on the specific ground above. CodeQL reports the `disable()` call itself
([query help](https://codeql.github.com/codeql-query-help/java/java-spring-disabled-csrf-protection/)) and cannot see it.

Enabling it would add nothing: the resource-server configurer (Spring Security 7.2.0, `registerDefaultCsrfOverride`)
already exempts requests carrying a bearer token. The only change would be for requests without one, which are refused
anyway (403 instead of the documented 401 on writes).

`BrowserCredentialBoundaryTest` fails if a cookie, form or query token, or Basic auth starts being accepted. **Revisit this
decision** if the backend ever authenticates from anything the browser sends automatically.

The alert stays open for the owner. Suggested action if accepted: dismiss as "false positive", linking this section.

## Dependabot: ten frontend advisories

All ten are transitive dependencies of the Expo, React Native, ESLint and Jest tooling; none of the four packages is in
the web bundle (checked against the export's source maps). They matter on developer machines and build runners.

| Package       | Advisories                                    | Before          | After           | State          |
| ------------- | --------------------------------------------- | --------------- | --------------- | -------------- |
| `cross-spawn` | GHSA-ghv9-86vm-4v8m (critical), m6qr-m48x-3xhh and w3gc-668g-rf8f (high) | 7.0.6 | 7.1.2 | fixed locally |
| `node-forge`  | GHSA-w73w-hhm4-q25p (low)                     | 1.4.3           | 1.4.5           | fixed locally  |
| `minimatch`   | GHSA-3924-r96c-gp9w (low)                     | 11.0.9          | 11.0.10         | fixed locally  |
| `minimatch`   | GHSA-g3hv-75wg-m249, c859-jr93-m5j4 (moderate) | 9.0.9, 10.2.6  | unchanged       | deferred       |
| `glob`        | GHSA-3g3m-2fjr-6pw4, qxr8-q827-836c, c6wh-w8c3-cv3g (moderate) | 7.2.3, 10.5.0, 13.0.7 | unchanged | deferred |

Only `pnpm-lock.yaml` changed: every new version is inside the range its consumers already declare, and no override is
committed. `node-forge` is 1.4.5 rather than the first patched 1.4.4 because its changelog lists further security fixes.

**Deferred, and why.** The fixes exist only in `glob` 14.0.6+ and `minimatch` 11.0.8+. Consumers require `glob` 7, 10 or
13 and `minimatch` 9 or 10 (Jest 30.5.2, the latest, requires `glob ^13`), so fixing them means forcing major versions
into tooling that was not written for them. The affected paths need an untrusted glob pattern, `ignore` list, options or
directory name; here these come from the repository's own configuration. **Revisit** when Jest, `test-exclude` or Expo
move to the patched majors, or earlier if any tool starts taking patterns from outside the repository.

## Re-checking

`cd frontend && pnpm audit` (expected: the five moderate advisories above, no low, high or critical). Alerts close only
when GitHub rescans `main`.

## After the merge (PR #5, `8c2b89e`)

The owner confirmed that Dependabot closed five findings and that five Moderate tooling findings remain open; none has
been dismissed. The assumptions behind CodeQL #2 were re-checked on `8c2b89e`: the backend still sets and reads no
cookie, creates no session and accepts no token outside the `Authorization` header. Whether CodeQL #1 shows as closed,
and the owner's decision on #2, have not been recorded here.

## After the restored-data rehearsal (2026-12-21)

The V20 rehearsal on the restored production backup (isolated PostgreSQL 18.7, loopback only, no outbound connection)
passed 56 of 56 checks. Security-relevant results: the runtime role keeps DML on the two new tables and is refused
`CREATE TABLE`, `CREATE SCHEMA`, `CREATE TEMP TABLE`, `ALTER`, `DROP`, `TRUNCATE`, `CREATE INDEX` and any read of
`flyway_schema_history`, before and after V20, without re-running the grants. Statement logging was off, and no rehearsal
output contains rows, passwords or tokens. The rehearsal left a second copy of the backup's personal data (three users) in
the isolated cluster; the owner should drop `tripsync_rehearsal_v20` and its two roles after review.

The five Moderate `glob`/`minimatch` findings remain **open**, with the justification given above (development tooling, no
pattern taken from outside the repository). No alert has been or will be dismissed automatically. Role attributes,
memberships and database-level grants cannot be seen in a dump and still need `verify-privileges.sql` on Aiven.
