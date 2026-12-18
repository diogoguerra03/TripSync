# Cloudflare Turnstile (CAPTCHA) for authentication

Status (2026-12-18): **implemented in the web app, off by default in the repository.** The owner has since activated it in
production by hand (Cloudflare widget, Vercel Production variables, Supabase CAPTCHA; Cloudflare showed 8 challenges issued, 8 solved
and 100% token validation). Rejection of a missing or invalid token has not yet been verified against the real service. Previews and
local clients that point at the production Supabase project now fail to authenticate unless they have a compatible setup
(section 2, and [CI-CD.md](CI-CD.md) section 8). Native (Android/iOS) is **not supported yet** and is a blocker for turning CAPTCHA on
for the whole project (section 8).

## 1. How it works

Supabase Auth verifies the CAPTCHA token **server-side** when "Enable CAPTCHA protection" is on. The app only obtains a
token from Cloudflare and passes it as the documented `captchaToken` option. There is no TripSync endpoint for it and the
backend never sees the token. The Turnstile **secret key lives only in the Supabase dashboard** (Authentication >
Attack Protection). It must never be put in a frontend or backend variable, Vercel, Northflank, the repository, tests,
logs, documentation or screenshots. The build guards (`check-public-env.mjs`, `scan-export.mjs`) refuse a secret-shaped
value.

Files (all under `frontend/src/lib/turnstile/`):

| File                         | Role                                                                                               |
| ---------------------------- | -------------------------------------------------------------------------------------------------- |
| `config.ts`                  | reads the two public flags; modes `off`, `on`, `misconfigured` (fails closed)                      |
| `script.ts`                  | loads `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit` once, with a timeout |
| `TurnstileChallenge.web.tsx` | renders one widget; resets on request; removes it on unmount                                       |
| `TurnstileChallenge.tsx`     | native: reports `unsupported` and renders nothing (never silently bypasses)                        |
| `useCaptcha.tsx`             | `{ widget, take(), refresh(), required }`: token held only in a ref, handed out once               |
| `useScreenFocused.ts`        | a covered screen (Expo Router keeps Login mounted under Register) gives up its challenge           |

## 2. Activation safety

The site key alone never turns anything on. Two public, build-time variables (`EXPO_PUBLIC_*` is embedded when the app is
built, so changing them needs a new build/deploy):

| Variable                         | Meaning                                                                           |
| -------------------------------- | --------------------------------------------------------------------------------- |
| `EXPO_PUBLIC_TURNSTILE_ENABLED`  | `true` turns the challenge on. Anything else or unset: off (today's behaviour).   |
| `EXPO_PUBLIC_TURNSTILE_SITE_KEY` | public site key; required when enabled. Not committed anywhere in the repository. |

Enabled with a missing, malformed or secret-shaped key is **misconfigured**: the forms show an explicit error and refuse
to submit (they never skip the check). `check-public-env.mjs` fails the build in the same cases and, on
`VERCEL_ENV=production`, also refuses Cloudflare's dummy keys. It prints "Turnstile challenge: ON/OFF in this build".

| Environment                   | Flag                                                   | Site key                                                | Supabase CAPTCHA   |
| ----------------------------- | ------------------------------------------------------ | ------------------------------------------------------- | ------------------ |
| Local development             | unset/off                                              | optional dummy key `1x00000000000000000000AA` to try it | off                |
| Automated tests               | mocked                                                 | none                                                    | n/a                |
| Vercel Preview                | **off** (default), or on with dummy keys on both sides | see below                                               | see below          |
| Production, before activation | off                                                    | -                                                       | off                |
| Production, after activation  | `true`                                                 | real site key                                           | on (+ real secret) |

**Preview strategy.** Previews share the production Supabase project today. Once CAPTCHA is on in Supabase, a Preview
build without a token is rejected (`captcha_failed`). Choose one: (a) point Previews at a separate Supabase project that
has CAPTCHA off, with the flag off; or (b) a separate Supabase project with CAPTCHA on using Cloudflare's **dummy secret**
`1x0000000000000000000000000000000AA`, and Previews built with the dummy site key. Never share the production
secret with a Preview.

## 3. Coverage matrix

Supabase's documentation lists sign-in, sign-up and password reset as the CAPTCHA-protected operations; it does not list
per-endpoint behaviour for the others, so the others are not given a token (an unneeded token would be wasted, and a
token must never be spent twice).

| Operation                                                                            | File                                          | Token sent                 | Platform                 | Implemented           | Verified                                                        |
| ------------------------------------------------------------------------------------ | --------------------------------------------- | -------------------------- | ------------------------ | --------------------- | --------------------------------------------------------------- |
| Email sign-in (`signInWithPassword`)                                                 | `LoginScreen`, `AuthProvider.signIn`          | yes                        | web                      | yes                   | unit + browser (fake and Cloudflare dummy key)                  |
| Sign-up (`signUp`)                                                                   | `RegisterScreen`, `AuthProvider.signUp`       | yes                        | web                      | yes                   | unit + browser (fake)                                           |
| Password recovery (`resetPasswordForEmail`)                                          | `ForgotPasswordScreen`, `passwordRecovery.ts` | yes                        | web (screen is web-only) | yes                   | unit + browser (fake)                                           |
| Change password: current-password check (`signInWithPassword` on a throwaway client) | `changePassword.ts`                           | yes                        | web                      | yes                   | unit + browser (fake)                                           |
| Change password: `updateUser` / `reauthenticate` / confirmation code                 | `changePassword.ts`                           | no (authenticated session) | web                      | by design             | unit + browser: code step makes no sign-in and carries no token |
| Resend signup confirmation                                                           | none exists in the app                        | n/a                        | -                        | n/a                   | n/a                                                             |
| Google OAuth, `/auth/callback`, invitation flows                                     | unchanged                                     | no                         | web                      | untouched             | existing suites                                                 |
| Session refresh, sign-out                                                            | unchanged                                     | no                         | all                      | untouched             | existing suites                                                 |
| Native sign-in/sign-up                                                               | -                                             | -                          | Android/iOS              | **no** (fails closed) | not verified                                                    |

Google sign-in is deliberately not challenged. If Supabase ever reports `captcha_failed` for it, document and revisit.

## 4. Token lifecycle

- A token is single use and valid for about 300 s. It is stored only in a React ref: never in state storage,
  localStorage, AsyncStorage, cookies or logs.
- `take()` hands the token out once and clears it before the request is built. After every request that used one (success
  or failure) the form calls `refresh()` and the widget resets.
- No token yet: "The security check is still running. Try again in a moment." (nothing consumed). Expired: the widget
  restarts itself. `captcha_failed` from Supabase: "The security check expired or was not accepted. Please try again." and
  a new challenge. A blocked or slow script, or a challenge error: a banner with a "Try again" button (no automatic
  retry loop; the loader removes its failed script tag so a retry starts clean).
- Unmounting removes the widget; a late script load after unmount draws nothing. Double submits are stopped by the form's
  busy state; the second attempt would find no token anyway.

## 5. Local development and tests

Cloudflare's official dummy keys work on any domain, including localhost:

| Site key                   | Behaviour                       |
| -------------------------- | ------------------------------- |
| `1x00000000000000000000AA` | always passes (visible)         |
| `2x00000000000000000000AB` | always fails                    |
| `1x00000000000000000000BB` | passes (invisible)              |
| `2x00000000000000000000BB` | fails (invisible)               |
| `3x00000000000000000000FF` | forces an interactive challenge |

Secrets (for a **non-production** Supabase project only): `1x0000000000000000000000000000000AA` passes,
`2x0000000000000000000000000000000AA` fails, `3x0000000000000000000000000000000AA` reports a spent token.

Unit tests mock the script and the SDK. Browser QA used a local stand-in for Cloudflare plus a fake Supabase that enforces
single-use tokens, and one run against Cloudflare's real script with the dummy key (a dummy token was issued).

## 6. Production activation plan (owner, not done)

Prerequisites: all blockers in section 10 understood; a Preview strategy chosen (section 2).

1. Cloudflare dashboard > Turnstile > Add widget. Hostnames: the production frontend origin only. Widget mode: Managed
   (the app uses `interaction-only` appearance). Copy the site key and the secret key.
2. Vercel > frontend project > Settings > Environment Variables, **Production only**: `EXPO_PUBLIC_TURNSTILE_SITE_KEY`
   = the site key and `EXPO_PUBLIC_TURNSTILE_ENABLED=true`. Redeploy (they are embedded at build time).
3. Verify the deployed site still signs in (Supabase ignores tokens while its CAPTCHA is off) and that the widget loads.
4. Supabase dashboard > Authentication > Attack Protection > Enable CAPTCHA protection > provider Cloudflare Turnstile >
   paste the **secret key** > Save. The secret goes nowhere else.
5. Verify: sign-in, sign-up, password reset, Change password (web). Confirm Google sign-in and invitation links still work.

This order matters: frontend first, Supabase second. Doing it the other way round locks everyone out until the deploy.

## 7. Rollback

1. Supabase > Attack Protection > disable CAPTCHA (immediate; tokens are then ignored).
2. Set `EXPO_PUBLIC_TURNSTILE_ENABLED=false` (or delete it) in Vercel and redeploy.
3. The widget key can stay in Cloudflare. Rotate the secret in Cloudflare and Supabase if it was ever exposed.

## 8. Native (Android/iOS): not supported

Turnstile has no native widget. The documented approach is a WebView that loads a page served from a hostname registered
in the widget and returns the token to React Native. `react-native-webview` is not installed, the project has no native
builds (no `ios/`, `android/`, `eas.json`), and an unverifiable implementation would be unsafe, so native currently shows
"The security check is not available in this version of the app yet." and refuses to submit. No `localhost` or
`about:` origin tricks, and browser testing is not native verification.

**Blocker for project-wide activation:** with Supabase CAPTCHA on, native email sign-in/sign-up cannot work (Google sign-in
is unaffected). Either build and verify the WebView on a device (page hosted at a registered origin, message bridge,
`originWhitelist` limited to `https://challenges.cloudflare.com` and that page, token never persisted), or keep CAPTCHA off
until then.

## 9. Content Security Policy

`frontend/vercel.json` sets no CSP today and none was added. A narrow one would need at least
`script-src 'self' https://challenges.cloudflare.com` and `frame-src https://challenges.cloudflare.com`, plus the existing
needs of the Expo web bundle (inline styles, Supabase/API `connect-src`, map tiles, fonts). It should be introduced with
its own browser test, not together with this feature.

## 10. Remaining blockers (unchanged by this work)

Aiven V20 verification; the first GitHub Actions run and the amd64 image ([CI-CD.md](CI-CD.md));
live email delivery; real-device Change password; the Supabase "Require current password when updating password" setting
must stay **disabled** until its interaction with password recovery is verified on a non-production Supabase project; native
CAPTCHA (section 8); Phase 13 acceptance; human-relevance acceptance.

## 11. Manual checklist (after activation)

- [ ] Widget loads on `/login`, `/register`, `/forgot-password` and in Profile > Change password (no layout shift, no overflow at 320 px).
- [ ] Wrong password shows the normal message and the next attempt works without reloading.
- [ ] Sign-up, reset email and Change password succeed; the confirmation-code step needs no challenge.
- [ ] A content blocker on the page shows the "could not be loaded" message with Try again.
- [ ] Google sign-in and an invitation link still work.
- [ ] No token, secret key or site-key-shaped secret appears in the export (`scan-export.mjs` passes).
