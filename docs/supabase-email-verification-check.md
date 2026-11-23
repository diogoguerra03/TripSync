# Supabase email verification: manual check

The backend (`com.tripsync.auth.SupabaseEmailVerification`) trusts an email only if Supabase Auth reports
it as confirmed via `GET {SUPABASE_URL}/auth/v1/user`. Automated tests use a fake HTTP server, so the
behaviour of the real project must be confirmed by hand.

**Live verification has NOT been performed. Nothing here claims compatibility with the live project.**
Statements below are labelled:

- **believed (source/docs, 2026-11-23)**: read in the upstream supabase/auth source (`internal/api/auth.go`,
  `user.go`, `apierrors/errorcode.go`) or the Supabase docs (API keys guide) on 2026-11-23. Not tested against
  this project.
- **unverified**: not found in the upstream source/docs (for example behaviour of the hosted API gateway). Must
  be observed live; the backend is written to fail closed if it is wrong.

## What is believed about the endpoint

- **believed (source/docs)**: `GET /auth/v1/user` returns the user JSON: `id`, `aud`, `role`, `email`,
  `email_confirmed_at`, `confirmed_at` (backward compat, also set by phone confirmation, so NOT used), `phone`,
  `new_email` (pending change, omitted when empty), `is_anonymous`, `banned_until` and `deleted_at` (omitted
  when empty), `identities`, `user_metadata`, `app_metadata`.
- **believed (source)**: the user JWT goes in `Authorization: Bearer`. GoTrue (`auth.go`) answers:
  - no/malformed Bearer: 401 `no_authorization`;
  - JWT that cannot be parsed/verified, including expired: 403 `bad_jwt`; missing `sub`: 403 `bad_jwt`;
    `sub` not a UUID: 400 `bad_jwt`;
  - user row gone: 403 `user_not_found`; session row gone: 403 `session_not_found`;
  - banned user: 403 `user_banned`.
  The code `session_expired` exists in `errorcode.go`; where `/user` could emit it is unverified, the backend
  treats it like the other session codes.
- **believed (docs)**: publishable keys (`sb_publishable_...`) and secret keys (`sb_secret_...`) are short opaque
  strings, not JWTs; they go on the `apikey` header, never in `Authorization: Bearer`. A secret key used from a
  browser (User-Agent match) gets 401. The legacy `anon` / `service_role` JWT keys are announced as deprecated by
  the end of 2026.
- **unverified**: whether the hosted gateway requires `apikey` on `/auth/v1/user`; whether it accepts
  `sb_publishable_*` there; the status, body and `error_code` (if any) it returns for a missing or wrong
  `apikey`. The GoTrue source does not contain this logic (the gateway is outside that repository). The
  backend assumes such a rejection is a 401/403 WITHOUT one of the GoTrue session `error_code`s.
- **unverified**: how a soft-deleted user appears (the backend treats any non-null `deleted_at` as not
  verified, and `user_not_found` as UNAUTHENTICATED).
- **unverified**: that `/user` is rate limited (429); the backend handles it as UNAVAILABLE anyway.

## How the backend maps the answers

Public `Reason` (what the API client sees) and internal diagnostic category (logs only, never in a response):

| Response from Supabase | Reason (HTTP) | Category |
|---|---|---|
| 200 and every rule satisfied | verified | - |
| 200, id missing/mismatch, bad JSON/types/content type | BAD_RESPONSE (502) | PARSE / ID_MISMATCH |
| 200, body larger than `max-response-bytes` | BAD_RESPONSE (502) | OVERSIZED |
| 200, no/implausible `email_confirmed_at`, anonymous, banned, deleted, unusable email | NOT_VERIFIED (403) | ACCOUNT_STATE |
| 403 + `error_code` `user_banned` | NOT_VERIFIED (403) | USER_BANNED |
| 403 + `error_code` in `bad_jwt`, `session_not_found`, `session_expired`, `user_not_found` | UNAUTHENTICATED (401) | SESSION_INVALID |
| any other 401/403 (no or other `error_code`, non-JSON, wrong/rotated/revoked apikey, gateway rejection, 401 `no_authorization`) | UNAVAILABLE (503) | AMBIGUOUS_AUTH |
| 429 | UNAVAILABLE (503) | RATE_LIMITED |
| 5xx | UNAVAILABLE (503) | SERVER_ERROR |
| 3xx (never followed) | UNAVAILABLE (503) | REDIRECT |
| other status | BAD_RESPONSE (502) | HTTP_STATUS |
| timeout, DNS, TLS, connect, I/O, client failure, interruption | UNAVAILABLE (503) | TIMEOUT, DNS, TLS, CONNECT, IO, CLIENT_SETUP, UNEXPECTED, INTERRUPTED |
| key not configured (dev only) | UNAVAILABLE (503) | NOT_CONFIGURED |

Why ambiguous 401/403 is UNAVAILABLE and not UNAUTHENTICATED: a client reacts to UNAUTHENTICATED by discarding
the user's session. A wrong, rotated or revoked `SUPABASE_PUBLISHABLE_KEY` is OUR configuration problem and
must not log every user out. Only an answer that reliably says "this user's token/session is invalid" (a GoTrue
session `error_code`) is UNAUTHENTICATED. `AMBIGUOUS_AUTH` is logged at ERROR (category only, never the body):
if you see it in the logs, check the key first.

`email_confirmed_at` must also be plausible: not later than now + 5 minutes and not before 2000-01-01, else
NOT_VERIFIED.

## Backend key format

`SUPABASE_PUBLISHABLE_KEY` must be `sb_publishable_` followed by 16-128 letters, digits, `_` or `-`. Rejected at
startup (with a message that never contains the key): `sb_secret_*` (any case), JWT keys (service_role in any
case/padding, user access tokens, legacy anon: not supported), placeholders (`<`, `>`, `your`, `changeme`,
`placeholder`, `example`, `xxxx`, one repeated character). The frontend uses the same key
(`EXPO_PUBLIC_SUPABASE_ANON_KEY=sb_publishable...` in `frontend/.env.example`; the variable keeps the old
name). The value in the root `.env.example` is a deliberate placeholder: copying it unchanged makes the
backend refuse to start until you set the real key (or blank it in dev).

## Dashboard checklist (manual)

- [ ] Authentication > Providers > Email: **Confirm email** is ON.
- [ ] Authentication > Providers > Email: **Secure email change** is ON.
- [ ] Authentication > Sign In / Providers: **Allow anonymous sign-ins** is OFF.
- [ ] Settings > API Keys: a **publishable** key exists; `SUPABASE_PUBLISHABLE_KEY` holds it (not a secret key,
      not a legacy `service_role` key).
- [ ] Confirm which key the frontend is built with matches the project of `SUPABASE_URL`.

## Safe manual test procedure

Use a throwaway test user in a non-production project if you can.

Rules:

- The access token and the key are read from a hidden prompt (or an environment variable you set in that one
  shell session). They are never echoed, never written to a file in the repo, and never put on a command line.
  bash: run `HISTCONTROL=ignorespace` first or `set +o history`, and start commands that contain a secret with a
  space; the scripts below prompt instead, so nothing secret is typed on a command line. PowerShell:
  `Set-PSReadLineOption -HistorySaveStyle SaveNothing` for the session, and use `Read-Host -AsSecureString`.
- Do not take screenshots or paste output that contains tokens. The scripts print only: HTTP status, the
  `error_code` string (not secret) when the status is not 2xx, and for a 200 only presence/type facts, never the
  body, email or token.
- Confirm the endpoint and headers before you start: the URL must be exactly
  `https://<project-ref>.supabase.co/auth/v1/user`, method GET, headers `Authorization: Bearer <user token>` and
  `apikey: <publishable key>`, no redirects followed.

### bash (needs `curl`, `jq`, `base64`; the body stays in a shell variable, never on disk)

```bash
# Base64url payload decoder: maps -_ to +/, pads with '=' to a multiple of 4, then base64 -d.
jwt_sub() {
  local p; p=$(printf '%s' "$1" | cut -d. -f2 | tr '_-' '/+')
  case $(( ${#p} % 4 )) in 2) p="$p==";; 3) p="$p=";; esac
  printf '%s' "$p" | base64 -d 2>/dev/null | jq -r '.sub // empty' 2>/dev/null
}

# probe <apikey> <token>: prints HTTP status, error_code if not 2xx, or presence facts for a 200.
probe() {
  local key=$1 tok=$2 out code body sub ec
  sub=$(jwt_sub "$tok")
  out=$(printf 'header = "Authorization: Bearer %s"\nheader = "apikey: %s"\n' "$tok" "$key" |
    curl -sS -m 5 --max-redirs 0 -K - -w '|HTTP:%{http_code}' "${SUPABASE_URL%/}/auth/v1/user" 2>/dev/null)
  code=${out##*|HTTP:}; body=${out%|HTTP:*}
  echo "HTTP status: $code"
  if [ "$code" = 200 ]; then
    printf '%s' "$body" | jq --arg sub "$sub" '{id_matches_sub: (.id==$sub),
      email_present: (.email|type=="string" and length>0),
      email_confirmed_at: (if .email_confirmed_at==null then "absent"
        elif (.email_confirmed_at|type)=="string" then "present (string)" else "present (not a string)" end),
      is_anonymous, banned_until_present: (.banned_until!=null), deleted_at_present: (.deleted_at!=null),
      new_email_present: (.new_email!=null)}' 2>/dev/null || echo "(200 but not parseable as JSON)"
  else
    ec=$(printf '%s' "$body" | jq -r '.error_code // "none"' 2>/dev/null)
    case $ec in *[!a-z_]*|'') ec="unparseable";; esac
    [ "${#ec}" -le 64 ] || ec="unparseable"
    echo "error_code: $ec"
  fi
}

read -rs -p "Publishable key (hidden): " KEY; echo
read -rs -p "Access token (hidden): " TOK; echo
export SUPABASE_URL=${SUPABASE_URL:?set SUPABASE_URL (not secret) first}

echo "== 1. correct key + correct token";  probe "$KEY" "$TOK"
echo "== 2. WRONG key (mangled copy) + correct token";  probe "${KEY}Z" "$TOK"
echo "== 3. correct key + INVALID token (mangled copy)"; probe "$KEY" "${TOK%?}Z"
echo "== 4. correct key + token without a Bearer value";  probe "$KEY" "x"
unset KEY TOK
```

### PowerShell

```powershell
Set-PSReadLineOption -HistorySaveStyle SaveNothing
function Get-JwtSub([string]$jwt) {
  try {
    $p = $jwt.Split('.')[1].Replace('-','+').Replace('_','/')
    $p += '=' * ((4 - $p.Length % 4) % 4)          # pad to a multiple of 4
    return ([System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($p)) | ConvertFrom-Json).sub
  } catch { return $null }
}
function Invoke-Probe([string]$key, [string]$tok) {
  $sub = Get-JwtSub $tok
  try {
    $r = Invoke-RestMethod -Method Get -Uri "$($env:SUPABASE_URL.TrimEnd('/'))/auth/v1/user" `
          -MaximumRedirection 0 -TimeoutSec 5 -Headers @{ Authorization = "Bearer $tok"; apikey = $key }
    $has = { param($n) $null -ne $r.PSObject.Properties[$n] -and $null -ne $r.$n }
    "HTTP status: 200"
    [pscustomobject]@{
      id_matches_sub = ($r.id -eq $sub); email_present = (& $has 'email')
      email_confirmed_at = (& $has 'email_confirmed_at'); is_anonymous = $r.is_anonymous
      banned_until_present = (& $has 'banned_until'); deleted_at_present = (& $has 'deleted_at')
      new_email_present = (& $has 'new_email')
    } | Format-List
  } catch {
    "HTTP status: " + [int]$_.Exception.Response.StatusCode
    $body = $_.ErrorDetails.Message                  # PowerShell 7; empty on Windows PowerShell 5.1
    if (-not $body) {
      try { $s = $_.Exception.Response.GetResponseStream(); $body = (New-Object IO.StreamReader($s)).ReadToEnd() } catch {}
    }
    $ec = try { ($body | ConvertFrom-Json).error_code } catch { $null }
    if ($ec -isnot [string] -or $ec -notmatch '^[a-z_]{1,64}$') { $ec = 'none/unparseable' }
    "error_code: $ec"
  }
}
$key = [System.Net.NetworkCredential]::new('', (Read-Host "Publishable key (hidden)" -AsSecureString)).Password
$tok = [System.Net.NetworkCredential]::new('', (Read-Host "Access token (hidden)" -AsSecureString)).Password
"== 1. correct key + correct token";  Invoke-Probe $key $tok
"== 2. WRONG key (mangled copy)";     Invoke-Probe ($key + 'Z') $tok
"== 3. INVALID token (mangled copy)"; Invoke-Probe $key ($tok.Substring(0, $tok.Length - 1) + 'Z')
$key = $null; $tok = $null
```

Expected for a confirmed, normal user in step 1: HTTP 200, `id_matches_sub=True`, email present,
`email_confirmed_at` present, `is_anonymous=False`, no `banned_until`, no `deleted_at`.

Then repeat step 1 with: an unconfirmed user (with Confirm email ON such a user normally cannot get a session;
also try a pending email change and check `new_email_present`), an anonymous user if anonymous sign-ins are
temporarily enabled (expect `is_anonymous=True`), a banned user (expect 403 `user_banned`), and an
expired token (expect 403 `bad_jwt` per the source; a mangled copy in step 3 also exercises this).

### Results table (fill in; leave the "expected" column as the hypothesis to confirm)

| Probe | Expected (hypothesis) | Observed HTTP status | Observed `error_code` | Matches mapping? |
|---|---|---|---|---|
| Correct key + valid token | 200 | | n/a | |
| Wrong/mangled publishable key | 401 or 403, probably no GoTrue session code (unverified) | | | |
| Missing `apikey` header (optional, edit the probe) | 401 (unverified) | | | |
| Valid key + mangled/invalid token | 403 `bad_jwt` | | | |
| Valid key + expired token | 403 `bad_jwt` | | | |
| Token of a deleted user (optional) | 403 `user_not_found` | | | |
| Banned user | 403 `user_banned` | | | |
| Publishable key sent only in `Authorization` (do not do this in production; just to observe) | unverified | | | |

Decision rule when you fill it in: if a wrong-key probe returns one of `bad_jwt`, `session_not_found`,
`session_expired`, `user_not_found` with status 403, the backend would wrongly classify a bad key as an invalid
session (UNAUTHENTICATED). In that case stop and report it: the mapping needs another discriminator. If the
wrong-key probe returns anything else, the backend's AMBIGUOUS_AUTH handling (503, logged at ERROR) is correct.
Also record whether the endpoint works without the `apikey` header and whether `sb_publishable_*` is accepted
there.
