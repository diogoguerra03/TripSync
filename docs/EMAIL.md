# Transactional email (Phase 13: invitation notifications and branded authentication emails)

Status: implemented and verified locally. **Update 2026-12-21:** one invitation was sent end to end in production through Brevo
(owner-confirmed: outbox row `ACCEPTED`, daily budget 1, delivered, accepted by the recipient); see
[PHASE-13-CLOSURE.md](PHASE-13-CLOSURE.md). That is a single successful path, not a reliability measurement. The feature remains
off by default and is enabled only through `TRIPSYNC_EMAIL_ENABLED`. Sections below that say "not deployed" describe the state before that check.

Two independent paths share one Brevo account (free plan: 300 emails a day in total):

| Path                                     | Sender                                  | Configured in                                  | Templates                                                    |
| ---------------------------------------- | --------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------ |
| Authentication (confirm, reset, ...)     | Supabase Auth, through Brevo SMTP       | Supabase dashboard (manual)                    | [supabase/email-templates/](../supabase/email-templates/)    |
| Trip invitation notifications            | TripSync backend, Brevo HTTPS API       | backend environment variables                  | `backend/src/main/java/com/tripsync/email/`                  |

## 1. How invitation emails work

```
owner creates or resends an invitation
  -> ONE database transaction: invitation row + send event + email_outbox row   (atomic; rolls back together)
  -> 201/200 to the owner (never waits for, or depends on, the provider)

EmailOutboxWorker (one daemon thread, every 15 s)
  claim due rows (FOR UPDATE SKIP LOCKED, short transaction)
  re-read the invitation NOW  -> gone / revoked / accepted / declined / expired / voided: SKIPPED, nothing sent
  resolve the recipient       -> the typed address, or the invited account's own address (never shown to anyone)
  per-recipient and per-inviter daily limits (advisory locks)
  one unit of the daily budget (atomic upsert)       -> none left: wait for the next UTC day
  POST https://api.brevo.com/v3/smtp/email           (no database transaction or connection held)
  record the outcome with ONE statement
```

- **Atomic intent.** `InvitationService` calls `InvitationEmailQueue.enqueue` inside the same `TransactionTemplate` as the
  invitation and its send event. `email_outbox.send_id` is `UNIQUE`, so one notification exists per send event however
  often enqueue is repeated. A provider outage cannot make an invitation fail: the provider is only ever called by the worker.
- **Disabled means nothing is queued.** With `TRIPSYNC_EMAIL_ENABLED=false` `enqueue` does nothing, so enabling email
  later never releases a backlog of old invitations.
- **Status machine** (`email_outbox.status`): `PENDING` -> `SENDING` -> `ACCEPTED` | `UNCERTAIN` | `FAILED` | `SKIPPED`.
  `ACCEPTED` means "the provider answered 2xx". **It does not mean delivered**: no webhook is consumed, so delivery, bounces
  and spam placement are not known to TripSync.
- **Retries are only for failures that provably sent nothing**: no connection could be made, or an explicit `429`
  (honouring `Retry-After`). Up to 4 attempts, backoff about 30 s, 2 min, 8 min (+10 % jitter). Everything ambiguous (response
  timeout, 5xx, connection lost after the request, a duplicate-request answer, a worker that died during a request) becomes
  `UNCERTAIN` and is **never retried automatically**; the owner can use Resend. A claimed row that never started a request
  (no `dispatched_at`) is recovered to `PENDING` after the 2-minute lease.
- **Idempotency (verified 2026-12-17 against the official reference):** the `POST /v3/smtp/email` page documents no
  idempotency key. A `duplicate_request` / "Request already processed" error code exists in the enum but its behaviour is not
  described, and the example `headers` object contains a sample `IdempotencyKey` header that is not documented as
  deduplication. TripSync therefore does **not** claim exactly-once delivery: it is at-most-once per attempt for ambiguous
  outcomes and at-least-once only for provably-unsent ones.
- **Budget.** `email_daily_budget(day, used)`: one atomic `INSERT ... ON CONFLICT DO UPDATE ... WHERE used < limit` before each
  request; refunded when the provider provably did not take the message; kept for ambiguous outcomes. It survives restarts,
  is shared by instances and resets at 00:00 UTC. It counts only this application's emails; Supabase authentication emails
  use the same Brevo account independently, so **it is not a cap on the Brevo account** (300/day). With 50/day for
  invitations, up to 250 remain for authentication emails.
- **Other limits.** The existing per-invitation 60 s resend cooldown, 30 sends/hour/trip and 20 pending invitations/trip still
  apply (a rejected resend writes nothing and queues nothing). New: at most 3 emails to one address in any 24 hours across all
  trips and 20 emails caused by one inviter in 24 hours (excess is `SKIPPED rate_limited`; the invitation still exists in-app).
- **Resources and connections.** One daemon thread, a poll of one empty partial-index probe every 15 s when idle, batches of 5,
  sequential requests (8 s timeout), no new infrastructure. The worker uses **at most one pooled connection at a time and only
  for single short statements** (the dispatch check is one short transaction); no connection or transaction is held during the HTTP
  request, so it adds at most 1 of the 6 pool connections reserved on Northflank (Aiven free tier connection limit) and none
  while idle between polls.
- **Retention.** Finished rows (`ACCEPTED`, `UNCERTAIN`, `FAILED`, `SKIPPED`) are deleted 30 days after completion and budget
  days after 14, hourly, in batches of 500 (`EmailOutbox.prune`); `PENDING`/`SENDING` rows are never pruned. Rows also go with
  their invitation (`ON DELETE CASCADE`). Stored per row: ids, status, counters, a hash of the recipient, the provider message id.
- **Privacy.** The recipient of a username invitation is read from `users.email` (the address copied from the user's confirmed
  Supabase token), so no Supabase service-role credential is needed. It is never returned by any API and never logged
  (logs carry fixed codes and counts only). Known limitation: after a user changes email, `users.email` can lag until their next
  request, and the notification would go to the previous address. It is used only for this courtesy email, never for authorization.
  The email shows inviter display name, trip name, destination, dates and expiry (what the invitee's preview shows after
  signing in); no description, members, expenses or other private data.
- **Opening the link never accepts anything.** The button opens `<web>/invitations/<id>`, the existing preview screen. Accept and
  Decline remain explicit authorized actions checked in SQL against the verified email or user id. A signed-out visitor is sent
  to sign in (the app does not remember the destination, existing behaviour); an unregistered recipient registers with the same
  address and finds the invitation under "Pending invitations" on My Trips.

## 1b. Change password from Profile (account security, frontend only)

Profile > Account > **Change password** opens a dialog (current, new and confirm password with independent show/hide, the existing
requirements list). Passwords never reach TripSync's backend: everything goes to Supabase Auth from the browser or app.

- Current password: checked by Supabase (`signInWithPassword` on a throwaway in-memory client that cannot touch the app session),
  and also sent as `current_password`, which Supabase enforces when the project requires it. The check and the update are
  separate requests, so the pre-check is not a server-bound guarantee on its own.
- If the project's secure-password-change setting asks for reauthentication (`reauthentication_needed`), the dialog calls
  `reauthenticate()`, Supabase emails a code (uses the **Reauthentication** template) and the update is repeated with it as `nonce`
  (enforced by Supabase).
- Same password as the current one is refused (locally and by Supabase `same_password`); weak passwords by `weak_password`;
  expired session, rate limits, network and provider failures each have their own message; unclear outcomes say so.
- **Google-only accounts** (no `email` identity) see an explanation and no form, so no password or identity is created as a side effect.
- **Sessions after a change:** Supabase does not end other sessions itself, so the app calls `signOut({ scope: 'others' })`: refresh
  tokens of other devices are revoked; their already-issued access tokens (JWTs) stay valid until they expire (the project's JWT
  expiry, one hour by default) and the backend, which validates JWTs statelessly, accepts them until then. The current session
  stays signed in. If the other-session sign-out cannot be confirmed the message says so.
- The "Password changed" email is Supabase's (notification enabled by the owner); Spring Boot sends no duplicate. Nothing is logged
  (messages are chosen by error code) and the form state is cleared on success, cancel and close.
- Verified only with mocked Supabase clients (Jest) and in headless Chrome (a fake Supabase on localhost, see the final QA
  report); **not** verified against live Supabase, a physical device or a real mailbox.

### Final QA review of Change password (against Supabase's published documentation)

Sources: [error codes](https://supabase.com/docs/guides/auth/debugging/error-codes), [password security](https://supabase.com/docs/guides/auth/password-security),
[passwords](https://supabase.com/docs/guides/auth/passwords). The live project was not touched.

| Question | Finding |
|---|---|
| `reauthentication_needed` / `reauthentication_not_valid` | **Documented** in the error-codes page ("the user must reauthenticate to change their password" / "the reauthentication code is incorrect"). The page gives no HTTP status per code; the app does not depend on one. |
| Codes for a wrong or missing current password | **Not documented.** The app maps `current_password_mismatch` and `current_password_required` defensively; any other unknown code falls through to the generic failure message (never to success). The first-line check is the app's own `signInWithPassword` on a throwaway client (`invalid_credentials`), so the user sees the right message either way. |
| Server-side `current_password` | Documented as the "Require current password when changing password" option: when enabled, Supabase validates it before updating. It needs `supabase-js` >= 2.102.0 (installed: auth-js 2.119.2). The app's pre-check is a separate request and is **not** a security boundary by itself: the boundary is that dashboard option. |
| Reauthentication nonce | A user is "recently logged in" when the session is under 24 hours old; only an older session is asked for the code. Nonce lifetime, single use and the delivery channel are **not documented**: the app treats a bad, expired or spent code identically (the same "not correct or has expired" message), and `reauthentication_needed` returned while a code is being sent sends a fresh code instead of looping. |
| Password changed -> other sessions | **Not documented** on these pages. The app calls `signOut({ scope: 'others' })` after a successful change; access tokens already issued remain valid until they expire (JWT expiry of the project, 1 hour by default) and the backend validates JWTs statelessly, so an already-open session on another device can keep working for up to that long. |
| Google-only accounts | Not documented. The app shows no form when `identities` has no `email` provider, so no password or identity can be created by accident. An account that has both Google and an email identity gets the form. Known limit: a Google-only user who set a password through "forgot password" may have no `email` identity and is shown the Google explanation. |
| Accidental account changes | Only `password`, `current_password` and (second step) `nonce` are sent (a test asserts that no `email`, `phone` or `data` key is ever included). |

**Supabase dashboard settings the owner must decide (not changed by this project):**
1. *Require current password when changing password*: on, for server-side enforcement.
2. *Require reauthentication when changing password* ("secure password change"): optional; the dialog handles both.
3. *Prevent the use of leaked passwords* (HaveIBeenPwned): documented as Pro plan and above; unavailable on the free plan.
4. Minimum length and required characters: keep them at least as strict as the app's checklist (8 characters, upper, lower, digit), otherwise the app accepts what Supabase then refuses with `weak_password` (handled with its own message).
5. *Password changed* notification (already enabled by the owner).

**Open compatibility risk (verify before turning option 1 on in production):** the documentation does not say whether
"Require current password" also applies to the password-recovery flow of the web app (`/reset-password`, which sets a new password in a
recovery session with no current password by definition). If it did, forgotten-password recovery would break. Check this once on a
**non-production** Supabase project (or the local Supabase CLI) with both settings on: request a reset, open the link, set a password.
If recovery fails, keep option 1 off and accept that the current-password check is then client-orchestrated only.

**CAPTCHA and this dialog (2026-12-18).** When Cloudflare Turnstile is on in a build, the dialog shows the challenge and
sends its token only with the current-password check (`signInWithPassword` on the throwaway client). The confirmation-code
step, `updateUser` and `reauthenticate` carry no token. Supabase's "Require current password when updating password" must
stay **disabled** until its interaction with password recovery is verified on a non-production Supabase project. See
[TURNSTILE.md](TURNSTILE.md).

**Email colour (2026-12-18).** The primary teal of every transactional email is now `#0E7C86` (white on it is 4.95:1). It is
edited in `scripts/build-email-templates.mjs` (generator) and `EmailLayout.java` (invitations), and the ten files in
`supabase/email-templates/` were regenerated. The **live Supabase templates were not changed**: paste the new HTML in the
dashboard manually (guide in `supabase/email-templates/README.md`). The Reauthentication subject no longer contains the code
(`Your TripSync verification code`).

## 2. Database migration (V20)

`V20__create_email_outbox.sql` adds `email_outbox` (+ partial indexes for the poll, stale claims, recipient limits) and
`email_daily_budget`. Additive, new tables only, no lock on existing tables, runs in one Flyway transaction. Old application
versions ignore them. **Rollback:** set `TRIPSYNC_EMAIL_ENABLED=false` (instant, no migration change); to remove the tables
entirely deploy the previous image first, then `DROP TABLE email_outbox, email_daily_budget` manually.

## 3. Environment variables (backend only; none belong in the frontend)

**Exact Northflank variables** (service `tripsync-backend`; keep `SPRING_PROFILES_ACTIVE=prod` and the existing ones):
`TRIPSYNC_EMAIL_ENABLED=true`, `BREVO_API_KEY` (secret), `BREVO_SENDER_EMAIL=tripsync17@gmail.com`, `BREVO_SENDER_NAME=TripSync`,
`TRIPSYNC_PUBLIC_WEB_URL=https://tripsync-frontend-omega.vercel.app`, `TRIPSYNC_EMAIL_DAILY_LIMIT=50`.

| Variable                      | Default    | Purpose                                                                                                   |
| ----------------------------- | ---------- | --------------------------------------------------------------------------------------------------------- |
| `TRIPSYNC_EMAIL_ENABLED`      | `false`    | master switch                                                                                             |
| `BREVO_API_KEY` (secret)      | blank      | Brevo v3 API key (`xkeysib-...`); required when enabled                                                   |
| `BREVO_SENDER_EMAIL`          | blank      | sender verified in Brevo (`tripsync17@gmail.com`); required when enabled                                  |
| `BREVO_SENDER_NAME`           | `TripSync` | display name, 1-70 characters                                                                             |
| `TRIPSYNC_PUBLIC_WEB_URL`     | blank      | https origin of the web app, no path (`https://tripsync-frontend-omega.vercel.app`); required when enabled |
| `TRIPSYNC_EMAIL_DAILY_LIMIT`  | `50`       | application emails per UTC day, 1..300                                                                    |

Fine tuning (`tripsync.email.*` in `application.yml`: timeouts, poll interval, batch size, attempts, per-recipient and
per-inviter limits) uses the same names. When enabled the whole configuration is validated at startup and an incomplete one
stops the backend; messages name the setting, never the value. The frontend export scan
(`frontend/scripts/scan-export.mjs`) now also fails on `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `TRIPSYNC_EMAIL_ENABLED` and `xkeysib-` keys.

## 4. Brevo API key setup

1. Brevo > your name > **SMTP & API** > **API keys** > **Generate a new API key**, name it `tripsync-backend`. Copy it once.
2. Confirm **Senders, Domains & Dedicated IPs** shows `tripsync17@gmail.com` as a verified sender (Gmail sender: delivery
   to some mailboxes may be filtered because SPF/DKIM/DMARC of `gmail.com` do not authorise Brevo; see limitations).
3. **IP allowlisting (constraint, owner decision).** Brevo's blocking of unauthorised IP addresses is an **account-level**
   security setting, not a property of one API key: while it is on, Brevo refuses API requests from any address that is not
   authorised, whichever key they use, and answers `401` (`unauthorized`), which this backend records as
   `FAILED credentials_rejected` (no retry, budget refunded). Northflank's free instance has **no guaranteed static outgoing
   IP**, so an authorised address can stop matching at any redeploy or node move without any change on our side. Options:
   (a) **deactivate the blocking** in Brevo's *Security > Authorised IPs* page. **This affects every API key in the Brevo
   account, not only the restricted `tripsync-backend` key** (the reference below is Brevo's own article), so it lowers the protection
   of any other key the account has or will have; compensate by keeping only keys that are in use, giving each the narrowest
   permission, storing them only as secrets and rotating on suspicion, and decide it knowingly; (b) keep the blocking enabled and,
   after enabling email, read the egress address Brevo reports in the 401 notification or take it from Northflank's egress
   documentation, authorise it, and re-check after every infrastructure change (fragile); (c) Northflank paid static egress or a
   proxy (**not authorised: costs money**). Supabase's SMTP path is unaffected (SMTP credentials, not the API key), but note the
   same account-level setting is described by Brevo for "API and SMTP security": check it still behaves as intended after any change.
   Do not enable `TRIPSYNC_EMAIL_ENABLED` until (a) or (b) is settled. No Brevo setting has been changed by this project.
   Reference: <https://help.brevo.com/hc/en-us/articles/5740111683858-Authorize-and-block-IP-addresses-for-API-and-SMTP-security>
   (could not be fetched automatically by the session that wrote this note, HTTP 403: the account-wide scope is as stated by the
   owner from that article; confirm the exact menu labels in the Brevo console).
4. Store the key only as a Northflank **secret** (`BREVO_API_KEY`). Never put it in the repository, `frontend/.env` or Vercel.
5. Rotate by generating a new key, updating the secret, redeploying, then deleting the old key.

Email tracking (open and click tracking) in Brevo's transactional settings must stay **off**: link rewriting breaks Supabase
confirmation and recovery links (single-use, host-bound) and is unwanted for invitation links.

**Update (2026-12-18, owner-reported, not verified by this repository):** the Brevo account is dedicated to TripSync; the restricted
transactional API key exists; account-wide IP blocking was **deliberately disabled** because Northflank has dynamic outbound IPs;
transactional log retention is one month and email preview storage is off. Full open/click tracking could not be turned off in the
current dashboard (anonymous tracking stays disabled), so **do not claim tracking is disabled**. The Northflank variables for the new
release are set with `TRIPSYNC_EMAIL_ENABLED=false`. Image build and the deployment procedure: [CI-CD.md](CI-CD.md) section 9.

## 5. Production deployment and rollback plan (needs explicit approval for every step)

1. Merge and build the image. Deploy with `TRIPSYNC_EMAIL_ENABLED=false` first (migration V20 applies; no behaviour change besides
   Resend now being available for username invitations). Verify `/api/v1/health` and an invitation without email.
2. Add the four variables on Northflank (key as secret), leave the limit at 50, set `TRIPSYNC_EMAIL_ENABLED=true`, redeploy
   (about 45 s outage as usual). Startup fails loudly if anything is missing.
3. Run the checklist below with two real mailboxes you control.
4. **Rollback:** set `TRIPSYNC_EMAIL_ENABLED=false` and redeploy (queued `PENDING` rows stay and are sent only if email is
   re-enabled and the invitation is still open; to discard them: `UPDATE email_outbox SET status='SKIPPED', result_code='discarded', completed_at=now() WHERE status='PENDING'`).
   Image rollback is also safe: V20 is additive.
5. Do not mark the phase complete before step 3 has been performed in production.

## 6. Manual end-to-end checklist (production, after approval)

- [ ] Backend starts with email enabled; log shows `Email outbox worker started`.
- [ ] Invite a registered user **by username**: the invitee mailbox gets one branded email within about a minute; the inviter UI
      shows no address. "View invitation" opens the preview after signing in; the invitation is still pending until Accept.
- [ ] Invite an **unregistered address**: email arrives; register with it (confirmation email is the new branded one); the
      invitation is under Pending invitations.
- [ ] Resend inside 60 s is refused; after 60 s a second email arrives. Revoke, then wait: no email for a revoked invitation.
- [ ] A hostile trip name (`<script>`, quotes, line break) renders inert text.
- [ ] `SELECT status, count(*) FROM email_outbox GROUP BY 1` shows `ACCEPTED`; Brevo's transactional log shows delivered.
- [ ] `SELECT * FROM email_daily_budget` shows the day's count; stop the instance and start it: the count is unchanged.
- [ ] Supabase: sign-up confirmation, password reset, and each notification template arrive with the new design and working links.
- [ ] Open the same emails in Gmail (web + app), Outlook.com and Apple Mail, light and dark mode, and report what differs.

## 6b. Final QA review of the outbox (2026-12-18)

- **Dispatch versus revocation.** The worker reads the invitation as it is *now*, then stamps the dispatch, then calls the provider. A
  revocation that commits after that read and before the HTTP request leaves a window of milliseconds to seconds in which the email
  still goes out; its link then shows a revoked invitation (nothing can be joined). Closing it fully would need a lock held across an HTTP
  call, which this design deliberately never does. Accepted and documented.
- **Fixed: a long batch could be sent twice by two instances.** The claim lease is granted once for the whole batch, but rows are sent one
  after another. With several instances and a lease shorter than the batch (the validation only guarantees `lease >= request-timeout +
  30 s`, not a function of `batch-size`), another instance could recover and re-claim a row that the first was still about to send, and
  both would send it. The worker now calls `renewClaim` before handling each row: it succeeds only for the exact lease it was given
  (a new claim always has a different one) while nothing was dispatched, and gives that row a fresh full lease. A worker that lost its
  claim leaves the row to the new owner. Two database tests cover it.
- **Crash recovery.** A crash before the dispatch stamp returns the row to PENDING; after it, UNCERTAIN (never retried). A crash between the
  stamp and the request is therefore also UNCERTAIN: the safe direction (at most one missed email, never a duplicate). The one budget
  unit of such a row stays spent.
- **Atomic intent.** `enqueue` runs on the invitation transaction's own connection, for both creation and resend; a rollback removes the
  invitation, its send event and the outbox row together (tested). `UNIQUE(send_id)` makes a repeated enqueue a no-op.
- **Limits.** Per-recipient and per-inviter counts are decided under advisory locks in a fixed order inside one short transaction; the daily
  budget is one atomic upsert in the database (survives restarts, shared by instances). A concurrency test sends each email once.
- **Retries.** Only provably-unsent outcomes (no connection, 429) are retried, with backoff and `Retry-After`; 5xx, timeouts and a lost
  connection are UNCERTAIN, 401/403 and other 4xx are permanent. A rare provider glitch therefore needs a manual Resend (documented).
- **Retention.** `recipient_hash` is an unsalted SHA-256 of the address: pseudonymous, not anonymous (a known address can be tested
  against it). It is kept 30 days with the row, then pruned, and removed with the invitation (cascade). No address, name, link or provider
  text is stored or logged.
- **Connections.** One worker thread, so at most one pooled connection at a time, every statement short, none held across an HTTP call;
  the dispatch transaction holds two advisory locks for a few milliseconds.
- **Email disabled.** `enqueue` does nothing, no worker or provider client exists, the sender stub refuses, and enabling later does not
  release a backlog.
- **Runtime role and V20.** V20 creates two tables and no sequence (UUID and date keys), so no sequence grant is involved. Verified on a
  scratch PostgreSQL 18 cluster: with `provision-roles.sql` and `migrator-grants.sql` applied *before* the migrations, the runtime role
  (DML only) ran the outbox statements (claim with `SKIP LOCKED`, `pg_advisory_xact_lock`, budget upsert, status updates, retention
  `DELETE`) and was refused `CREATE TABLE` and `TRUNCATE`. Run `migrator-grants.sql` again after the first deployment, as for every
  earlier table.
- **Deployment process.** V20 is additive and is applied by the migrator role like any other migration; an older image ignores it.
  `TRIPSYNC_EMAIL_ENABLED=false` is the instant rollback.

## 7. Remaining limitations

- ACCEPTED is not delivery; bounces, spam filtering and unsubscribes are not observed (no webhook).
- A gmail.com sender cannot be DKIM/SPF-aligned by Brevo: expect spam-folder placement for some recipients. Fixing it needs
  an owned domain, which this phase deliberately does not buy.
- Ambiguous outcomes are not retried automatically, so a rare provider glitch means the owner must press Resend.
- Per-recipient and per-inviter counters count dispatches, not deliveries.
- The app does not remember the invitation link across sign-in; the recipient lands on My Trips and sees it there.
- Email-client rendering was verified only in headless Chrome (desktop width and a 375 px frame). Gmail, Outlook (Word engine),
  Apple Mail and dark-mode rendering were **not** verified.
- Authentication email templates are applied manually in the dashboard and are not covered by automated tests.
- `invitation_not_resendable` is no longer produced by the backend (user-bound invitations are resendable); the frontend still handles it.

## 8. Proposed commits

1. `feat(db): email outbox and daily budget tables` (V20)
2. `feat(backend): Brevo email sender, outbox worker and invitation email template` (+ tests, `application.yml`, test guards)
3. `feat(backend): queue invitation notifications atomically and allow resending user invitations` (`InvitationService`, `InvitationEmailQueue`, updated API tests)
4. `feat(frontend): invitation copy and Resend for both invitation kinds`
5. `feat(email): Supabase authentication email templates and generator` (`supabase/`, `scripts/build-email-templates.mjs`)
6. `docs: email architecture, deployment, Supabase dashboard guide and plan`
