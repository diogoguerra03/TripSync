# Phase 13 closure (portfolio release)

Date: 2026-12-21. Scope: infrastructure, security and deployment. This closes Phase 13 **for the portfolio release**. It
does not declare the system production-ready for a public launch, and it does not remove any residual risk listed below.

## 1. Evidence, by kind

The kinds of evidence are kept apart on purpose. Where a figure comes from the project owner and cannot be re-derived from
the repository, it is marked _owner-confirmed_.

### Automated tests

| Evidence | Value | Source |
| --- | --- | --- |
| Backend test suite | 5528 passing | owner-confirmed |
| Frontend test suite | 4298 passing | owner-confirmed; matches the count in the CI log recorded in [CI-CD.md](CI-CD.md) section 12 |

Automated tests exercise code, not production data or production infrastructure.

### Synthetic-data rehearsal (2026-12-19)

V20 applied through the application on an isolated PostgreSQL 18.7 with generated users and trips; the previous image's
application files started on the V20 schema and served requests; no down migration is needed.

### Restored-data rehearsal (2026-12-21, run by the owner)

**56 passed, 0 failed.** A production backup restored with ownership and ACLs into an isolated loopback PostgreSQL 18.7;
V19 to V20 applied by the application's own Flyway configuration; existing rows and history preserved; 11 new constraints
and 8 indexes present; runtime privileges verified before and after; DDL and access to `flyway_schema_history` refused;
rollback with the previous image's application files, then roll forward. Limits: the backup held three users and no
trips, and only the application files of the previous image ran, not the full previous container. Details:
[DEPLOYMENT.md](DEPLOYMENT.md) section 13.

### Production deployment and smoke tests (owner-confirmed)

| Evidence | Result |
| --- | --- |
| Backend image published | Successful, from commit `e2300fa` |
| Image running in production | Pinned by digest `sha256:b02e82f9481b8a46a12e3aed79f9d48d6288ba9bb098319056ebd67793c567c4` |
| Flyway V20 in production | Applied successfully |
| PostgreSQL privilege verification (`verify-privileges.sql`) | 10 of 10 checks passed, before and after the deployment |
| Health endpoint | HTTP 200 |
| Invitation email, end to end | Sent through Brevo; outbox row `ACCEPTED`; daily email budget incremented to 1; Brevo reported delivery and the message reached the recipient's inbox; the recipient accepted the invitation and joined the trip |

This is a single successful path, run once. It shows the pipeline works; it is not a statistical statement about delivery
reliability. TripSync itself records `ACCEPTED` (provider acceptance), not delivery: the delivery confirmation came from
the provider's dashboard and the recipient, because no webhook is consumed.

### Manual acceptance evidence (owner-confirmed, not independently reproduced)

| Evidence | Result |
| --- | --- |
| Aiven managed backups | Present in the dashboard: latest about 23 hours old, oldest about five days old. Never restored by this project. |
| Provider monitoring | Northflank and Aiven dashboards reviewed manually for CPU, memory, disk, health probes, container restarts and PostgreSQL connections |
| Real-time collaboration (SSE) | Tested manually between authenticated browser sessions in production |

These are manual observations, not automated tests or reproducible measurements.

### Resource observations (production, short period, light traffic)

| Observation | Value |
| --- | --- |
| Northflank plan | Free: 0.2 vCPU, 512 MB RAM |
| Replicas and restarts | One healthy replica, no unexpected restarts during the observation period |
| Backend memory | About 360 MiB under light traffic |
| Aiven plan | Free-1-1gb: 1 CPU, 1 GB RAM, 1 GB storage |
| Database connections | Six client connections against a nominal limit of 20 |

These are observations, not guarantees. A short period under light traffic is not evidence of long-term stability,
capacity or scalability. For comparison, the earlier CI-runner start-up measurement (about 285 MiB, about 98 s start-up at
0.2 vCPU) is a runner figure, not a Northflank one ([CI-CD.md](CI-CD.md) section 12).

## 2. Closure statement

Phase 13 is closed for the portfolio release on the basis of section 1. The following were **not** shown and are not
claimed: high availability, zero-downtime deployment (a deploy is an outage of about 45 s), scalability, exactly-once or
guaranteed email delivery, production-grade security, absence of vulnerabilities, long-term stability, a load test, an
independent off-site backups, external uptime monitoring or automated alerting, or acceptance by users other than the owner.

## 3. Residual risks (open, not dismissed)

| Item | State |
| --- | --- |
| Five Moderate Dependabot advisories (`glob` 7/10/13, `minimatch` 9/10; development tooling, not in the web bundle) | Open. Fixes exist only in major versions the tooling does not support yet; revisit when Jest, `test-exclude` or Expo move. |
| CodeQL alert: Spring CSRF protection disabled | Kept disabled, with a documented reason and a regression test ([SECURITY-REVIEW.md](SECURITY-REVIEW.md)). The owner's decision on the alert is **not recorded**; it must not be dismissed on this document's authority. |
| CodeQL alert: certificate validation disabled in a local test script | Fixed in code. Whether GitHub now shows it as closed is **not recorded**. |
| No per-IP rate limiting in front of the API; unauthenticated flooding of a 0.2 vCPU instance is cheap | Open |
| No Content-Security-Policy | Open |
| Provider spend limited only by in-memory counters that reset on restart | Open |
| Single instance; deploy or crash is a visible outage; the free database can be suspended | Open, inherent to the free plans |
| Backups: only provider-managed (Aiven) backups plus a manual backup; no independent automated off-site procedure | Open. The managed backups exist but have not been restored; a manual backup and restore were verified. |
| Monitoring: provider dashboards only; no external uptime monitoring, application-level observability or automated alerting | Open |
| Turnstile: rejection of a missing or invalid token not yet verified in a controlled check; native clients unsupported | Open |
| Supabase "Require current password" disabled; access tokens valid up to one hour after other sessions are revoked | Open |
| Brevo: IP blocking disabled on purpose (dynamic egress IPs); open and click tracking could not be fully disabled; no delivery webhook | Open |
| Geoapify and Unsplash terms for a public launch; privacy policy and account deletion | Open |
| No open-source licence file | Open, owner's choice |

## 4. Unverified acceptance scenarios

- The full previous container was never run against the restored copy (only its application files).
- The production backup used for the rehearsal had no trips; a rehearsal with real trip data was not possible.
- Rollback was rehearsed, not performed in production.
- Production verification of Unsplash covers, place search and routing is still pending (itinerary suggestions and map
  markers were confirmed by the owner's manual QA).
- SSE works between authenticated browser sessions in production (owner's manual test). Long-lived behaviour through the Northflank ingress (idle timeouts, reconnection over hours) and many concurrent streams were not verified.
- Change password and the CAPTCHA on a physical device; any native (Android or iOS) behaviour beyond a manual Expo Go test.
- Human relevance acceptance of the suggestion features: an AI-assisted pass did not close that gate.

## 5. Maintenance tasks

1. Drop the rehearsal database `tripsync_rehearsal_v20` and its roles from the owner's machine: it holds a copy of the
   backup's personal data.
2. Keep the backup files (they are deliberately not deleted by this work); store them outside the repository.
3. Take a fresh backup with `pg_dump` 18.7 or later before every schema change; record its SHA-256.
4. Re-run `verify-privileges.sql` after any migration that creates objects.
5. Review Dependabot pull requests monthly; revisit the five deferred advisories when the tooling moves.
6. Decide the two CodeQL alerts and record the decision (dismiss only deliberately, citing [SECURITY-REVIEW.md](SECURITY-REVIEW.md)).
7. Re-check Brevo and Supabase settings after any provider change; do not enable "Require current password" before
   testing password recovery on a non-production project.
8. Choose and add a licence.
9. Re-verify the free-tier limits of Northflank, Aiven, Vercel, Supabase and Brevo before relying on them; terms change.
