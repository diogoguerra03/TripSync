# TripSync development history and feature reference (historical)

> **Historical document. Not a deployment guide and not current.** This is the project's original README, kept for its
> per-phase behaviour notes, API details and local measurements, written while the application was being built. It
> predates the first cloud deployment: statements such as "nothing is deployed", "no CI", the Oracle/VPS plans and the
> "Production deployment (Phase 13.2)" section describe the project as it was at that time and may be wrong today.
>
> For the current system use the [README](../README.md), [ARCHITECTURE.md](ARCHITECTURE.md) and
> [DEPLOYMENT.md](DEPLOYMENT.md). The detailed development record is [PLAN.md](../PLAN.md) (Portuguese). Test counts
> below are historical results from the phase they were recorded in.

---

# TripSync

Collaborative group trip planning for Android, iOS and Web. See [PLAN.md](../PLAN.md) for the full
product plan and roadmap (written in Portuguese).

> Status: in development. Accounts (Supabase authentication), trips, usernames, trip collaboration and the itinerary
> work end to end between the app and the API. Phase 5, including the design system refinement (5.10), is closed, with
> manual validation on the web. Phase 6 (maps and places) has started: the API can store an optional location per
> activity, the activity form can search for places and pin them, the web itinerary shows them on a map beside the list,
> and a trip can have an Unsplash cover photo. Phase 7 (expenses) has its backend and web screens for expenses,
> balances, currency, an optional trip budget, spending statistics and recording payments made elsewhere; it is closed
> for development, with public-release blockers open (PLAN.md section 15). Phase 8 (shared checklists) is closed for
> development (no manual, native or screen-reader validation). Phase 9 (bookings) is closed for development, with
> public-release blockers open (see "Bookings" below and PLAN.md section 15). Phase 10 (real-time collaboration) shows
> other members' changes live (see "Real-time events" below); it is closed for development (10.4 approved), with
> native, reverse-proxy and hosted validation outstanding and public-release blockers open (PLAN.md section 15). Drag and drop
> and real invitation email delivery are not implemented. Android and
> iOS have not been validated on devices, there is no CI, and nothing is deployed to production (Phase 13.2 added a
> deployment configuration, awaiting approval: see "Production deployment").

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
- Node.js 20+ and [pnpm](https://pnpm.io/installation) 10 (`corepack enable` works)
- A [Supabase](https://supabase.com) project (authentication): its URL and publishable key
- Optional: Android Studio emulator / Xcode simulator / Expo Go on a phone

## Run locally

```bash
# 1. Configure environment
cp .env.example .env                         # then set POSTGRES_PASSWORD, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY
cp frontend/.env.example frontend/.env       # then set EXPO_PUBLIC_SUPABASE_URL, EXPO_PUBLIC_SUPABASE_ANON_KEY

# 2. Database
docker compose up -d db

# 3. Backend (http://localhost:8080)
cd backend && ./mvnw spring-boot:run         # Windows: mvnw.cmd spring-boot:run

# 4. Frontend (new terminal)
cd frontend && pnpm install && pnpm web        # or: pnpm start, pnpm android, pnpm ios
```

Check it works: `curl http://localhost:8080/api/v1/health` returns `{"status":"UP"}`. The app shows nothing about
the connection while the API answers; if it does not, a notice says so, with "Try again" (under the top bar on wide
screens, just above the floating bar on phones), and "Connection restored" appears when it is back. Development builds
(`pnpm web`) also show a small `API: online` readout in the top bar, for diagnostics.
`http://localhost:8080/actuator/health` also reports database status.

On a physical device or Android emulator, `localhost` is not your computer: set
`EXPO_PUBLIC_API_URL` in `frontend/.env` to your LAN IP (or `http://10.0.2.2:8080` on the Android
emulator) and add the origin to `CORS_ALLOWED_ORIGINS` if needed (web only).

## Google sign-in

Web only. "Continue with Google" on Sign in and Create account is one flow (Supabase OAuth with PKCE): a new Google
user gets an account and then the usual username setup. **Google sign-in has been confirmed to work manually** with a
real account. The other live scenarios below (cancelling, an expired attempt, linking to a password account, a
production origin, Firefox, Safari) have not been verified; the automated checks use fakes.

### URLs to configure

The app asks Supabase to return to `<origin of the page>/auth/callback`, exactly, with no query string.

| Where | Setting | Value |
| ----- | ------- | ----- |
| Supabase, Authentication, URL Configuration | Redirect URLs | `http://localhost:8081/auth/callback`, and `https://<your domain>/auth/callback` in production |
| Supabase, Authentication, URL Configuration | Site URL | `http://localhost:8081` for development; the production origin in production |
| Google Cloud, OAuth client (Web) | Authorized redirect URIs | `https://<project-ref>.supabase.co/auth/v1/callback` (copy it from Supabase's Google provider page) |
| Google Cloud, OAuth client (Web) | Authorized JavaScript origins | `http://localhost:8081` and the production origin |

Another port or host is another origin: if Expo starts on 8082, or you open `127.0.0.1`, add that callback too.
Google sign-in needs a secure context (https or `localhost`): on `http://<LAN IP>` the button is not shown. The
Google client ID and secret are set only in the Supabase dashboard; the frontend has no new variable. Only the basic
scopes (`openid`, email, profile) are requested.

### Behaviour

- `/auth/callback` exchanges the code once, removes it from the address and then leaves for `/`. Cancelling at
  Google, an expired or already used code and other failures show a message and "Back to sign in". A session that
  already exists is never replaced by a code.
- A sign-in has to finish in the browser that started it (the PKCE verifier stays there). The button is hidden when
  `localStorage` cannot be written.
- One attempt at a time per browser: the library keeps one current verifier, so starting Google in a second tab, or
  signing up by email while Google is open, makes the earlier attempt end as "expired". Starting again works.
- Expected, not yet observed: if Supabase cannot match the attempt (very long wait at Google) or the callback is not
  in Redirect URLs, it returns to the Site URL instead. The app ignores that address, so the user sees Sign in with no
  message.
- Google's own tokens are not written to storage and no Google API is called.
- **Same email as a password account:** Supabase links the Google identity to the existing user when the email is
  confirmed, keeping the same user ID, so trips and profile stay. If the password account was never confirmed,
  Supabase removes that unconfirmed identity instead. TripSync does no matching by email itself
  ([Supabase identity linking](https://supabase.com/docs/guides/auth/auth-identity-linking)). Not yet observed on
  this project.
- Email sign-up now also uses PKCE in the browser: the confirmation link returns with a `code` the app ignores, and
  the user signs in as before.
- Password recovery (below) is separate and does not change this flow.

### Native (not implemented)

The button is hidden on Android and iOS. Supporting them needs: a system browser session (`expo-web-browser`, a new
dependency), `tripsync://auth/callback` in Supabase's Redirect URLs and a handler for it, WebCrypto SHA-256 for PKCE
(React Native has no `crypto.subtle`), and a development build. An iOS release offering Google sign-in also has to
meet App Store guideline 4.8 (an equivalent privacy-focused login, such as Sign in with Apple).

## Password recovery

Web only, on a secure context (https or `localhost`). "Forgot password?" on Sign in opens `/forgot-password`; the email
link returns to `/reset-password`, where the new password is typed twice (the same rules as registration). It follows
Supabase's PKCE recovery flow. **It has never been run against a real Supabase project or sent a real email**; the
automated checks use fakes.

### What to configure (nothing was changed in any dashboard)

| Where | Setting | Value |
| ----- | ------- | ----- |
| Supabase, Authentication, URL Configuration | Redirect URLs | `http://localhost:8081/reset-password`, and `https://<your domain>/reset-password` in production (as well as the `/auth/callback` entries above) |
| Supabase, Authentication, URL Configuration | Site URL | the app's origin, as for Google |
| Supabase, Authentication, Email Templates, Reset password | Link | keep `{{ .ConfirmationURL }}` (the default) |
| Supabase, Authentication, SMTP | Custom SMTP | needed before anyone outside the project team can recover a password |

- If the address is not in Redirect URLs, Supabase returns to the Site URL instead, and the app does not treat that as
  a recovery.
- A template built from `{{ .SiteURL }}` or `{{ .TokenHash }}` does not work with this screen.
- Per Supabase's documentation: email security scanners that open links (such as Microsoft Safe Links) can use up the
  link before the person does, and link tracking in a mail service can break it.
- Per Supabase's documentation: the built-in mail service sends only to the project team's addresses, a couple per
  hour. Custom SMTP starts with its own low hourly limit, to be raised as needed. One address can ask once a minute.
- If the project requires the current password or a reauthentication to change a password, the update can be refused.
  Check this on the live project.

### Behaviour

- The answer to a request is the same whether or not the address has an account.
- **Open the newest email, in the browser that asked for it.** The PKCE verifier stays in that browser, and there is
  one pending recovery per browser. The code is valid for a few minutes after the link is opened, and only once.
- A recovery session is kept apart from the app's own session, only in memory. It cannot open trips, and reloading or
  leaving the page ends it: request a new link.
- A link opened while someone is signed in does nothing until they choose "Sign out and continue".
- After a confirmed change the app asks Supabase to sign out **every session of that account** (global sign-out: all
  devices and browsers, whether signed in with a password or Google), and the person signs in with the new password.
- **Access tokens already issued stay valid until they expire** (Supabase's JWT expiry, one hour by default). The
  backend checks a token's signature, expiry, issuer and audience, and does not ask Supabase whether its session
  still exists. Global sign-out stops sessions from being renewed; it does not cut off an open device at once.
- If the sign-out is not confirmed, the screen says so. After a lost connection, a timeout, a server error or a rate
  limit it offers to try again while the page stays open; after a refusal, request a new link and choose another
  password. Leaving, reloading or closing the page also gives up the retry.
- Cancelling, a refused password change and a change with no clear answer sign out nothing else.
- The code is removed from the address and history entry. Passwords, codes and links are not logged by the app.

### Limits

- `over_email_send_rate_limit` is answered like a success, so that it reveals nothing about the address. If it means
  the project's email quota is used up, no email arrives although the screen says one may.
- A server error while sending is shown as an error; it could in theory differ between known and unknown addresses.
  Anyone can also call Supabase directly, where the app's wording gives no protection.
- If a second request fails without a clear answer (network, server error), the app keeps the earlier request's
  verifier. Should that second email have been sent after all, its link will not work: request another.
- Each request is cut off after 15 seconds. A password change can need more than one (a token refresh first), so the
  screen waits for its real outcome, up to about a minute on a very bad connection, with Cancel inactive meanwhile.
  If that refresh fails, the screen calls the change unconfirmed although nothing was sent. Two requests overlapping (two tabs, or leaving the screen and asking again
  while one is pending) can still leave the wrong verifier behind, and so can closing the page while a recovery is
  still being signed out after another link was asked for: request another email.
- Closing or reloading the page after the password changed but before the sign-out finished leaves the other sessions
  signed in, with no message.
- Native is not implemented (the link is hidden), for the same reasons as Google sign-in.

## What works today

- **Accounts:** registration and sign-in through Supabase, with email and password or, on the web, Google (see
  "Google sign-in" above); the API accepts Supabase JWTs. On the web, a forgotten password can be reset by email (see
  "Password recovery" above; not yet tried live).
- **Usernames:** the app asks a signed-in user to choose one before showing anything else, and the profile can
  change it (30-day wait between changes). This gate is in the **frontend**: the API does not reject every request
  from a user without a username.
- **Trips:** My Trips (Upcoming and Past), create, view, edit and delete.
- **Trip workspace:** a trip's page has three sections, **Overview**, **Itinerary** and **Members**, kept in the
  address (`/trips/{id}`, `?section=itinerary&day=YYYY-MM-DD`, `?section=members`). The Overview summarises the trip
  and links to the other two. Whole-trip actions are in a menu in the header: edit and delete for the owner, leave
  for a member.
- **Collaboration:** the Members section lists members and, for the owner, invitations (Pending or All); actions on a
  member or an invitation are in its row's menu. The invitee can preview, accept or decline an invitation in the app.
- **Invitations by email or username:** a username is resolved once, to the immutable user ID the invitation is
  bound to. It is a mutable public identifier; authorization uses the user ID (or, for email invitations, the
  Supabase-verified email), never the username. There is no username search or autocomplete.
- **No invitation email is sent.** Email invitations can be resent (the send is only recorded); user-bound
  invitations cannot.
- **Itinerary:** any member can add, edit, delete and mark
  activities as planned, completed or cancelled, scheduled on a day (local time of the destination, never converted
  between time zones) or left unscheduled. Activities left outside the trip dates are listed apart. If someone else
  changed an activity meanwhile, the app reloads it and keeps what you typed for review. From a card's menu you can
  move an activity to another day, schedule or unschedule it, and move untimed or unscheduled ones up and down
  (timed ones stay in time order). There is no drag and drop.
- **Activity location (API only):** `POST` and `PATCH` of an activity accept an optional `place`
  (`latitude`, `longitude`, `source: "GEOAPIFY"`, optional `placeId` and `attribution`), and every activity returns
  `place` or `null`. In a `PATCH`, leaving `place` out keeps it, `null` removes it and an object replaces it whole.
  Changing the address without sending `place` removes it; renaming the location keeps it. The values are what the
  client sent; nothing checks them with a provider.
- **Place search (API only):** `POST /api/v1/trips/{tripId}/places/search` with `{"query": "...", "language": "en"}`
  (query 3 to 100 characters) returns at most five `items` (`name`, `address`, `category`, `resultType`, `city`,
  `country`, `place`) and the `attribution` links that must be shown with them. Any member of the trip may search.
  Errors: `400`, `401`, `404`, `429 place_search_throttled`, `503 place_search_busy`,
  `503 place_search_quota_exhausted`, `503 place_search_unavailable`. Manual locations never depend on it.
- **Activity form:** What, Where, When, then the rest: activity details, location, schedule, additional details.
- **Place search in the app:** adding or editing an activity, you can search for a place and choose one; it fills the
  location name, address and map location. Typing them by hand still works, with or without search. Renaming keeps the
  map location, changing the address removes it (the form says so first). If someone else changed the location while
  you were editing, you choose whose to keep. Search results are kept in memory only. Geoapify and OpenStreetMap (and
  GeoNames where it applies) are credited with the results and with saved locations.
- **Itinerary workspace:** on wide web screens the itinerary and the map sit side by side; on narrow ones a
  "List" / "Map" switch (`view=map` in the address). The map shows the selected day or the whole trip, numbered in
  itinerary order; cancelled activities are left out. "Show on map" on a card and a press on a marker select the same
  activity. Ctrl + wheel and two fingers move the map; the wheel and one finger scroll the page. Native apps show the
  list only.
- **Days:** a strip that scrolls sideways (scrolling chooses nothing), the month with a calendar button above it, and
  arrows on wide screens.
- **Checklists:** a trip section with shared checklists, templates, assignment and ordering (see "Checklists" below).
- **Navigation (UX.5):** from 768px wide, a 56px top bar (TripSync, My Trips, Profile with avatar) and, in a trip,
  all six sections as tabs with a sliding underline. On phones, a floating bar (My Trips, Profile; labels always shown,
  one sliding indicator); inside a trip it is replaced by the trip's own bar (Overview, Itinerary, Bookings, Expenses,
  More), where More opens a sheet with Checklists and Members. With large text Expenses moves into More rather than
  cutting labels. The back arrow in the trip's compact header returns to My Trips.
- **Page widths (UX.5.1, final in UX.6.1):** every page is a centred column: My Trips at up to 1120px, Profile at
  600px. A trip is one centred workspace of up to 1440px: its header, tabs and the itinerary share its edges in every
  section, while the other sections keep 1120px content centred inside it. Below
  its summary, the Overview links to Itinerary, Bookings, Expenses, Checklists and Members (as the tabs do: the
  address changes in place, so Back still leaves the trip); no counts, nothing extra is loaded.
- **Bookings (UX.7):** two compact menu buttons, **Category** and **Status**, with counts that follow the other filter;
  a category with no booking is not offered; **Clear** resets both and the header says "2 of 10 bookings". No filters
  for a single booking. A card shows what (title, status, category · provider), then when, after the day's heading:
  "22:30 → 17:45 +1 day" for a journey, "Check-in 15:00 · Check-out Thu 14 Jan, 11:00" for a stay, with the time zones
  said once by city ("Lisbon time → Tokyo time"); the exact stored local times are never converted. Screen readers get
  the full dates and IANA zones. The confirmation reference (selectable, with Copy), the link, linked records and a
  **Details** disclosure (full zones, address, notes) sit in the footer. One column; from 640px the card is laid out
  across.
- **UX.8 polish:** the expense summary shows its four figures in one row on wide screens (2 × 2 on phones); a trip of
  only the viewer's own money drops "Paid by" and "Your share" from each row. From 1024px the live-updates notice is a
  compact status in the trip's header row (arriving late, it moves nothing); narrower screens keep the banner. My Trips
  with no trips waits up to 1.5s for the invitations, so their card never pushes "No trips yet" down (trips are never
  held back). Phones draw a subtle 14px fade at the very bottom edge, under the floating bar (nothing above it). A single checklist's header and progress share its
  720px column. Toasts draw above the native More sheet. Map zoom buttons are 44px.
- **UX.8.1 (physical Android QA):** the floating bar's fade is now only a 14px strip under the bar, never over the
  page above it. On a phone the Profile "Save changes" button stretched into a screen-high rectangle: the button's drawn
  shape had `flexGrow: 1` inside a column, which native layout (Yoga) turns into growing in height while the web does
  not. The `flexGrow` is gone (height is the 44px minimum plus the label), for every button variant and state.
  The user tested the corrected build on a physical Android device (Expo Go) and reported a significant improvement; not
  every manual QA scenario was individually verified. UX.7, UX.8 and UX.8.1 are **approved for development** and the UX
  phase is closed for development, **not for production**: broader Android QA, iOS, screen readers (TalkBack,
  VoiceOver), real map tiles and a production build and backend are still required. Phase 12.3C.1 (live Geoapify validation) has run; 12.3C.2 and Gemini validation await approval.

A member can leave a trip and the owner can remove a member; rejoining needs an invitation created afterwards. The
owner can transfer ownership to an existing member and then becomes a member; nobody is removed by a transfer, and a
trip always has exactly one owner. The owner cannot leave without transferring first. Known limitations and what is
deferred are listed in [PLAN.md](../PLAN.md), section 15 (by priority) and section 6 (by phase).

## Frontend conventions

- **Tokens** are in `frontend/src/theme`: colours (teal `primary`; `borderStrong` for input boundaries;
  `onPrimarySoft` for teal text on soft teal; `warning*` for amber, which is for genuine warnings only; `status*` pairs
  for neutral, brand and success chips), spacing, radii, the focus ring and the widths (form 600, compact 440,
  page 1120, workspace 1440). One breakpoint, 768px.
- **Badges and status** (`components/Badge`, `StatusChip`): tones `neutral | brand | success | warning`. A state that is
  the default (an upcoming trip, a plain member) is not drawn as a chip; Owner, Active, Past and the like are.
- **Motion** (`theme/motion.ts`, `useMotion`): one set of durations (instant 0, fast 120, normal 200, navigation 250,
  sheet 280 ms) and curves, also exposed to the web as CSS variables. Use React Native `Animated`; no animation
  library. With reduced motion (OS setting, or `prefers-reduced-motion` on the web) every duration is 0 and nothing
  translates or scales. Nothing animates on first render or hydration (`useMotionReady`). `Button` and `IconButton`
  scale to 0.97 while pressed; `size="compact"` draws them lighter but the touch target stays at least 44 × 44.
- **Navigation motion (UX.5, `components/navigation`):** indicators glide (`useGlide`, transforms only, placed at once
  on first render and on resize); entering a trip slides it in from the right and leaving runs the other way
  (`tabTransition`, 250 ms; the transition is always configured and only its duration drops to 0 before the first frame
  and with reduced motion, so screens are never remounted); a newly shown section fades in from its side (12px);
  the More sheet (`BottomSheet`) rises in 280 ms and leaves in 200 ms, traps focus, closes on Escape, backdrop and
  Android Back, and has no drag handle (no drag to dismiss). Floating bars float over pages; `Screen` keeps their height
  free at the bottom (`useNavInset`).
- **Adaptive content (UX.3):** a trip whose money is only the viewer's own (one participant, no payment, no former
  member, every expense paid and shared by the viewer; `features/expenses/solo.ts`) shows the total once, without the
  balance, "You paid", "Your share" or the Balances tab. Any other trip, and the address `?tab=balances`, shows the full
  view. A single checklist is one readable column and shows its progress once (in the header). A day with only cancelled
  activities says so and counts them apart ("0 activities · 1 cancelled"), without route tools.
- **My Trips and Overview (UX.4):** My Trips groups trips as Active now, Upcoming and Past trips (a group with no
  trips is not drawn; no status badge repeats the heading; pending invitations stay above the groups). A card has a 2:1
  cover: the chosen photograph with its Unsplash credit, else a soft deterministic tone (`features/trips/coverTones.ts`:
  teal, blue-grey, sage) with a quiet route drawing (`CoverPlaceholder`); no initials, no external image requests. Its
  title takes up to two lines (the full title is in the accessible name), rows share one height, and a quiet line says
  where the trip stands ("Day 3 of 8", "Starts in 12 days", derived from calendar dates) and how many travel (only when
  the list says and there is more than one). The Overview is one compact card: a shorter cover with the owner's Change /
  Add cover pill inside it, dates with duration, travellers when known, and the description with its Edit / Add link. It
  shows no destination (the page subtitle has it) and no activity, booking or spending counters (Overview loads none
  of that data and an unloaded value must never read as zero). UX.5.1 added compact section links below the card.
- **Invitations:** nothing is emailed yet (`features/members/delivery.ts`, `EMAIL_DELIVERY_AVAILABLE = false`), so
  Resend is hidden; the code, the messages and the server route stay. An invitation appears in the invitee's TripSync
  inbox (Pending invitations on My Trips); an email invitation only for an account with that verified email.
- **Brand:** one mark, `components/BrandMark` (the compass), on the sign-in screens and in the top bar.
- **Buttons** (`components/Button`): one primary per context, secondary for the rest and for "Try again", `ghost` for
  low emphasis, `danger` in destructive confirmations, `IconButton` for icon-only actions.
- **Forms** end in `FormActions`: Cancel then the primary action side by side; primary on top when stacked.
- **Shared blocks:** `SectionHeader`, `Card` (`padding`), `Banner` (`action`), `LoadError`, `EmptyState` (`compact`
  inside cards).

## Roadmap

TripSync takes Wanderlog as a product and UX benchmark, not something to clone: a visual identity of its own, mobile-first
and responsive, minimalist, and built for planning together, especially with friends. The **web** feature set of Phase 6
is implemented (location storage, place search, the web map, the itinerary workspace, trip cover photos and, awaiting
approval, the final integration and QA of 6.8). Native maps are deferred, place photos are not built, and none of this
means the app is ready for public release. Phase 11 has its
routing backend; later phases are **proposed and not implemented**:

| Phase | Theme                     |
| ----- | ------------------------- |
| 6     | Maps and places           |
| 7     | Expenses and budget       |
| 8     | Collaborative checklists  |
| 9     | Bookings and reservations |
| 10    | Real-time collaboration   |
| 11    | Routing and public transport (11.3 UI awaiting approval)  |
| 12    | Smart travel planning (rule-based suggestions and itinerary ordering implemented through 12.5.2; 12.6 integration QA awaiting final approval; AI off; 11.5 routing QA and itinerary refinements implemented, awaiting final approval) |
| 13    | Production and launch (13.2 containers and deployment configuration awaiting approval; zero-cost Oracle Free Tier + Vercel + Supabase architecture) |

## Expenses (Phase 7)

Approved: one currency per trip (EUR, USD, GBP, CHF, SEK, NOK, DKK, PLN, CZK, CAD, AUD, BRL or JPY), fixed once any
expense exists (deleted ones included); one payer; equal or exact splits (no percentages yet); soft deletion; the
creator or the owner manages an expense; settlements are records of payments made elsewhere (TripSync moves no
money).

**Rules (7.2).** Money is an integer in the currency's minor unit (`amountMinor`, 1 to 99,999,999,999; JPY has no
decimals). People in the finances are **participants** with their own IDs, independent of trip membership: leaving
keeps the history, rejoining finds the same identity, and a participant grants no access. An equal split gives the
remainder, one unit each, in ascending participant ID order (as lower-case text); an exact split must add up.
Balance = paid − shares + settlements sent − received; it sums to zero. Suggested payments match the largest
debtor with the largest creditor: deterministic, not always the fewest transfers.

### In the app (7.4)

- A trip section **Expenses** (`?section=expenses`, `&tab=balances`, `&tab=statistics`): summary, list by date,
  details, balances and suggested payments (since 7.5, recording payments; since 7.6, budget and statistics).
- Dialogs: `/trips/{id}/expenses/new`, `/expenses/{expenseId}`, `/expenses/edit/{expenseId}`, `/currency`, `/budget`.
- Amounts are shown as `€224.58`, `£100.00`, `US$`, `CA$`, `A$`, `R$`, `¥1,500`, `100.00 zł` and `100.00 Kč`; CHF, SEK,
  NOK and DKK keep their code. ISO codes stay in settings, the summary and the amount field.
- Exact splits show name and amount on one line where there is room (stacked on very narrow screens), with the
  assigned total and what is left or too much below.
- Amounts are typed with a dot or comma and read into integers; nothing is rounded. A malformed answer is shown as
  unreadable, never as zero.
- Client keys come from `expo-crypto` random bytes. Unclear results: see "Uncertain creations" below.
- Summary, expenses and payments are cached together per account and trip, never written to disk.
- Long lists (expenses, balances, payment history) mount 40 rows per turn until all are shown; there is no
  pagination or virtualisation.

Seen in the real application by the project owner: the equal-split preview, saved expenses in the list, correct
summary values for those expenses, and correct balances and suggested payment. Everything else (exact-split saving,
conflicts, recovery of an uncertain submission, physical phones, native) has only automated tests and a headless
browser against a mock API.

### Uncertain creations (7.7B)

An expense or payment sent without a clear answer may or may not exist. "Not found" would only mean "not yet", so the
app settles it with the server instead.

**Routes** (any current member, about their own client keys only):

| Route | Body | Answers |
| --- | --- | --- |
| `POST /expenses/cancellations` | `{ "clientKey": "<uuid>" }` | 200 `{ "outcome", "id" }` |
| `POST /settlements/cancellations` | the same | the same |

`outcome` is `RECORDED` (it exists, `id`), `DELETED` (recorded, then deleted, `id`) or `CANCELLED` (not recorded and
never will be, `id: null`). Under the trip lock that creation takes; idempotent. A later `POST` with a cancelled key
is `409 creation_cancelled`; the replay of a recorded one is still answered first. Keys are per trip, account and kind.

**Capacity:** 500 cancellations per trip, account and kind (`409 cancellation_limit_reached`). **Public-release
blocker:** at the limit, a submission that was never recorded cannot be settled. A recorded or already cancelled one
is still answered, and in the form that has the request **Send again** may still record it. Otherwise it stays
unresolved and blocks new ones of its kind on that device; other waiting ones can still be checked. **Clearing the
app's or site's storage is not a remedy:** it forgets the key without stopping a delayed original, which could still be
recorded, possibly beside a replacement. No proportionate fix exists in 7.7B: removing or raising the limit leaves
storage unbounded or only moves it. A candidate for later is a per-account generation sent with each creation, so that
one stored number cancels every older key; it changes the creation contract.

**Database (V14):** `creation_cancellations` (trip, account, kind, key, time), kept until the trip is deleted. Insert
triggers on `expenses` and `settlements` refuse a cancelled key even from an instance that predates V14. The triggers
take no lock of their own: this relies on every writer taking the trip row lock first, as every released version does
(direct SQL that does not is not protected). It holds no
financial data; a future account deletion has to cover it.

**In the app:**

- Before sending, the device keeps only the client key and a time, per account, trip and kind: one `localStorage` entry
  per operation on the web, SecureStore on native. Never the request. If that fails, the form says that only memory
  has it.
- Without a reload the form offers **Send again**. If the server refuses a resend, the app cancels the key before
  giving it up, because the first request could still arrive.
- Only success, "deleted", "cancelled" or a refusal of a first send (400, 403, a coded 409) ends a submission. Rate
  limits, gateway errors, session trouble and lost access do not.
- After a reload (or in another tab) a notice offers **Check what happened**, saying that what is not recorded by then
  is permanently cancelled. Nothing is cancelled by itself. No new submission of that kind is sent until it is checked.
- Markers survive sign-out and are shown only to their account. They also survive leaving or losing a trip, and can be
  checked after rejoining. Deleting the trip does not remove them from the device.

**Limits:** cleared storage or another device cannot recover a submission, and neither makes it safe to enter again.
The app never has two requests with one key in flight; a proxy that resends a `POST` is not covered, so none may. Two tabs that submit in the same instant can
both pass the "one at a time" check; both are then tracked separately. Someone removed from a trip cannot settle.

### API (7.3)

All routes are under `/api/v1/trips/{tripId}`. The settlement routes are in their own part below. A missing trip, an outsider and a former member get the same
`404 "Trip not found."`. Bodies are at most 32 KiB. `participantId` is a financial identity; `userId` is an account.

| Route | Who | Answers |
| --- | --- | --- |
| `GET /finance` | member | 200 summary |
| `PUT /finance/settings` | owner | 200 summary; `409 settings_changed`, `409 currency_locked` |
| `POST /finance/participants/prepare` | member | 200 `{items}`; `409 participant_limit_reached` |
| `GET /expenses` | member | 200 `{items}`: live expenses, date then creation newest first, then ID; no pagination |
| `POST /expenses` | member | 201 + `Location`, or 200 for a replay |
| `PUT /expenses/{expenseId}` | owner or creator | 200 |
| `DELETE /expenses/{expenseId}` | owner or creator | 204 |

**Create** (`PUT` takes the same without `clientKey`, plus `version`):

```json
{ "clientKey": "<uuid>", "currency": "EUR", "description": "Taxi", "category": "TRANSPORT",
  "amountMinor": 10000, "date": "2027-05-02", "payerParticipantId": "<participant>", "splitMethod": "EQUAL",
  "shares": [{ "participantId": "<a>" }, { "participantId": "<b>" }], "notes": null }
```

- `category`: `ACCOMMODATION`, `TRANSPORT`, `FOOD_AND_DRINK`, `ACTIVITIES`, `SHOPPING`, `OTHER`. `description` 1–100,
  `notes` optional up to 500, `date` `yyyy-MM-dd` (may be outside the trip), 1–50 distinct shares.
- `splitMethod` `EQUAL`: shares carry no amounts. `EXACT`: each share has a positive `amountMinor` and they add up.
- Integers must be JSON integers: `100.0`, `1e2` and `"100"` are refused.

**Expense** (also each list item):

```json
{ "id": "…", "tripId": "…", "currency": "EUR", "description": "Taxi", "category": "TRANSPORT",
  "amountMinor": 10000, "date": "2027-05-02", "payerParticipantId": "…", "splitMethod": "EQUAL",
  "shares": [{ "participantId": "…", "amountMinor": 5000 }, { "participantId": "…", "amountMinor": 5000 }],
  "notes": null, "createdByUserId": "…", "version": 0, "createdAt": "…", "updatedAt": "…",
  "canEdit": true, "canDelete": true }
```

**Settings:**

```json
{ "currency": "JPY", "budgetMinor": 150000, "expected": { "currency": "EUR", "budgetMinor": null } }
```

All are required; `null` means no budget. A budget is always the number sent, never an old one carried into a new
currency. `expected` is what the caller saw: if the stored values already equal the requested ones the answer is 200
(so a repeat is harmless); otherwise, if they differ from `expected`, `409 settings_changed` and nothing is written.

**Prepare** (no body), the current members with their identities:

```json
{ "items": [{ "participantId": "…", "userId": "…", "displayName": "Ana", "role": "OWNER" }] }
```

**Summary:**

```json
{ "currency": "EUR", "minorUnitDigits": 2, "currencyLocked": true, "canManageSettings": false,
  "budgetMinor": 20000, "budgetRemainingMinor": -3000, "overBudget": true,
  "totalSpentMinor": 23000, "expenseCount": 3, "settlementCount": 1,
  "me": { "participantId": "…", "userId": "…", "displayName": "Bob", "currentMember": true,
          "paidMinor": 4000, "shareMinor": 6333, "balanceMinor": -1333, "sentMinor": 1000, "receivedMinor": 0 },
  "participants": [ "… same shape; current members first, then former ones …" ],
  "suggestedTransfers": [{ "fromParticipantId": "…", "toParticipantId": "…", "amountMinor": 1667 }],
  "categories": [{ "category": "TRANSPORT", "amountMinor": 10000 }] }
```

A positive balance is owed to that person. A current member who was never prepared has `participantId: null` and
zeros. `budgetRemainingMinor` is `null` without a budget. Suggestions are never recorded or paid by themselves.
`currencyLocked` is true once any expense or settlement exists, deleted ones included. Settlements change balances,
`sentMinor`, `receivedMinor` and suggestions, never spending, shares, budget or categories.

**Errors** (`application/problem+json`): `400` with `errors[{field,message}]` or a malformed body; `403`;
`404 expense_not_found`; `409` `expense_changed`, `creation_cancelled`, `currency_changed`, `currency_locked`, `participant_not_eligible`,
`duplicate_key_mismatch`, `expense_limit_reached` (1000 live, or 5000 including deleted),
`participant_limit_reached` (500 in a trip's history; carries `limit` and `unprepared`).

**For the app:** call prepare when opening Add expense (and for Edit when someone has no ID). Keep one `clientKey` and
the same body after an unclear result, never resend by itself, and resolve it before sending changed data as a new
expense. A replay answers the expense as it is now.

### Settlements (7.5)

A record that money changed hands **outside TripSync**. Nothing is paid, requested or confirmed by the other person.

| Route | Who | Answers |
| --- | --- | --- |
| `GET /settlements` | member | 200 `{items}`: live ones, date then creation newest first, then ID |
| `POST /settlements` | owner between any two; a member only as sender or recipient | 201 + `Location`, or 200 for a replay |
| `DELETE /settlements/{settlementId}` | owner, active creator, active sender or recipient | 204 (soft delete) |

```json
{ "clientKey": "<uuid>", "currency": "EUR", "fromParticipantId": "<paid>", "toParticipantId": "<was paid>",
  "amountMinor": 10000, "date": "2027-05-03", "note": null, "confirmedSimilarIds": [] }
```

A record answers `id`, `tripId`, `currency`, `fromParticipantId`, `toParticipantId`, `amountMinor`, `date`, `note`,
`createdByUserId`, `createdAt` and `canDelete`.

- `amountMinor` 1 to 99,999,999,999; `note` optional, up to 200; sender and recipient differ. No edit and no restore.
- **Similar payments (7.7B):** a live record with the same sender, recipient and amount, dated within one day, has to be
  named in `confirmedSimilarIds` (up to 500; absent means none), or the answer is `409 similar_settlement` with
  `similarIds`. Checked under the trip lock on every new recording; replays come first; the field is not part of the
  idempotency fingerprint. Other amounts, or dates further apart, are not noticed.
- Any amount may be recorded: partial, or more than suggested (balances then reverse). No suggestion has to exist.
- **Who may be named:** current members, and former ones while their balance is not zero, checked under the trip lock.
- **Idempotency:** as for expenses, with its own fingerprint. The same key and request answer the record (200), also
  after people left or settled; a different request is `409 duplicate_key_mismatch`; a deleted record is
  `404 settlement_not_found` and never recorded again.
- Limits: 1000 live, 5000 including deleted (`409 settlement_limit_reached`). Other errors as for expenses.
- **Database (V13):** table `settlements`, with participants of the same trip, the trip's currency (which then cannot
  change), the soft-delete pair and a client key unique per trip and creator. Deleting the trip removes them.

**In the app:** Balances offers **Record** on the suggested payments you may record, a general **Record payment**, and a
**Payment history** with details and deletion. Dialogs: `/trips/{id}/payments/new` (`?from=&to=` prefills a
suggestion) and `/trips/{id}/payments/{settlementId}`. The form previews both balances and warns about more than is
suggested. Similar records are listed with their dates and the button reads **Record anyway**; one the server finds
that the form had not is shown the same way and needs a second press.

**Warnings:** leaving, removing a member and deleting a trip read the balances first (at most 3 s) and say what stays or
is lost. If they cannot be read the confirmation says so; the action is never blocked.

### Budget and statistics (7.6)

No backend, API or database change; it uses the summary, the expense list and `PUT /finance/settings` above.

**Budget.** One optional budget for the whole group's spending, in the trip's currency. Only the current owner sets,
changes or removes it (`/trips/{id}/budget`), also after the currency is locked. It is typed like any amount: whole
minor units from 1 to 99,999,999,999, never rounded. The expense summary shows the budget, a progress bar, the
percentage used and what is left or over; the bar stops at full while the text keeps the real percentage. Without a
budget the owner sees **Set budget** and members see nothing. Recorded payments never count. A summary whose
`budgetRemainingMinor` or `overBudget` does not follow from the budget and total is treated as unreadable.

**Concurrent settings.** The budget and currency dialogs send what was on screen as `expected`; if it changed, nothing
is written, the new values are shown and saving again is a new decision. After a write with no answer the app reads the
settings to see whether it happened; a request delayed beyond that read can still apply if nothing else changed.

**Statistics** (`?section=expenses&tab=statistics`):

- Spending by category, largest first, as labelled bars. **Everyone** uses the server's category totals. **My share**
  adds the viewer's allocated shares from the expense list, whoever paid; it is not shown when the list and summary
  disagree.
- Spending by participant: each person's allocated share (`shareMinor`) of the total, not what they paid or owe.
  Former members with a share and current members without one are listed.
- Percentages are rounded to one decimal each and need not add up to exactly 100%.

Shown by the project owner in the application (7.5 and 7.6): a full settlement, the budget states, the statistics and
the mobile-width presentation. No other manual check is claimed.

### Performance (7.7B)

Measured on one development PC (i7-8700K, 16 GB, Windows 10, Java 21, PostgreSQL 18.1 local, Chrome 158 headless).
Data: 999 live and 3900 deleted expenses, 999 live and 3900 deleted payments, 500 participants (492 former);
*typical* 8 shares per expense, *worst* 50. Server: the application through MockMvc (no network), 40 samples after 10
warm-up, measured on a database in the machine's WIN1252 encoding. p50 / p95 in ms:

| Request | Typical | Worst | SQL | Worst size |
| --- | --- | --- | --- | --- |
| `GET /finance` | 92 / 108 | 469 / 557 | 7 | 194 KB |
| `GET /expenses` | 95 / 106 | 452 / 482 | 3 | 4.25 MB |
| `GET /settlements` | 23 / 24 | 21 / 24 | 3 | 393 KB |
| `POST /settlements` | 10 / 14 | 8 / 9 | 14 | |
| `POST /expenses` (8 shares) | 12 / 14 | 11 / 12 | 22 | |
| `PUT /finance/settings` | 93 / 110 | 450 / 477 | 12 | 194 KB |
| `POST` prepare / cancellations | under 8 | under 7 | 8 / 10 | |
| two payments at once | 13 / 18 | 11 / 14 | | |

Browser: production export answered with those response bodies by a local server, 10 samples after 1 warm-up. The
longest task in any measured interaction was 172 ms (first render 70, Balances tab 140, Record payment 172); typing had
no task over 120 ms. Time until the screen answers is longer than that: up to about 2 s to open Record payment (p95),
1.2 s to open Add expense. The time for the last row of a 1000-row list to appear was not measured.

Targets (reads under 1 s, writes under 500 ms at p95, no stall of 200 ms) are met. Two bottlenecks were fixed first:
every payment read the whole ledger under the trip lock (two at once: 866 ms p95 worst case), and long lists mounted
in one task (up to about 550 ms). Not done: response compression, pagination, a phone.

**Routing and public transport (Phase 11):** walking and driving routes are in the Itinerary tab (see "Routes"
below). Public transport is only a link to Google Maps; scheduled transport (11.4) is not implemented.

## Checklists (Phase 8, closed for development)

Shared checklists of a trip. Roadmap: 8.2 persistence and backend (approved); 8.3 checklists UI and templates
(approved); 8.4 final integration and QA (approved). Closed for development only; not release readiness.

### In the app (8.3)

- A trip section **Checklists** (`?section=checklists`), between Expenses and Members: overall progress, a progress bar
  per checklist, one column of cards on narrow screens and two once the section is 640px wide.
- Dialogs: `/trips/{id}/checklists/new`, `/checklists/{listId}` (rename), `/checklists/{listId}/items/{itemId}`
  (title and assignee).
- **Templates**, kept in the app and sent as the first items: Blank, Packing list, Before departure, Travel essentials.
- Type an item and press Enter to add it; tick it with a click, Space or Enter. Assigning is done in the item's dialog.
- Items move up or down and checklists earlier or later from their menus. **Hide completed items** changes nothing in
  the progress; moving a shown item leaves hidden ones in their places and sends the complete order.
- Delete checklist is offered only when the server says `canDelete`.
- Nothing is shown before the server confirms it and nothing is resent. After an unclear creation the app reads again
  and needs a second, explicit press ("Create anyway", "Add anyway"), which can create a duplicate.
- A stale title or item edit keeps what was typed, takes the other person's untouched fields and saves only when asked.
  Changes by others appear live (see "Real-time events"), and also with **Refresh**.
- "Hide completed items" and half-typed items are not kept across a reload.
- 8.4: the dialogs cover the bottom tab bar on phones (as the budget dialog does); a template shows a compact,
  read-only "Included items" panel; an empty section shows an icon and a "Create your first checklist" button, and
  "New checklist" appears in the header once there is a checklist.
- Data is cached per account and trip, in memory only.

**Rules.** Every current member reads, creates, edits, ticks, assigns, orders and deletes items, and creates, renames
and orders checklists. Deleting a whole checklist is for the current owner, or its creator while a member (`403`). A
missing trip and a non-member get the same `404 "Trip not found."` before the body is read. An item may be assigned to
one current member. Templates will live in the app and arrive as initial items; there is no template table. Creation
has no client key: after an unclear result, read again and never resend by itself.

**Departure.** Leaving or removal unassigns that person's items through the database (V15), moves those items'
`version` (so a stale edit is refused and cannot assign them again after they rejoin) and keeps titles, completion and
order. Rejoining restores nothing.

**Routes** under `/api/v1/trips/{tripId}/checklists`; bodies up to 32 KiB:

| Route | Body | Success |
| --- | --- | --- |
| `GET` | | 200 `{items: [checklist]}`, one snapshot, in order |
| `POST` | `{title, items?: [{title}]}`, at most 50 | 201 + `Location`, the checklist; all or nothing |
| `PATCH /{listId}` | `{version, title}` | 200 checklist |
| `DELETE /{listId}` | | 204, with its items |
| `PUT /order` | `{checklistIds}` | 204 |
| `POST /{listId}/items` | `{title, assigneeUserId?}` | 201 + `Location`, the item |
| `PATCH /{listId}/items/{itemId}` | `{version, title?, assigneeUserId?}`, `null` unassigns | 200 item |
| `PUT /{listId}/items/{itemId}/completion` | `{completed}` | 200 item |
| `DELETE /{listId}/items/{itemId}` | | 204 |
| `PUT /{listId}/items/order` | `{itemIds}` | 204 |

- **Checklist:** `{id, title, version, canDelete, items}`. **Item:** `{id, title, assigneeUserId, completed,
  completedAt, version}`. Names come from the member list.
- `title` is one line: 1 to 100 characters for a checklist, 1 to 200 for an item.
- **Versions** belong to content (checklist title; item title and assignee). An unchanged edit with the current version
  writes nothing. Deletion needs no version and wins over a concurrent edit.
- **Completion** sets, never toggles: no version, does not move the item's version, and ticking an already completed
  item keeps who did it first. Of two different calls the last wins.
- **Ordering** takes exactly the current set (completed items included) or changes nothing; it moves no version. Of two
  valid orders the last wins.
- **Limits:** 20 checklists per trip, 100 items per checklist, 500 items per trip.
- **Errors:** `400` (`errors[{field,message}]`, malformed body, nothing to update); `403`; `404` trip,
  `checklist_not_found`, `checklist_item_not_found`; `409` `checklist_changed`, `checklist_item_changed`,
  `checklists_changed`, `checklist_items_changed`, `assignee_not_member`, `checklist_limit_reached`,
  `checklist_item_limit_reached`.

## Bookings (Phase 9, closed for development)

Trip bookings (flights, stays, trains, buses, car rental, restaurants, activities, other) as shared records, not a
purchasing platform. Roadmap: 9.1 architecture (approved); 9.2 persistence and backend (approved); 9.3 bookings UI
(approved); 9.4 final integration and QA (approved for development closure). Visual design approved on desktop and, after
the 9.4 mobile polish, at 320 and 390px. This is not release readiness (PLAN.md section 15).

### In the app (9.3, 9.4)

- A trip section **Bookings** (`?section=bookings`) right after Itinerary. Cards are grouped by start date (undated
  last): one column on narrow screens, two from 640px. Filter by category (with counts) and by status; filtering is
  client-side. Below 768px the categories are one sideways-scrolling row and the status a compact switch. Dialogs: `/trips/{id}/bookings/new` and `/bookings/{bookingId}`.
- Transport cards show origin → destination with departure and arrival; accommodation shows check-in, check-out and
  nights (from the dates only). A duration is shown only when the server sends `durationMinutes`; zones, airports and
  stops are never inferred.
- The form adapts to the category. Changing to a category that does not take origin/destination asks you to clear
  them first. A notice says confirmation reference, link and notes are shared with all trip members.
- An empty section offers only "Add your first booking"; "New booking" appears in the header once there is a booking,
  also when the filters show none of them.
- An empty date picker opens at the other end's date or, failing that, at the trip's first month, with the trip dates
  marked. Nothing is filled in. A date outside the trip shows a warning and can still be saved. (A picker opened
  before the trip has loaded stays on today's month.)
- Web: opening a date picker scrolls only as far as needed to show it; one taller than the space starts at its month
  and arrows, with "Close" a short scroll below (Escape closes too). On very short screens, keeping the focused day
  visible can scroll the month out of view.
- Check-out or arrival before check-in or departure is refused before sending, following the API's rules below: with a
  zone on both ends the instants are compared, so an arrival on an earlier local date is possible. Times that a zone
  skips or repeats are reported on the field. This uses the browser's time zone data, which can differ from the
  server's; an end that is unchanged on a saved booking is never refused for that, and the server stays the authority.
- Copy confirmation reference (web only). A link opens only when it is a valid `https` URL (the card shows the host).
- Link existing activities and expenses (titles only). Several bookings can share an expense. A deleted expense shows
  a notice with an explicit Unlink. Bookings never touch the finance data.
- PATCH sends only changed fields plus `version`. A 422 shows per-field messages; a 409 keeps what you typed and takes
  the other person's untouched fields. After an unanswered creation the app reads again, says it could not confirm it
  and needs a second press ("Create anyway"). A matching booking on the list is not taken as proof: another member
  may have added it.
- No optimistic updates or automatic retries. Data is cached per account and trip, in memory only; others' changes
  appear after 30 s on re-entering the section or with Refresh. Activity and expense changes mark it stale.
- Final results (9.4): frontend 120 suites, 3066 tests (two full runs); typecheck, lint and production web export
  pass; headless Chrome against the real backend on a temporary database. Backend unchanged and not re-run (3156
  offline, 4094 with PostgreSQL).
- 200 bookings, headless Chrome on one PC: at normal speed filtering takes 22-32ms and showing all 200 again
  155-350ms. With the CPU throttled 4x, loading takes 2.8-3.9s and showing all 200 again 1.1-2.3s (long content is
  the upper figure). Removing that needs list virtualisation.
- Limits: copy is web only; no delete inside the dialog (card menu only); no duplicate detection for creation; "New
  booking" is disabled at 200; if access is lost with a dialog open, the inactive page behind shows the last list
  until you leave; an address whose last label is hexadecimal (`0x1`) gets past the no-IP-address URL rule; not
  validated manually, on a phone, natively or with a screen reader.
- Open before public release (PLAN.md section 15, items 25-28, plus all earlier blockers):
  - URL rule bypass: a hexadecimal last label (`0x1`) is accepted by frontend and backend, and a browser may read such
    a host as an IPv4 address.
  - Sensitive data kept in memory after access is revoked: the inactive page behind an open dialog, a covered screen
    still mounted on web, and write results in the mutation cache for a few minutes.
  - Autocomplete is not hardened on the confirmation reference, link and notes fields.
  - Validation gaps: no manual, phone, native or screen-reader validation; V16 not verified on PostgreSQL 15-17; no
    creation idempotency.

### API (9.2)

Routes under `/api/v1/trips/{tripId}/bookings`. Every current member (and the owner) reads, creates and edits; delete
is for the owner or the creator while still a member (`canDelete`). A non-member gets 404 `Trip not found.`.

- `GET` returns `{items:[booking]}` ordered by start date, start time (nulls last), creation, id. Optional `?category=`
  and `?status=` (exact upper-case values; unknown values, comma lists and repeats give 422). One snapshot, at most 4
  queries.
- `POST` returns 201 with `Location`. Required: `category`, `title`. Optional: `status` (default `PLANNED`), `provider`,
  `confirmationRef`, `startDate`, `startTime`, `startTimeZone`, `endDate`, `endTime`, `endTimeZone`, `origin`,
  `destination`, `locationName`, `address`, `url`, `notes`, `activityId`, `expenseId`. Dates `yyyy-MM-dd`, times `HH:mm`.
- `PATCH /{bookingId}` needs `version`. An absent field is unchanged, `null` or blank clears a nullable field, a null
  `title`, `category` or `status` is 422. The merged result is validated. A change that alters nothing (including a
  version-only body) leaves `version` and `updatedAt` as they are.
- `DELETE /{bookingId}` returns 204.
- The response adds `durationMinutes` (only when both ends have date, time and zone), `activity` `{id,title}`, `expense`
  `{id,title}` (never money), `expenseDeleted`, `version`, `canDelete`, `createdAt`, `updatedAt`.
- Errors (problem+json): 404 `booking_not_found`; 409 `booking_changed` (with `current`); 409 `booking_limit_reached`
  (200 per trip); 422 `validation_failed` with `errors:[{field,code,message}]` (never the rejected value); 400 for a
  non-object, over-32-KiB or duplicate-key body.

### Rules

- Dates are optional. A time needs a date, a zone needs a time, an end needs a start date. A date-only booking is valid.
- Zones are IANA `Area/Location` ids or `UTC` (no `Etc/*`, offsets or abbreviations), allowed on every category.
- A time that does not exist (daylight-saving gap) or occurs twice (overlap; no offset is stored) is refused.
- Ordering: if both ends have date, time and zone, instants are compared (an arrival that reads earlier on the clock is
  valid when the instants are ordered); else if both have times and no zones, local date-times; else dates only.
- `origin` and `destination` only for FLIGHT, TRAIN, BUS, CAR_RENTAL; other categories get 422
  `not_allowed_for_category`. A category change is checked on the merged result and never clears data silently.
- `url`: `https` only, at most 500 characters, printable ASCII, no credentials, no IP literals, `localhost` or
  single-label hosts. Scheme and host are stored lower-cased. It is never fetched.
- Links: the activity and expense must belong to the same trip. Deleting an activity unlinks its bookings and bumps
  their version (a stale edit gets 409 and cannot re-link). Several bookings may reference one expense. A soft-deleted
  expense shows `expense: null`, `expenseDeleted: true`; unlink with `PATCH {version, expenseId: null}`. Bookings never
  affect balances, budgets or statistics.
- Privacy: `confirmationRef`, `url`, `notes` and `provider` are potentially sensitive shared data, kept out of logs,
  error messages and analytics.
- Limits: validity of a stored time can change with the JDK's tzdata; no creation idempotency (a repeated uncertain
  create can duplicate); `created_by` has no cascade; no attachments, money or external fetching.

## Real-time events (Phase 10, closed for development)

The API tells open clients that part of a trip changed, and the app reads that part again. REST stays the source of
truth and keeps all authorization and financial rules.

`GET /api/v1/trips/{tripId}/events` (Server-Sent Events, trip members only, token in the `Authorization` header only):

```
event: ready    data: {}                                  subscribed: read the trip again now
event: change   data: {"areas":["finance","bookings"]}    read these areas again
event: closed   data: {"reason":"access_ended"}           the server is ending the stream
: hb                                                      heartbeat
```

- Areas: `trip`, `members`, `itinerary`, `finance`, `bookings`, `checklists`. No fields, ids, tokens or amounts.
- Reasons: `access_ended`, `trip_deleted`, `token_expired`, `lifetime`, `server_shutdown`, `resync`.
- Refusals: 400 bad id, 401, 404 "Trip not found." (non-member and missing trip alike), 405 for `HEAD`,
  429 `realtime_limit_reached` and 503 `realtime_unavailable`, both with `Retry-After`.
- There are no event ids, replay or `Last-Event-ID`: after every `ready` a client reads the trip again.

| Change | Areas |
| ------ | ----- |
| Trip details; dates also changed | `trip`; plus `itinerary` |
| Cover selected or removed | `trip` |
| Invitation created, resent, revoked, declined | `members` |
| Join, leave, removal, ownership transfer | `trip`, `members`, `finance`, `bookings`, `checklists` |
| Activity added or reordered; edited or deleted | `itinerary`; plus `bookings` |
| Booking written | `bookings` |
| Checklist or item written | `checklists` |
| Expense added; edited or deleted | `finance`; plus `bookings` |
| Settlement or finance settings written; people prepared | `finance` |
| Trip deleted | stream closed with `trip_deleted` |

Events are sent only after the commit. Rollbacks, replays and writes that change nothing send nothing. Creating a trip,
cancelling a creation key and changing a profile name or username are not announced.

**Access.** A stream is registered before the final membership check. Membership is read from committed data again
before each delivery, removal and trip deletion close the streams, and a stream ends at the token's `exp` or after the
maximum lifetime, whichever is first. Idle streams cause no database queries.

**Limits** (`tripsync.realtime.*`):

| Property | Default |
| -------- | ------- |
| `max-connections` | 200 |
| `max-connections-per-user` | 5 |
| `heartbeat` | 20s |
| `max-lifetime` | 30m |
| `retry-after` | 30s |
| `shutdown-wait` | 5s |

Writes run off request threads, at most one per stream; what waits for a slow client is only a set of area names. A
client that stops reading is dropped when the blocked write times out (the Tomcat connection timeout, 60s by default).

A client that has left is normally noticed at a heartbeat. When an account at or beyond half its limit asks for another
stream, the server sends that account's streams a heartbeat at once and another 1s later, which finds the ones already
closed. Nothing is evicted by age and the limits are unchanged.

### In the app (10.3, 10.4)

Code in `frontend/src/features/realtime/`; no new dependencies (the browser's `fetch` on web, `expo/fetch` on native).

- **One stream** for the trip being looked at, shared by its sections and dialogs. A hidden tab or inactive app keeps
  it for 10s (reads wait), then closes it. It also closes on logout, account switch, leaving the trip's pages and while
  this app is leaving or deleting the trip.
- **Reconnects** after 1-2s, doubling to 15-30s with jitter, honouring `Retry-After`; 60s of silence counts as dead.
  The failure count and waits belong to the account, so focus, visibility and trip switching do not restart them.
  Every `ready` reads the trip again.
- **Reads:** changes are gathered for 500ms (2s at most), money at most every 5s, one read per area at a time, and an
  area with a local write in flight waits for it. `finance-prepare`, unconfirmed submissions and their markers are
  never touched: nothing is ever written automatically. Opening a trip reads each section once, or twice when `ready`
  arrives after the first read; that second read is deliberate.
- **Access lost** (removal, trip deletion, or a 404 confirmed by reading the trip): the trip's pages and dialogs become
  "Trip not found", that trip's toasts and confirmation questions are removed without acting, late responses show
  nothing, and the trip's cached data is removed. Unconfirmed financial markers stay. A connection failure is never
  treated as lost access.
- **Open forms** (activity, booking, checklist item and title, expense, budget, currency) never take someone else's
  change silently: a compact notice offers **Show changes** / **Show current values**. If what is being edited was
  deleted, the form says it cannot be saved and keeps the typed text. Trip details remain last-write-wins: an open
  edit form takes the latest read as its base without saying so.
- **Similar payment** arriving while one is being typed: "Record payment" stops working until "It is a second payment"
  is pressed, and only then "Record anyway". Both buttons ignore presses for 800ms after appearing or changing. On
  windows under 560px high the notice is at the top of the dialog, with a one-line pointer beside the buttons.
- **Notice:** none while healthy; a quiet "Reconnecting live updates..." after about 5s; after three failures one
  "Live updates are paused..." banner with **Refresh**, and a read every 45s. When attempts are refused at once,
  "paused" appears first.

### Measurements (10.4)

One development PC, local PostgreSQL 18, packaged backend. These are not capacity figures for a hosted service.

Headless Chrome, two accounts: another account's change on screen in about 550ms (money up to 5s); 30 activities
written at once caused 1 re-read, 40 over 10s caused 5, 20 expenses over 5.5s caused 2 reads of each money resource;
no requests while idle or after leaving.

Plain Node clients, default limits:

| Open streams | Delivery p50 / p95 | Working set | Heap |
| ------------ | ------------------ | ----------- | ---- |
| 0            |                    | 324 MB      | 43 MB |
| 10           | 29 / 61 ms         | 329 MB      | 45 MB |
| 50           | 9 / 13 ms          | 364 MB      | 66 MB |
| 100          | 6 / 10 ms          | 445 MB      | 67 MB |
| 200          | 6 / 11 ms          | 451 MB      | 68 MB |

- 300 writes at concurrency 20 took about 2s with none failing, and delivery did not fall behind.
- Idle streams caused no database queries. Each open stream has its own writer thread.
- 40 clients that never read did not slow 100 healthy ones. Revoked members' streams closed within 41ms (p95).
- The 201st stream, and an account's 6th, get 429. Shutdown told 150 of 150 streams and exited in 1.1s.
- After the load: no streams, stream sockets or writer threads left; database connections unchanged at 10; heap 65 MB.

**Known limitations:** five streams vanishing at once can still refuse a request made 200ms later, and the app then
waits 30s; without new requests a dead client takes up to two heartbeats to find; native streaming and backgrounding
are unverified on devices (including the similar-payment notice with the keyboard open on a small phone); the
connection notice shows only on the trip page; tab hiding was simulated; no screen-reader, Firefox or Safari checks.

**Left for global UI polish:** on phones, the booking, checklist and budget dialogs cover the bottom tab bar, while the
activity, expense, payment, currency, cover, invite and trip-edit dialogs leave it visible.

**Deployment limitations (release blockers, PLAN.md section 15):**

- One backend instance only: events are held in memory. Scaling needs PostgreSQL `LISTEN/NOTIFY` or Redis first.
- Best effort: nothing guarantees delivery, so clients must resynchronise on reconnect and refresh.
- The server does not see a logout; a stream lasts until `exp` or the maximum lifetime.
- Changes made directly in the database are not announced.
- Not validated on Render or behind any reverse proxy (none was available; only a pass-through test proxy was used).
  Check buffering, heartbeats, idle sleep and deploys on the real service.
  A reverse proxy must not buffer, cache or compress this response and needs a read timeout above the heartbeat.

## Routes (Phases 11.2 and 11.3)

Walking and driving between the consecutive activities of one day, calculated only when asked. Public transport is
not calculated (see below). Backend code in `backend/src/main/java/com/tripsync/routing/`.

### API (11.2)

`POST /api/v1/trips/{tripId}/routes` (members only; anyone else gets the usual 404):

```json
{ "date": "2027-05-02", "mode": "WALK",
  "overrides": [{ "fromActivityId": "...", "toActivityId": "...", "mode": "DRIVE" }] }
```

`mode` is `WALK` (default) or `DRIVE`. Unknown fields are refused, so coordinates cannot be sent. An override for a
pair that is not a leg of the day is ignored. Nothing is modified.

```json
{ "date": "2027-05-02",
  "legs": [{ "fromActivityId": "...", "toActivityId": "...", "fromVersion": 0, "toVersion": 2, "mode": "WALK",
             "status": "OK", "distanceMeters": 1670, "durationSeconds": 1774,
             "geometry": { "type": "LineString", "coordinates": [[-9.136546, 38.707748], [-9.133476, 38.713909]] },
             "warning": { "type": "INSUFFICIENT_TIME", "availableSeconds": 900, "requiredSeconds": 1774 },
             "retryAfterSeconds": null }],
  "attribution": [{ "text": "Powered by Geoapify", "url": "https://www.geoapify.com/" },
                  { "text": "© OpenStreetMap contributors", "url": "https://www.openstreetmap.org/copyright" }] }
```

- **Legs:** consecutive activities in itinerary order, cancelled ones left out. Fewer than two gives `legs: []`.
- **`status`:** `OK`, `NO_ROUTE`, `MISSING_LOCATION` (the chain is broken, not bridged), `TOO_FAR` (over 30 km on
  foot or 1500 km by car in a straight line; not requested), `PROVIDER_ERROR`, `BUSY` (ask again), `USER_LIMIT`,
  `DAILY_LIMIT`. Distance, duration and geometry are null unless `OK`; two identical positions give `OK` with zeros
  and no geometry. Asking again costs no credits for legs still cached (it does count as a request).
- **`warning`:** `OVERLAP` (negative `availableSeconds`, `requiredSeconds` null) or `INSUFFICIENT_TIME`. Without an
  end time, only when travel exceeds the gap between the starts. Destination wall-clock times; no time zones.
- **Refusals:** `400` invalid body (8 KiB at most), `409 itinerary_changed` (order, positions or times changed while
  calculating), `422 route_day_too_long` (over 31 activities), `429 routing_throttled`, `503 routing_busy`,
  `503 routing_unavailable` (no key). `429` and `routing_busy` carry `Retry-After`.

**Quota accounting** (`tripsync.routing.*`, in credits: 1 per route plus 1 per further 500 km, estimated before the
call and corrected after it; a failed call stays counted):

| Limit | Default |
| --- | --- |
| Per user: requests per minute / calculations at once | 20 / 2 |
| Per user: credits per minute / per 24 h | 40 / 200 |
| All users: routing / place search per 24 h | 1200 / 1500 |
| Unallocated reserve of the 3000 daily free credits | 300 |
| Provider calls per second / at once (shared with search; routing leaves one free) | 4 / 4 |

Startup fails if search + routing + reserve exceed `plan-daily-credits`. All counters are per instance, in memory,
reset on restart and are **not a spending cap**.

**Cache:** in memory, keyed by mode and the two positions rounded to five decimals, served for 24 h at most (an
expired entry stays in memory until the next write), bounded by entries and route points. Identical concurrent questions are asked once. No automatic retries. Only coordinates and mode go
to Geoapify; keys, coordinates and provider URLs are not logged.

**Client timeout:** a request can take about 17 s, longer than the frontend's 15 s default. The app waits 30 s, only
asks on an explicit action, and never retries by itself.

**Attribution:** whatever shows a route must show both `attribution` entries.

**Provider findings** (12 live requests with public landmarks, 2026-12-04): walking and driving worked in Lisbon,
Porto and Madrid. `transit` and `approximated_transit` return **no departure or arrival times and no structured lines
or stops** (a line number and stop count appear only in English instruction text), and `transit` refused the Porto
journey. They are not exposed.

**Limitations and release blockers (PLAN.md section 15, items 35-37):** Geoapify's terms say nothing about storing
routes, so written confirmation is required before release; no live traffic; coverage checked on six short city
routes only; the Java client itself has not been run against the live service. Very long routes are untested (they
may exceed the 2 MiB response bound, and simplified geometry can stray by more than 1 km). Near a credit limit, a
leg can be refused because of a credit that is later given back. All earlier release blockers remain.

### In the app (11.3)

In the Itinerary tab, for the selected day: a **Default travel mode** (walking or driving, walking by default),
**Show routes**, **Update routes** and **Hide**. Each leg between two activity cards is one compact row: estimated
time and distance, a mode button for that leg, a short schedule warning ("14 min short", "30 min overlap") that opens
to the full sentence, why a leg has no route, and one button with a menu of Google Maps links (directions in the
leg's mode, and public transport) built from the stored coordinates. **Reset leg modes** appears only when a leg
differs. On the web the map draws the calculated day's lines (dashed on foot, solid by car), with a small legend,
without moving the camera; native has the rows and menus, no map.

- Nothing is calculated except by pressing Show or Update: not on opening, edits, reorder, live updates or focus.
- A change of order, activities (cancelled ones aside), coordinates or times marks the day out of date: figures,
  warnings and lines go until updated. Other edits keep them.
- Results and choices stay in memory only, per account, trip and day, and are dropped with the session or access.
- 24 hours after they arrived (the server's longest cache), results stay on screen, say so, and **Update routes**
  becomes active again. Nothing is asked for by itself.
- A `Retry-After` on a refused request applies to the account; one on refused legs to that day.
- Code: `frontend/src/api/routes.ts`, `frontend/src/features/itinerary/` (`route*`, `useDayRoutes.ts`,
  `RouteBar.tsx`, `TravelRow.tsx`) and `frontend/src/features/maps/routeLayers.ts`.

Not verified: iOS and Android devices, other browsers, screen readers, and the live provider through the app.

### Integration QA and itinerary refinements (Phase 11.5, awaiting final approval)

Verified end to end with the **real backend, a fresh PostgreSQL schema and the exported web app** (two accounts),
with a **local routing provider double** and **no request to Geoapify, Wikidata or Gemini**: 46 HTTP and 42
browser checks (modes and leg overrides, ordering, completed/cancelled, missing locations, empty and single-activity
days, cache TTL, provider timeout/unavailable/quota, throttle, coalesced concurrent requests, `itinerary_changed`,
lost access, account isolation, no secrets in logs). Every create, edit, delete, drag, handle move, suggestion
application and collaborator change marks the routes out of date and causes **no provider request**.

Changes made in this phase (frontend only): Suggest activities and Add activity are compact (a 32 px shape in a
44 px target, equal width, never stretched); the routing controls are lighter (two small mode pills and compact text
buttons); **Move up / Move down are no longer in an activity's menu when it has a drag handle** (the handle keeps
pointer, keyboard and screen-reader ordering; a card without a handle, on a day outside the trip's dates, keeps them);
inline credit links and map markers now have 44 px targets (the markers draw the same 34 px disc inside a
transparent 44 px button).

Limits that remain: routing counters and limits are in memory and per instance (not a spending cap); real Geoapify
from the UI, iOS/Android, other browsers, screen readers and the real base map under the lines are unverified; the
18 px Unsplash credit links on cover photos are not changed. A short manual procedure for real routing (at most 5
credits) is in the Phase 11.5 report. Phase 13 has not been started.

## Insights (Phase 12.2A)

Things worth a look in a trip, computed from what is stored when asked. The Itinerary tab shows them (Phase 12.2C,
below). No AI, no external calls, nothing written or announced.

`GET /api/v1/trips/{tripId}/insights` (any member; the usual 404 for everyone else; read-only):

```json
{
  "insights": [
    {
      "code": "OVERLAPPING_ACTIVITIES",
      "severity": "WARNING",
      "date": "2027-05-02",
      "dates": [],
      "activityIds": ["<earlier>", "<the one starting before it ends>"],
      "bookingIds": [],
      "details": { "firstEndsAt": "2027-05-02T02:00:00", "secondStartsAt": "2027-05-02T01:00:00", "overlapMinutes": 60 }
    }
  ],
  "total": 1,
  "truncated": false
}
```

`WARNING` means the stored data contradicts itself or the budget; `INFO` may well be intended. The response carries no
titles or other text: the client words each code.

| Code | Severity | Reported when | `details` |
| --- | --- | --- | --- |
| `BUDGET_EXCEEDED` | WARNING | Live expenses exceed the budget (equal is not over; as the finance summary) | `currency`, `budgetMinor`, `spentMinor`, `overByMinor` |
| `ACTIVITY_OUTSIDE_TRIP_DATES` | WARNING | A planned activity is dated outside the trip (one per day) | none |
| `CANCELLED_BOOKING_FOR_PLANNED_ACTIVITY` | WARNING | A planned activity has a cancelled booking and no other live one | none |
| `BOOKING_DATE_MISMATCH` | WARNING | A planned activity's days do not meet its booking's start-to-end dates | `activityDate`, `bookingStartDate`, `bookingEndDate` |
| `OVERLAPPING_ACTIVITIES` | WARNING | An activity starts before an earlier one ends, across midnight too | `firstEndsAt`, `secondStartsAt`, `overlapMinutes` |
| `NIGHTS_WITHOUT_ACCOMMODATION` | INFO | Trip nights with no stay (`dates`) | none |
| `EMPTY_DAYS` | INFO | Trip days with nothing on them (`dates`) | none |
| `ACTIVITIES_WITHOUT_LOCATION` | INFO | Planned activities on a trip day with no map position (one per day) | none |
| `LONG_DISTANCE_BETWEEN_ACTIVITIES` | INFO | Consecutive activities more than 30 km apart in a straight line | `distanceMeters`, `thresholdMeters`, `basis` |

Rules:

- Cancelled activities and bookings are ignored (except to report a cancelled booking). An insight about activities
  needs at least one `PLANNED` one. Past days are treated like any other; no clock is read.
- **Overlaps:** an end before the start is the next day; only an activity with an end can be overlapped; touching is
  not overlapping. Each activity is reported against at most one earlier one, a planned one if possible. Unlike the
  route warnings, which follow itinerary order, two activities starting together are reported whichever comes first.
- **Booking dates:** only calendar dates are compared, never booking times or zones with activity times. A flight,
  train, bus, stay or car rental without an end date only disagrees with an activity entirely before its start.
- **Nights:** only when the trip has an accommodation booking and every live one has both dates. A night on a booked
  flight, train or bus counts as covered.
- **Empty days:** only once at least one trip day has an activity. A day on which another booking (not a stay or car
  rental) starts or ends is not empty; an `ACTIVITY` or `OTHER` booking also fills the days between.
- **Distance:** paired as routing pairs them (an activity without a location breaks the chain); not reported next to a
  `TRANSPORT` activity. It is not a travel time.
- Order: codes as in the table, then by day. At most 200 insights; `total` counts them all and `truncated` says that
  some were left out. A cut list keeps a share of every code.

Known limits: wall-clock times without time zones or clock changes (as the route warnings); travel time between
activities is not part of this (see Routes); an activity running past midnight does not fill the next day; a transport
booked only as an activity does not cover a night.

## Day-order suggestions (Phases 12.2B and 12.2B.1)

A shorter order for the activities **without a time** of one day, in **straight-line** distance (not walking or driving
distance). The Itinerary tab offers it as **Optimize day** (Phase 12.2C, below). No external calls, no credits.
Suggesting writes nothing.

`POST /api/v1/trips/{tripId}/day-order-suggestions` with `{"date": "2027-05-02", "startActivityId": null}` (any member;
the usual 404 for everyone else; at most 1 KiB; unknown or repeated fields are a 400):

```json
{
  "date": "2027-05-02",
  "status": "SUGGESTED",
  "reason": null,
  "blockingActivityIds": [],
  "anchorActivityId": "<last timed activity, or null>",
  "method": "EXACT",
  "currentIds": ["a", "b", "c"],
  "proposedIds": ["c", "a", "b"],
  "currentMeters": 14141,
  "proposedMeters": 7861,
  "savedMeters": 6280,
  "savedPercent": 44.4,
  "distanceBasis": "STRAIGHT_LINE",
  "excluded": [{ "activityId": "<id>", "reason": "TIMED" }],
  "snapshot": [{ "activityId": "<id>", "version": 3 }]
}
```

| `status` | `reason` |
| --- | --- |
| `SUGGESTED` | null |
| `NO_IMPROVEMENT` | `NO_SHORTER_ORDER`, or `SAVING_TOO_SMALL` (under 300 m or under 10 %) |
| `NOT_APPLICABLE` | `NOTHING_TO_REORDER` (fewer than two movable), `TRANSPORT_ACTIVITY` or `MISSING_LOCATION` (see `blockingActivityIds`) |

- **Moves:** planned activities without a time. Completed and cancelled ones keep their exact place in the list; timed
  activities are untouched; nothing changes day.
- **Measured path:** from the last timed activity (cancelled aside), if any, through the activities without a time in
  order, completed included and cancelled not. Earlier legs between timed activities cannot change and are not counted.
- **No suggestion** if any point of that path has no coordinates or is a `TRANSPORT` activity.
- `startActivityId` must be a planned activity without a time of that day (else 400). It takes the first movable place.
  A worse order is never offered, so a start that can only lengthen the day gives `NO_IMPROVEMENT`.
- `currentIds` and `proposedIds` are all the day's activities without a time, as the order route takes them. Without a
  suggestion they are equal. Distances are null when `NOT_APPLICABLE`.
- `excluded` reasons: `TIMED`, `CANCELLED`, `COMPLETED`, `TRANSPORT`, `NO_LOCATION`.
- **Search:** exact up to 12 movable activities (`method: EXACT`), else a bounded heuristic (nearest neighbour, 2-opt,
  Or-opt) that is not guaranteed to be the best.

**Limits** (`tripsync.day-order.*`): 30 suggestions per user per minute and 4 searches at once for everyone; beyond
either, `429` with `code: day_order_throttled` and `Retry-After` (seconds). Held in memory, **per instance**: a restart
forgets them and N instances allow N times as much.

### Applying a suggestion

`POST /api/v1/trips/{tripId}/day-order-applications` (any member; the usual 404 otherwise; at most 64 KiB of compact
JSON; all three fields required, no others):

```json
{
  "date": "2027-05-02",
  "activityIds": ["c", "a", "b"],
  "snapshot": [{ "activityId": "<id>", "version": 3 }]
}
```

Send the suggestion's `date`, its `proposedIds` as `activityIds`, and its `snapshot` unchanged.

| Answer | Meaning |
| --- | --- |
| `200 {"outcome": "APPLIED"}` | The snapshot was current and the order is now written |
| `200 {"outcome": "ALREADY_IN_PLACE"}` | The day is already in that order; nothing written |
| `409` `itinerary_changed` | The day is no longer the one in the snapshot; ask for a new suggestion |
| `400` | Malformed request, or an order this route does not accept (below) |

- Under the trip lock the snapshot must equal the day's activities, in itinerary order, with their versions. Any edit,
  creation, deletion, move to or from the day or manual reorder changes it, even an edit that cannot affect distances
  (a title).
- The order must be exactly the day's activities without a time, with completed and cancelled ones in place, on a day
  that can be optimized, and at least 300 m and 10 % shorter. It need not be the very order suggested.
- Only positions change; versions do not. One `itinerary` live event follows a committed write; none otherwise.
- **Retrying** the same request is safe. `ALREADY_IN_PLACE` is decided **before** the snapshot is compared, so it only
  says the day is in that order: not that this request wrote it, nor that the suggestion still holds.
- To undo or to reorder freely, use `PUT /activities/order`, which checks only the ids. Do not use it to apply a
  suggestion.

## Insights and day order in the app (Phase 12.2C, awaiting final approval)

**Insights** are one row above the selected day, closed at first and absent when there is nothing to say. Closed, it shows
only the totals ("3 warnings · 3 suggestions", and "Showing X of Y" when the server cut the list, because the counts
then cover only what was listed). Opened, it lists the day's own and the trip-wide ones, with their counts; other days
are a button each. Warnings and suggestions differ by icon and by word, not only by colour. An overlap
that a travel row already warns about is not repeated. They are read when the itinerary is looked at, when its
activities change and after live `trip`, `finance` and `bookings` events. If they cannot be read, one line says so and
planning is unaffected. Suggestions are never cached outside the dialog that asked.

**Optimize day** sits beside "No set time" when a day has at least two planned activities without a time. The dialog
(`/trips/{id}/activities/optimize?day=…`) asks nothing until **Suggest order** is pressed, optionally with a first
activity. It compares the two orders (side by side where there is room), leads with the absolute saving (percentage and both distances beside it) and says it is a straight-line estimate, and writes only
on **Apply order**, only through `day-order-applications`, with the snapshot as received. A change of the day (a live
update or a 409) withdraws the proposal; nothing is asked or applied again by itself. A `429` is counted down from
`Retry-After`. Without an answer to an apply, the itinerary is read again and the same request can be sent again. While
an apply is on its way the dialog cannot be closed or left with Back.

## AI foundation (Phase 12.3A, approved for development; live validation not authorized)

**No feature uses AI yet:** there is no endpoint, nothing is proposed or stored, and the app is unchanged. The backend
has a provider interface, a Gemini REST implementation (Interactions API, `store: false`, JSON checked against its
shape, no retry) and limits around it. It has only been tested against mocks; it has never called Google.

It is **off by default** and needs both `TRIPSYNC_AI_ENABLED=true` and `GOOGLE_GEMINI_API_KEY` (backend only). Settings
and defaults are `tripsync.ai.*` in `application.yml` (model `gemini-3.5-flash-lite`). The request, token and
concurrency limits are in memory and per instance: **they are not a spending cap**. Do not enable it for users:
see the release blockers in `PLAN.md`.

## Candidate places (Phase 12.3B, approved for development; live validation not authorized)

Backend only: no endpoint, no frontend, nothing stored, no AI call. `CandidateService` finds places for a trip's
destination from six interests (landmarks, museums, food, nature, shopping, nightlife) within 8 km: the city is
resolved inside the trip's country (ambiguous names are refused), Geoapify Places is queried once per interest, and
results are filtered, de-duplicated against the trip's non-cancelled activities, ranked by fixed editorial weights plus
proximity (no popularity claim) and balanced across interests. A place without its own provider attribution is
rejected. It is **off by default** (`TRIPSYNC_CANDIDATES_ENABLED=true` plus `GEOAPIFY_API_KEY`).

Daily Geoapify credits (all configurable, checked together at startup): search 1300, routing 1100, planning 300,
reserve 300. A generation costs at most 6 credits; each user may spend 30 a day. These counters are in memory and per
instance: **they are not a spending cap**; set budget alerts with the providers. Tests never use real credentials
(`TestProviderGuard`). Live validation programs exist but need explicit approval: see `docs/live-validation-12.3B.md`.

**Phase 12.3C.1 live Geoapify validation (run 2026-12-09, 40 of 40 authorised credits, no Gemini):** the contract held
(40 answers, attribution on 630 of 630 places, 8 of 8 destinations resolved, filter and categories accepted), but
Geoapify returns the 20 places *nearest the centre*, so landmarks are dominated by memorials and the best-known sights
are absent; 15% of places are unnamed. Verdict: contract GO, candidate quality NO-GO for Gemini validation and Phase 12.4
until the retrieval/ranking fixes proposed in the report are decided. Credit consumption still has to be read on the
Geoapify dashboard. Report: `D:\tmp\tripsync-phase-12.3C.1-report.md`; evidence: `D:\tmp\live-geoapify-12.3C1\`.
Nothing in the application changed.

**Phase 12.3C.1B (offline only, no provider request, no credit):** quality gates are now written in
`docs/live-validation-12.3B.md` (section 3) and PLAN.md. Only 18 of 86 independent reference places are in the saved
answers, so the shortfall is a *retrieval* failure (our request orders by distance and asks for 20), not a ranking one.
The candidate ranking was refined (`RankingStrategy`: minor memorials and artworks without a Wikipedia or heritage
signal weigh less, a small documentation tie-breaker that is not popularity, less weight on nearness, a soft
geographic cap); it lowers the share of minor memorials and keeps recall, but manual relevance stayed near 65%. Offline
tools: `CandidateReplay`, `CandidateEvaluation <raw-dir> <out.md> [--lists <lists.md>]` and `--bench` (test tree, no
network). A bounded retrieval experiment (at most 40 credits) is designed in `D:\tmp\tripsync-phase-12.3C.1B-report.md`
and **not run**. Gemini validation and Phase 12.4 stay blocked.

**Phase 12.3C.1C (offline only, no provider request, no credit):** a harness for the bounded retrieval experiment (4 phases,
37 credits worst case, cap 40) was built in the test tree and verified against local fixtures. It is dry-run by default;
live execution needs an explicit approval variable, a hand-read remaining quota of at least 340, a dashboard confirmation
after each phase, one request per second and no retries, and it stops for good at the first anomaly. An offline evaluator
compares variants against the frozen reference lists (source and final recall, landmarks and museums separately) and writes an
anonymous relevance sheet. Commands and rules: `docs/live-validation-12.3B.md` section 4. **Not executed; awaiting approval.**

**Phase 12.3C.1D (live, Paris only, 1-2 credits counted):** the first request (L1: targeted categories, `named`, proximity
bias) returned 20 usable places (usable 40% to 100%, no minor memorials, landmark source recall 14% to 29%, all within
500 m of the centre); the second (L2, no bias) timed out and the harness stopped for good as designed. Phase 1 was not
executed, nothing else was sent, and no variant comparison, quadrant result or decision exists yet. The dashboard
consumption (expected 41 or 42 used) is awaiting confirmation. Report: `D:\tmp\tripsync-phase-12.3C.1D-paris-report.md`.
Gemini validation and Phase 12.4 stay blocked.

**Phase 12.3C.1D recovery (offline, no request):** the experiment harness gained a 30 s experimental deadline, a streaming
size cap, per-request latency and one explicitly authorised recovery after a transport timeout (Paris L2 only, at most
12 more credits, second authorisation, fresh dashboard reading, original evidence preserved, a second timeout is final).
It has **not been executed**; see `docs/live-validation-12.3B.md` section 5. Gemini validation and Phase 12.4 stay blocked.

**Phase 12.3C.1D recovery executed (Paris, 2 additional credits at most):** the L2 retry succeeded (20 places, 18.9 s) and
the next request (L3, limit 40, no bias) returned an empty answer after 20.1 s, so the experiment stopped for good as
designed (4 of 10 Paris requests; no further recovery exists). Without the proximity bias, current categories reached
3 of 7 landmark references (baseline 1, targeted+bias 2), spread over 7.5 km with 100% usable places, but the filter-only
order is undocumented and the request takes about 19-20 s. Nothing is adopted (one city, human relevance pending). The final
dashboard reading (expected 42 or 43 used) is awaiting confirmation. Report: `D:\tmp\tripsync-phase-12.3C.1D-paris-report.md`.
Gemini validation and Phase 12.4 stay blocked.

**Phase 12.3C.1E (research only, no request, no credit):** the Geoapify retrieval experiment is closed as incomplete and
inconclusive (evidence and ranking kept). A documentation-based comparison of complementary sources found Wikidata
(CC0, storable, stable ids, multilingual labels) the only viable candidate, to be used as a per-destination snapshot, not a
live query (the Wikidata query service is migrating backends). Recommendation: Geoapify + Wikidata hybrid after one bounded
experiment of at most 20 requests, or a reduced AI scope if it fails. Nothing was implemented. Report:
`D:\tmp\tripsync-phase-12.3C.1E-report.md`. Gemini validation and Phase 12.4 stay blocked.

**Phase 12.3C.1F (free public endpoints, 8 of 20 allowed requests, 0 Geoapify credits):** a bounded experiment with the
Wikidata Query Service v2 (and Wikipedia geosearch as a separate, non-CC0 fallback arm) for Paris, Lisbon, Kyoto and Óbidos.
Pooled landmark recall over the three large cities was 54.2% (13 of 24 exact matches, below the 60% gate; Geoapify's
first-run answers had 8.3%), museums 83.3%, with 20/20 usable places, valid QIDs and coordinates, multilingual labels and
1 to 2.4 s per request; Kyoto drove the shortfall (likely a generic class list without temples and shrines). Human relevance is
still unassessed. Recommendation: the hybrid with Wikidata destination snapshots (never live queries), conditional on the same gates
and a human review, with a reduced AI scope as the defined fallback. Nothing was implemented. Report:
`D:\tmp\tripsync-phase-12.3C.1F-report.md`. Gemini validation and Phase 12.4 stay blocked.

**Phase 12.3C.1G (implemented and tested offline; NOT validated; no provider request, no credit, no Gemini, no new
dependency):** the Geoapify + Wikidata hybrid. A versioned, culturally inclusive class policy (`wd-classes-1`: museums,
monuments, castles, palaces, Buddhist and Hindu temples, Shinto shrines, mosques, synagogues, churches, monasteries,
archaeological sites, squares, gardens, towers; excluded: hotels, administrative entities, settlements and ancient cities,
utilities, stations, zoos) written by rule with no landmark in it, every class identifier read on its official Wikidata page.
Flyway `V17` (V11 was taken) widens `activities.location_source` to `WIKIDATA` and adds `destination_snapshots` and
`snapshot_places` (structured CC0 data only, never Geoapify data) with one transaction for activation, a partial unique
index per status and a regression guard: a failed or refused refresh leaves the active snapshot untouched. A manual command
(`SnapshotCli`: `refresh`, `--dry-run`, `print-query`, `status`; no endpoint, scheduler or background job; the
`WIKIDATA_USER_AGENT` comes from the environment and is never printed or stored) builds snapshots; freshness is 30 days
and the maximum stale age 180. Candidate retrieval reads the snapshot from the database only (never Wikidata on a user
request), joins it to the landmark and museum pools, deduplicates by QID and by name and distance, leaves the Geoapify
requests and credits unchanged, and says `landmarkCoverage = LIMITED` when no usable snapshot exists. The frontend accepts
saved `WIKIDATA` locations. The original frozen reference lists are untouched; a held-out set was written before any new
response. The final live acceptance (14 requests, dry run, no Geoapify) is prepared and **not run**: it needs approval, the
gates are unchanged and the fallback if it fails is B (reduced AI scope). Details: `docs/hybrid-candidates-12.3C.1G.md`;
report `D:\tmp\tripsync-phase-12.3C.1G-report.md`. Gemini validation and Phase 12.4 stay blocked.

**Phase 12.3C.1H (final acceptance prepared; the live run has NOT happened; no provider request, no Gemini):** technical
verification passed (backend 5,245 tests, frontend 3,898 with `--runInBand`, Flyway from scratch and V16 to V17). The
14-request Wikidata run was refused by the session's privacy guard (the authorised contact is a personal address), so the
owner has to start it: set `WIKIDATA_USER_AGENT` and run `D:\tmp\live-wikidata-12.3C1H\run-acceptance.sh` from Git Bash.
Review fixes: cross-provider duplicates are also matched on Wikidata labels in any language, and the evaluator is stricter.
Open before relying on the hybrid: the gates, the human relevance review, duplicates that differ in wording, museum-classed
sights absent from landmarks-only requests, and a selection that drops some far but famous landmarks. Report:
`D:\tmp\tripsync-phase-12.3C.1H-report.md`.

**Phase 12.3C.1H final offline refinement (tested offline; still NOT validated):** museums that are also sights can appear
in a landmarks request (Flyway `V18`), ranking `significance-2` relies less on nearness and more on documented
significance while keeping places of both providers, near-identical names are deduplicated conservatively, snapshot
integrity checks are stricter, and an unwired validator for future AI answers exists. This supersedes the run folder above:
use `D:\tmp\live-wikidata-12.3C1H-r2\run-acceptance.sh`. Details: section 7 of `docs/hybrid-candidates-12.3C.1G.md`;
report `D:\tmp\tripsync-phase-12.3C.1H-final-refinement-report.md`.

**Phase 12.3C.1H live acceptance (run by the owner on 2026-12-11, evaluated offline): INCOMPLETE until the human relevance
review.** All 14 Wikidata requests completed (dry run, nothing written). On hand-verified matches over the 10 held-out
destinations, landmark recall is 54/76 (71.1%) in the source and 51/76 (67.1%) in the final set, museum recall 20/21
(95.2%) in both; the other measurable gates pass. The gates are pooled: final landmark recall is below 60% in Prague,
Rome, Porto and Reykjavik. Pending: at least 144 of 180 rows labelled relevant in
`D:\tmp\live-wikidata-12.3C1H-r2\relevance-review.html`. Gemini validation, 12.3C.2 and 12.4 have not started.

**AI-assisted relevance assessment (2026-12-11), not independent human validation:** 168 of 180 rows relevant (93.3%,
threshold 80%) with the existing scorer. The human relevance gate stays pending, so the formal verdict stays INCOMPLETE.
Recommendation: keep the hybrid provisionally; no production release and no Phase 12.4 until the human review.
**Phase 12.3C.2 (Gemini smoke test: at most 5 requests, synthetic data) is prepared and not run**; it needs explicit
approval.

**Phase 12.3C.2 Gemini smoke test (run 2026-12-11): NO-GO.** Five requests to `gemini-3.5-flash-lite` with synthetic data,
no retry: four succeeded with valid references; the fifth (60 candidates) failed with a provider `SERVER_ERROR`, so the
largest input is unverified. AI remains disabled. The free tier may not serve users in the EEA, Switzerland or the UK.
Report: `D:\tmp\tripsync-phase-12.3C.2-report.md`. Phases 12.3C.3 and 12.4 have not started.

**Phase 12.3C.2A recovery (2026-12-11):** the original run stays NO-GO (4 of 5). One further request repeating only the
60-candidate case succeeded, so every smoke scenario has now passed once; reliability is not measured and the cause of the
first failure is unknown. Failed provider calls now record safe diagnostics (status codes and identifiers only). The
Phase 12.3C.3 model evaluation (12 frozen scenarios, 24 requests, compared with a non-AI baseline) is prepared and **not
run**. AI remains disabled. Report: `D:\tmp\tripsync-phase-12.3C.2A-report.md`.

**Phase 12.3C.3 suggestion evaluation (2026-12-11): INCOMPLETE.** The run stopped after 4 of 24 requests: 2 answers
accepted and 2 HTTP 503 errors from Gemini (stop rule, no retry). Suggestion quality is not measured. AI remains disabled
and Phase 12.4 has not started. Report: `D:\tmp\tripsync-phase-12.3C.3-report.md`.

**Phase 12.3C.3A (2026-12-11): resilience, fallback and one rerun.** The rerun of the same frozen specification sent 15 of
24 requests: 13 accepted, 2 HTTP 503, stopped by the same rule. **Still INCOMPLETE**: no verdict on quality and no human
comparison. Added offline, none of it exposed by an endpoint: a circuit breaker around the provider
(`tripsync.ai.circuit.failure-threshold` 3, `cooldown` 30s, `max-cooldown` 5m; no retry), a deterministic suggestion
component with stricter suggestion rules and an AI/deterministic origin, and a snapshot `import` command for answers saved
earlier (`SnapshotCli import`; dry run of the 14 saved answers accepted, nothing written to any real database). AI remains
disabled. Report: `D:\tmp\tripsync-phase-12.3C.3A-report.md`.

**Phase 12.4A (2026-12-11): itinerary suggestions (backend only).**
`POST /api/v1/trips/{tripId}/itinerary-suggestions` with `{"dates": [1-3 trip dates], "pace": "relaxed|balanced|intensive",
"interests": [1-5], "language": "en" (optional)}` returns places to look at, per day. Any member. The choice is
deterministic (`origin: DETERMINISTIC`); no AI is involved and nothing is saved or changed. It needs candidate retrieval
(`TRIPSYNC_CANDIDATES_ENABLED=true` and `GEOAPIFY_API_KEY`), otherwise 503; the existing planning credit limits apply.
Stored Wikidata snapshots add landmarks and museums. There is no screen yet. Report:
`D:\tmp\tripsync-phase-12.4A-report.md`.

**Phase 12.4B (2026-12-11): applying suggestions (backend only).**
The generation answer now gives each suggestion an `id` and, unless nothing was suggested, a `proposal`:
`{"token", "expiresAt", "itineraryBasis"}`. To add some of them to the itinerary:

```
POST /api/v1/trips/{tripId}/itinerary-suggestion-applications
{"proposalToken": "<proposal.token>", "suggestionIds": ["s1", "s3"], "idempotencyKey": "<new UUID>"}

200 {"proposalId": "<uuid>", "activities": [{"suggestionId": "s1", "activityId": "<uuid>"}, ...]}
```

Nothing about a place can be sent: names, positions, categories, dates and credits come from the token (encrypted and
authenticated, bound to the user and the trip, valid 30 minutes). All selected suggestions become untimed `PLANNED`
activities after the ones each day already has, or none does; open clients get one `itinerary` change. A proposal
applies once. Repeating the same request returns the first answer; send the same `idempotencyKey` after a timeout or a
5xx. Refusals are problem+json with `code`:

| Status, code | Meaning | What to do |
| --- | --- | --- |
| 400 `invalid_proposal` | changed, another user's or trip's, or sealed with another key | generate again |
| 410 `proposal_expired` | older than its validity | generate again |
| 409 `itinerary_changed` | activities, dates or destination changed | generate again |
| 409 `duplicate_place` | a selected place is in the itinerary | generate again |
| 409 `proposal_already_applied` | applied under another key | reload the itinerary |
| 409 `idempotency_conflict` | the key was used for another request | use a new key |
| 409 `activity_limit_reached` | more than 500 activities | select fewer |

400 (body or unknown suggestion) and 404 (not a member) are as elsewhere. No provider and no AI is called. The server
stores no proposal and no provider data for it, only ids and a hash of applied requests (migration V19).
Settings: `SUGGESTION_PROPOSAL_TTL` (1m to 24h) and `SUGGESTION_PROPOSAL_SECRET` (at least 32 characters; without it a
restart or another instance refuses earlier proposals). Report: `D:\tmp\tripsync-phase-12.4B-report.md`.

**Phase 12.5 (2026-12-11): suggested activities in the app.**
The Itinerary tab has a quiet **Suggest activities** button beside *Add activity* on every day. It opens a dialog (the
same kind as *Optimize day*; no new tab or screen). Nothing is asked until **Find suggestions** is pressed, and
changing a choice asks nothing: 1 to 3 days of the trip (not necessarily consecutive; the day being looked at is
chosen first), a pace (relaxed 2, balanced 3, intensive 4 places a day) and 1 to 5 of the 6 interests, with the most
suggestions said before asking. The answer is listed by day and part of the day, every row ticked, with *Select all* /
*Deselect all*, a count, and **Add N activities**. The list says that parts of the day are only a guide, that opening
hours were not checked, and that the choice is made by simple rules (never "AI"); limited or old landmark coverage,
sparse results and interests without places are said briefly. Adding sends only `proposalToken`, `suggestionIds` and an
`idempotencyKey` (a new UUID for each confirmation; the identical request when an unknown outcome is retried with
*Try again*). Nothing is created before the server confirms, the itinerary is read again (and the live event
reconciles), and a toast says how many were added. The proposal token lives in the dialog's memory only: never in
storage, the query cache, an address or a log. While an application runs the dialog cannot be closed or changed; every
refusal of the backend has its own wording and, where it makes sense, an explicit *Suggest again*. Code:
`frontend/src/api/suggestions.ts`, `frontend/src/features/suggestions/`. Report:
`D:\tmp\tripsync-phase-12.5-report.md`.

**Phase 12.5.1 (2026-12-15): final polish of the suggestions dialog.**
Targeted refinements only. Paces show their places a day ("Relaxed (2 per day)"); unselected days, paces and
interests have a quiet neutral outline while selected ones keep the teal fill and a tick; the review note reads
"Suggested times are flexible. Opening hours are not verified." with the rule-based origin as its own small caption;
the subtitle names the country ("Lisbon, Portugal"); there is one loading indicator and the dialog keeps its size
from the choices to the wait; days are headed by their number in the trip ("Day 1", "Day 3", "Day 4" when days are
not consecutive); once three days or five interests are chosen, the count line says why the others are off and the
disabled options point to it (`aria-describedby`, `accessibilityHint` on native). The proposal token is still in
memory only. One backend fix: a Wikidata place excluded because the trip already has it under another language's name
now also passes on its Wikidata id, so the same monument from Geoapify is not offered under a different name
(`CandidateRules`, regression test in `CandidateRulesTest`). Report: `D:\tmp\tripsync-phase-12.5.1-report.md`.

**Phase 12.5.2 (2026-12-15): itinerary interaction refinements.**
"Suggest activities" (outlined) and "Add activity" (filled) now share height, width, radius and type, sit beside the
day heading on wide screens and split the width on phones (stacking at 320 px or with large text); `Button` has an
optional `icon`, other buttons are unchanged. Planned activities without a time can be reordered by a compact drag
handle (mouse, touch, keyboard: Space lifts, arrows move, Space drops, Escape cancels; screen readers get Move
up/Move down actions, and the card menu keeps its Move up/Move down). Completed and cancelled activities keep their
positions, timed ones stay chronological, nothing changes day, time or status. A drop shows the new order and map
numbers at once and sends one request to the existing `PUT /trips/{id}/activities/order`; on failure, conflict or an
uncertain outcome the server's order is shown again. Routes become stale as before and are never recalculated by a
drop. No new dependency (React Native `PanResponder` and `Animated`). One backend fix: the order endpoint checked the
set of ids but not the order, so two simultaneous reorders of a day silently overwrote each other; it now accepts an
optional `expectedActivityIds` and answers 409 `itinerary_changed` if the day's order is no longer the one the client
saw (requests without it behave as before). Native touch has not been tried on a device. Report:
`D:\tmp\tripsync-phase-12.5.2-report.md`.

**Phase 12.6 (2026-12-15): integration and final QA of Phase 12.**
Refinements: a conventional six-dot drag grip that is a full 44 px target on the web too, completion boxes and titles
aligned between movable and fixed rows, both day actions disabled while an order is saved, menu ordering that follows
the drag rules (only planned, untimed activities move; completed and cancelled keep their places), a keyboard-moved
row kept in view, and announcements for a drag cancelled by someone else's edit and for the result of a
screen-reader move. The four raw ESLint errors in the Jest setup files are fixed with test-environment globals for
those two files only.

Integration was exercised end to end against the real backend (real security chain, JWT validation against a local key
set, real Flyway schema) on a fresh isolated PostgreSQL database, with a local double of the place provider and a
synthetic Wikidata snapshot: 61 HTTP checks with the real contracts and 30 browser checks with the exported app
(generation, snapshot retrieval, exclusion of places the trip already has across providers and languages, sparse and
empty results, provider failure and quota, partial and full application, idempotent retry, expiry, restarts with a
stable and an ephemeral proposal secret, concurrent changes, lost membership, the activity limit, ordering with
`expectedActivityIds`, simultaneous reorders, SSE between two signed-in clients, request limits, credential-free
logs, no route calculation). Two defects were fixed: the handle was 32 px wide on the web, and applying a proposal
took the trip lock before refusing an invalid token (now refused first, with a regression test). Results: frontend
4103 tests, backend 4326 offline and 5425 with PostgreSQL, TypeScript, Expo lint, raw ESLint and Prettier clean.

Not claimed as verified: native touch on Android and iOS, screen readers, two real devices with real accounts, a real
destination with few places. What the owner has confirmed in the real environment (14 Wikidata snapshots imported, real
deterministic suggestions for Lisbon, their application to the itinerary, drag and drop feels good) is recorded in the
report separately from the automated results. Still open: the independent human
assessment of candidate relevance, Geoapify's written licensing clarification, the deferred Gemini quality evaluation
(AI stays off) and production readiness work. The suggestions are rule-based, never described as AI-generated.
Report: `D:\tmp\tripsync-phase-12.6-report.md`.

To try it locally you need the backend with candidate retrieval on (`TRIPSYNC_CANDIDATES_ENABLED=true` and
`GEOAPIFY_API_KEY`, which spends real Geoapify credits on each generation), migrations up to V19 and the saved Wikidata
snapshots imported; see the report's section "Development setup". Gemini stays off.


## Production deployment (Phase 13.2, awaiting approval)

TripSync is a portfolio project with a **zero recurring cost** requirement. The paid-VPS architecture of Phase 13.1 is
superseded by three layouts that use the same backend image and the same code; only configuration differs (A and B are
Oracle-based; **C, Northflank + Aiven, is now the preferred architecture; Oracle compatibility is kept but Oracle is no longer a dependency**). Nothing is
deployed yet and nothing here is a production-readiness claim (see "Limits" at the end of this section).

| | Architecture A (preferred) | Architecture B (low-memory fallback) |
| --- | --- | --- |
| Frontend | Vercel Hobby, static Expo export (already deployed) | the same |
| VM | Oracle Cloud Free Tier, `VM.Standard.A1.Flex` (ARM64), about 4-6 GB RAM | the same family, 1-2 GB RAM (1 OCPU / 1 GB may be all that is available) |
| Containers | backend + Nginx + PostgreSQL 17 (Docker Compose) | backend + Nginx |
| Database | local container, named volume, never published | external PostgreSQL over verified TLS (provider not chosen yet) |
| Auth | Supabase Auth (external) | the same |
| Compose profile | `COMPOSE_PROFILES=local-db` | none |

The browser talks to the backend **directly over HTTPS** (`EXPO_PUBLIC_API_URL`); nothing is proxied through Vercel.
Gemini stays off: `docker-compose.prod.yml` hard-codes `TRIPSYNC_AI_ENABLED=false`.

### What was added

| Path | Purpose |
| --- | --- |
| `backend/Dockerfile`, `backend/.dockerignore` | Java 21, multi-stage (Maven Wrapper build stage, JRE-only Alpine runtime), `linux/amd64` and `linux/arm64` from one file, non-root uid 10001, layered jar, graceful shutdown, health check, OCI labels. Base images pinned by digest. |
| `docker-compose.prod.yml` | backend, Nginx, optional `db` (profile `local-db`); two networks (`edge`, and `data` which is `internal`), read-only root file systems, dropped capabilities, memory/CPU limits, log rotation, restart policies, health-based start order. Only Nginx publishes ports. The development `docker-compose.yml` is untouched. |
| `deploy/nginx/` | `nginx.conf` and the server template: TLS, redirect, REST proxy, SSE location, limits, hidden Actuator. |
| `deploy/production.env.example`, `deploy/profiles/*.env` | every variable name with placeholders only; sizing profiles for Architecture A (4 GB) and B (1 GB). |
| `deploy/scripts/` | `build-image.sh` (exact tag `<version>-<git sha>`), `make-test-cert.sh` (disposable test certificates only). |
| `deploy/tests/` | the integration tests and measurement tooling described below (Linux + Docker). |
| `backend/.../config/ProductionConfigGuard` | refuses to start the `prod` profile with unsafe or incomplete configuration. |
| `frontend/scripts/check-public-env.mjs`, `scan-export.mjs`, `vercel.json` | build-time check of the public variables, scan of the export for credentials, rewrite and header rules. |

### Build and run

```bash
# 1. Image (exact, traceable tag; refuses a dirty backend/ tree). Add PLATFORMS=linux/amd64,linux/arm64 and PUSH=<registry/name> to push a multi-arch image.
deploy/scripts/build-image.sh                      # -> tripsync-backend:<version>-<sha>

# 2. Configuration (placeholders only in the repository; the real file stays on the server, mode 600, git-ignored)
cp deploy/production.env.example deploy/.env.production      # fill in every CHANGE_ME
# Architecture A:  --env-file deploy/.env.production                                  (COMPOSE_PROFILES=local-db, DB_HOST=db, DB_SSL_MODE=disable)
# Architecture B:  --env-file deploy/.env.production --env-file deploy/profiles/vm-1gb-external-db.env
#                  and DB_HOST=<provider host>, DB_SSL_MODE=verify-full in the first file

# 3. Certificates: fullchain.pem and privkey.pem in NGINX_CERT_DIR (real ones are a later phase; deploy/scripts/make-test-cert.sh makes disposable ones)
docker compose --env-file deploy/.env.production -f docker-compose.prod.yml config   # fails and names any missing variable
docker compose --env-file deploy/.env.production -f docker-compose.prod.yml up -d
docker compose -f docker-compose.prod.yml ps                                          # backend becomes "healthy" once Flyway has finished
```

**Environment variables** (names only; see `deploy/production.env.example`). Mandatory, no default, startup refused if
missing: `TRIPSYNC_IMAGE`, `DB_HOST`, `DB_SSL_MODE`, `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `SUPABASE_URL`,
`SUPABASE_PUBLISHABLE_KEY`, `CORS_ALLOWED_ORIGINS`, `API_SERVER_NAME`, `NGINX_CERT_DIR`. Optional: `DB_PORT`,
`DB_JDBC_OPTIONS`, `DB_POOL_MAX`, `DB_POOL_MIN_IDLE`, `GEOAPIFY_API_KEY`, `UNSPLASH_ACCESS_KEY`,
`TRIPSYNC_CANDIDATES_ENABLED`, `SUGGESTION_PROPOSAL_SECRET`, `JAVA_OPTS`, `SERVER_THREADS_MAX`, `SHUTDOWN_TIMEOUT`,
`BACKEND_MEM_LIMIT`, `BACKEND_CPUS`, `DB_MEM_LIMIT`, `DB_CPUS`, `PG_*`, `NGINX_MEM_LIMIT`, `NGINX_BIND_ADDRESS`,
`NGINX_HTTP_PORT`, `NGINX_HTTPS_PORT`, `API_HSTS_MAX_AGE`, `API_SSE_READ_TIMEOUT`, `LOG_MAX_SIZE`, `LOG_MAX_FILE`.

### The `prod` profile fails closed

`application-prod.yml` has no defaults for the database, Supabase or CORS, and `ProductionConfigGuard` runs before any
bean (so before a database connection) and refuses to start when:

- the database password, user, host or name is missing, or `DB_SSL_MODE` is anything but `verify-full`; `disable` is
  accepted only for a loopback or single-label host such as the Compose service `db` (`require`, `verify-ca`, `prefer`
  and `allow` do not verify the server and are refused);
- `CORS_ALLOWED_ORIGINS` is empty or contains a wildcard, `http://`, `localhost`, a path or anything that is not an exact
  `https://host[:port]` origin;
- `SUPABASE_URL` is missing or not https (JWKS validation is unchanged: ES256 only, issuer, audience, mandatory `exp`), or
  `SUPABASE_PUBLISHABLE_KEY` is missing or not a publishable key (the existing rules refuse secret and `service_role` keys).

Messages name the setting and never repeat a value. Other production settings: graceful shutdown (event streams are told
to reconnect first, then in-flight requests drain), forwarded headers trusted from the proxy only, 16 KB headers and 64 KB
bodies, no error detail in responses, HikariCP sized by `DB_POOL_MAX` (milliseconds; keep-alive 4 min, max lifetime
25 min), Flyway strict and forward-only (no clean, no out-of-order), and a **separate management port** bound to
127.0.0.1 of the container that exposes only `health` (probes on, no details). The public Nginx port serves
`/api/v1/**` only; `/actuator/**` is a 404 there. Flyway takes a PostgreSQL advisory lock: use a **direct** connection to
an external database, not a transaction-mode pooler.

pgjdbc 42.7 with `sslmode=verify-full` and no `sslrootcert` looks for `~/.postgresql/root.crt` (and `sslrootcert=system` is read as a file named `system` in this driver version, measured) and does **not** fall back
to the JVM trust store (measured: startup stops with "Could not open SSL root certificate file"). For an external
provider, mount its CA certificate read-only and set `DB_JDBC_OPTIONS=&sslrootcert=/path/in/container` (the image's public
CA bundle is `/etc/ssl/certs/ca-certificates.crt`; whether it suffices depends on the provider and is not verified here).

### Nginx and event streams

HTTP on 80 only redirects, answers the ACME HTTP-01 path (`/.well-known/acme-challenge/`, for later certificate issuance)
and `/healthz`; HTTPS on 443 uses `fullchain.pem` and `privkey.pem` from a mounted directory (TLS 1.2/1.3, no tickets, HSTS
with a configurable `max-age`, default 300 s until HTTPS is verified end to end). Unknown host names are rejected
(`return 444`, `ssl_reject_handshake`). `X-Forwarded-For` is replaced with the real peer address, never appended to.
`GET /api/v1/trips/{uuid}/events` has its own location: no proxy buffering or cache, no compression, `Connection` cleared,
a 120 s read timeout (heartbeats come every 20 s and a stream is closed by the backend after 30 minutes or at token
expiry), per-address limits of 25 concurrent streams and 20 requests/s with bursts, and the backend's own limits (5 per
user, 200 in all) unchanged. REST has a 60 s read timeout, 128 KB bodies (the backend's largest cap is 96 KB, suggestion apply), 40 concurrent
connections and 20 requests/s per address (429 above that). Only the methods the API uses are allowed. CORS is decided by the
backend (exact allow-list, no credentials); Nginx adds no CORS headers. An address behind a shared NAT shares the per-address
budget; if a CDN is put in front later, `real_ip` must be configured first.

### Low-memory feasibility (measured)

The real image, PostgreSQL 17, a cgroup memory limit with swap equal to the limit, and `--cpus 1`, on a native
`linux/amd64` Intel i7-8700K under WSL2 (cgroup v1, kernel 5.15). **Everything below is x86-64; none of it is a
measurement of an Ampere A1 core** (see "ARM64"). Workload: 30 users, 1,000 activities, 60 event streams, 16 concurrent
workers with think time for 60 s ("stress"; the CPU limit was saturated), or 10 users, 20 streams, 4 workers, about
70 requests/s for 90 s ("light"). No errors, no dropped stream and no OOM kill in any run listed.

| Container limit | Heap / metaspace / code cache | JIT | Start (Spring "Started") | Idle RSS | Peak RSS (stress) | Stress req/s, `GET activities` p95 | Peak RSS (light) |
| --- | --- | --- | ---: | ---: | ---: | --- | ---: |
| 512 MiB | 160 m / 136 m / 56 m | C1+C2 | 13.8 s | 306 MiB | 388 MiB | 168 req/s, 75 ms | 374 MiB |
| 512 MiB | 160 m / 136 m / 48 m | **C1 only** | **6.9 s** | **274 MiB** | **318 MiB** | **263 req/s, 32 ms** | **305 MiB** |
| 640 MiB | 256 m / 128 m / 48 m | C1+C2 | 14.0 s | 314 MiB | 407 MiB | 134 req/s, 136 ms | 377 MiB |
| 640 MiB | 224 m / 144 m / 48 m | C1 only | 7.1 s | 285 MiB | 325 MiB | 265 req/s, 33 ms | |
| 768 MiB | 320 m / 144 m / 48 m | C1+C2 | 14.2 s | 322 MiB | 393 MiB | 155 req/s, 84 ms | |
| 1 GiB | 512 m / 160 m / 64 m | C1+C2 | 14.1 s | 357 MiB | 435 MiB | 153 req/s, 81 ms | 414 MiB |

Further: 200 simultaneous event streams (the backend's cap) fit in 512 MiB (peak 351 MiB with C1 only) with no refusals and
first events after 0.8 s (p50) while 40 users wrote; a 5-minute soak at about 73 requests/s (21,868 requests, 0 errors) grew
by 30 MiB at most; a 384 MiB limit also survived the light workload (peak 297 MiB; below the range asked for, informational).
On the 1-OCPU limit C2 compilation competes with the requests: the C1-only setting halves start-up, lowers the peak by
about 70 MiB and raises stress throughput by 56 %, without removing any feature. Full GCs (4 to 15 per run, up to 240 ms)
are triggered by the code cache and metaspace thresholds, not by heap pressure (live set about 52 MiB).

Findings that matter for sizing: **heap is not the constraint, native memory is.** The same code run with a 192 MiB heap and
a 112 MiB metaspace cap stopped with `OutOfMemoryError: Metaspace` (exit code 3, container not OOM-killed) under load; 136 MiB
was enough. The idle floor of the JVM is about 275-310 MiB of RSS whatever the heap, so a limit below about 384 MiB is not
useful even if the light workload survives it.

**Verdict for a 1 OCPU / 1 GB VM: marginal, not production-ready.** Counting the backend at its 512 MiB limit, Nginx
(about 10 MiB), the Docker daemon and containerd (measured 164 MiB, 89 + 75, with one container on the x86 test host), and an Ubuntu 20.04 base with
the Oracle Cloud agent (**not measured; assumed 200-300 MiB**), the worst case reaches or exceeds the roughly 950 MiB the VM
exposes, and a realistic case (backend about 350 MiB) leaves about 150-200 MiB with no swap. That can serve a demo with a
handful of users at low traffic; it leaves no room for log bursts, package updates or a second process, and a 1-core ARM
host may be slower than the test host (unmeasured). 2 GB with the same image is a comfortable fallback; 4 GB or more is
Architecture A. Do not take this table as a capacity claim before the Phase 13.3 measurement on the real VM.

### Architecture C: Northflank Developer Sandbox + Aiven Free PostgreSQL (measured at 0.2 vCPU / 512 MB)

Newer infrastructure facts supplied by the owner (not verified by me against the providers): Oracle capacity is still
unavailable even at 1 OCPU / 1 GB; the preferred architecture is a Northflank Developer Sandbox service (`nf-compute-20`: 0.2
shared vCPU, 512 MB RAM, one always-on instance, Europe West/London, managed HTTPS ingress) with an Aiven Free PostgreSQL
(1 CPU, 1 GB RAM, 1 GB storage, **20 connections maximum**, PostgreSQL **18.7**). Same image, same code; there is **no Nginx
container**, the platform terminates TLS. Step-by-step instructions (GHCR image, service, variables, CA secret file, health check, deployment order including the
Vercel build, residual risks without Nginx) are in **`deploy/northflank.md`**; the variables are in
`deploy/profiles/northflank-aiven.env`; the least-privilege PostgreSQL roles are in `deploy/postgres/`. Nothing was deployed
and neither provider was contacted.

**Separate database roles.** Flyway authenticates as `tripsync_migrator` (`FLYWAY_USER`/`FLYWAY_PASSWORD`, its own direct
connection with the same verified TLS options) and the application as `tripsync_app` (`POSTGRES_USER`); without
`FLYWAY_USER` both use the runtime role (local development and Architecture A/B unchanged). The start-up guard refuses `avnadmin` for
either. `deploy/postgres/provision-roles.sql`, `migrator-grants.sql` and `verify-privileges.sql` set and check the privileges: the
migrator owns every object, the app role has DML only (no DDL, no TRUNCATE, no temporary tables, no access to
`flyway_schema_history`), and role connection limits (app 12, migrator 2) keep two overlapping instances plus Flyway inside the
20 connections. Measured on a disposable PostgreSQL 18.7 over verify-full TLS with a non-superuser administrator
(`run-integration.sh roles`, 45/45): migrations from empty applied as the migrator, normal CRUD through the API, 15 DDL and
history-write attempts refused, a later migration's table usable at once, the history readable by the app role only until
`migrator-grants.sql` is run the second time (right after the first deployment).

Measured locally with the real image, a **disposable PostgreSQL 18.7** (`postgres:18-alpine`), `--memory 512m` with swap equal
to the limit, **`--cpus 0.2`**, the C1-only profile, 20 threads, pool 8, the Supabase provider double. x86-64, WSL2.

| Run | Start ("Started") | Idle RSS | Peak RSS / cgroup | Throughput | p50 / p95 of reads | Errors |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| light (10 users, 20 streams, 4 workers, 90 s) | 36.5 s | 276 MiB | 308 / 332 MiB | 41.5 req/s (CPU 19.7 % of the 0.2 limit) | 25-31 ms / 76-79 ms; writes p95 180-200 ms | 0 |
| 200 streams (40 users writing, 90 s) | 40.5 s | 272 MiB | 338 / 418 MiB (68 MiB is reclaimable page cache) | 42.7 req/s | 21-26 ms / 72-79 ms; max 4.5 s | 0 |

All 200 streams opened with none refused or dropped; first event after 3.7 s (p50) / 6.1 s (p95). No OOM kill, no
`OutOfMemoryError`. Findings: (1) **the CPU, not the memory, is the limit**: the backend sat at the 0.2 ceiling, start-up is
5 times slower than with 1 CPU (37-41 s against 7 s), and there are 6 full GCs of up to 0.7 s per run, so a health check needs an
initial delay of at least 90 s; (2) memory fits 512 MB with about 90 MiB of margin at 200 streams, which is not much; (3) it
serves a demo of a handful of users, not load. Flyway and the application ran on PostgreSQL 18.7 without changes (the
migrations applied in the 37 s start-up above; the backend test suite on PostgreSQL 18 is listed under "Tests").

**Final production configuration, measured** (pool 6 / min idle 1, verify-full TLS to PostgreSQL 18.7 with `max_connections=20`, the two roles, 0.2 vCPU, 512 MiB):
start "Started" 37-38 s (healthy 44 s); light load 43 req/s, read p95 74-78 ms, peak RSS 309 MiB; 200 streams peak RSS 342 MiB, 0
refused or dropped, first event 4.5 s p50; the app role never held more than 6 connections; 0 errors, 0 OOM kills. Pool 8 and pool 6
give the same throughput, the CPU is the limit; production uses 6.

What changes without Nginx, and what is **not** verified:
- **Lost protections.** Per-IP request and stream limits, the 64 KB body limit and the method filter lived in Nginx. The
  application keeps Tomcat's 16 KB header and 64 KB form limits, 20 worker threads, a pool of 6 and authentication on every
  route except health; there is no application-level per-IP rate limit. Check whether the platform offers one.
- **Health check.** The platform needs an HTTP path on the public port: use `GET /api/v1/health` on 8080 (public by design,
  no details). The management port 8081 is loopback-only inside the container and is not reachable by the platform.
- **Forwarded headers.** `server.forward-headers-strategy=native` trusts `X-Forwarded-*` only from Tomcat's default internal
  ranges. The application never reads the client address or scheme, so an untrusted ingress address changes nothing today.
- **Event streams.** Tested locally with the backend reached directly (no proxy). Unverified: whether Northflank's ingress
  buffers `text/event-stream`, its idle and total timeouts (the backend sends a heartbeat every 20 s and closes a stream at
  30 min, clients reconnect), and its connection cap. Set the heartbeat below the ingress idle timeout once known.
- **Aiven TLS.** Use `DB_SSL_MODE=verify-full` and mount Aiven's project CA as a secret file, then
  `DB_JDBC_OPTIONS=&sslrootcert=/path/to/ca.pem` (pgjdbc does not use the Java trust store for `verify-full`: measured, the
  start-up fails without it). Pool 6 keeps two overlapping instances during a deploy (12) plus the Flyway connection under 20.
- **Unverified on the platform:** the actual CPU share under neighbours (a "shared" vCPU may be slower than the 0.2 cap I
  imposed), always-on behaviour, secret-file support, build from the Dockerfile, the Aiven CA/host/port, idle disconnects and
  the free-plan power-off rules.

### ARM64

The image is one multi-platform Dockerfile; the Maven stage runs on the build machine's architecture and only the JRE
stage is per target. Built and booted **under QEMU user emulation** on an AMD64 host (build, `uname -m` = `aarch64`,
Temurin 21 `aarch64`, application start, Flyway, health): the details and the emulated timings are in the Phase 13.2 report;
emulated speed says nothing about real Ampere performance, and no native ARM64 measurement exists yet.

### Tests

`deploy/tests/run-integration.sh [startup|modeA|modeB|browser|all]` (Linux with Docker Compose; everything is
disposable: containers `t132*`, test certificates, a Supabase provider double `fake-supabase.mjs`, ports on 127.0.0.1) checks
refusal of unsafe configuration, both architectures, TLS verification, Nginx, authentication and account isolation, CORS,
event streams and reconnection, persistence, database outage and recovery, graceful stop, network isolation, secrets in
image layers, and (with Windows Chrome via WSL interop) the cross-origin behaviour of a real browser. `deploy/tests/measure.sh`
and `load.mjs` produce the measurements above. No real provider is ever called, and no existing database is touched.

Results on the final image: start-up refusals 44/44; roles mode 45/45; architectures A and B, TLS, Nginx, authentication, CORS, streams,
persistence, outage, shutdown and network isolation 161 PASS / 0 FAIL; real Chrome 27/27. The backend suite (5,468 tests,
0 failures, 0 skipped) passes against **PostgreSQL 17 and against PostgreSQL 18.7** (`postgres:18-alpine`, the Aiven free
version), and `ProductionConfigGuardTest` has 48 tests. Frontend: `tsc` clean; the full Jest run had 4 files time out under
CPU contention and all 387 of their tests pass when run alone.

### Frontend (Vercel) review

`frontend/vercel.json` builds with `node scripts/check-public-env.mjs && npx expo export --platform web`. The check fails the
**next** Vercel build, naming variables only, unless `EXPO_PUBLIC_API_URL` is an https URL that is not localhost,
`EXPO_PUBLIC_SUPABASE_URL` is https, the Supabase key is `sb_publishable_...`, and no public variable looks like a secret
or a provider key. In a production bundle `src/api/config.ts` throws instead of falling back to `http://localhost:8080`
(the fallback exists only in development and tests, and does not reach the bundle). Rewrites send every application route
(deep links, `/auth/callback`, `/reset-password`, `/invitations/<id>`, `/trips/<id>`, refreshes) to `index.html`, and leave
missing files under `/_expo/`, `/assets/`, `/maplibre-gl/` or with an extension as real 404s. Static headers added:
`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options: DENY`, `Permissions-Policy`.

**Required at the later deployment phase (nothing live was changed in 13.2):** set `EXPO_PUBLIC_API_URL` in the Vercel
project before the next build (otherwise that build fails by design); add the Vercel origin to `CORS_ALLOWED_ORIGINS` and the
API host to the frontend's CSP; keep the Supabase redirect URLs and Google OAuth origins as documented above. **CSP
readiness:** the app needs `connect-src` for the API origin, the Supabase project (REST, auth, realtime not used) and the map
style/tiles/glyph host (OpenFreeMap by default), `img-src` for Unsplash and tile images, `worker-src blob:` for MapLibre,
`style-src 'unsafe-inline'` for React Native Web, and a `script-src 'self'` that still needs the inline bootstrap checked.
It was not enabled: a wrong CSP breaks sign-in or maps, so it needs the real hosts and a report-only trial first.

### Limits (not done in 13.2)

No Oracle VM, DNS, real certificate, external database, production Supabase/OAuth/SMTP change, backup automation, CI/CD,
persistent provider quota ledger or public release. Ubuntu 20.04 (the owner's choice) is past standard support: security
updates need Ubuntu Pro/ESM or an upgrade before launch, and Docker's package support for that release is unverified. The
in-memory provider limits remain per instance and are not spending caps (PLAN.md section 15).

## Makefile shortcuts

A root `Makefile` is a single entry point (needs GNU Make and Node.js; works on Windows, Linux and
macOS through `scripts/dev.mjs`). It does not run `pnpm install` or start Docker: do those first.

| Command                         | What it does                                                    |
| ------------------------------- | --------------------------------------------------------------- |
| `make help`                     | List commands                                                   |
| `make run`                      | Spring Boot + Expo Web together; Ctrl+C stops both              |
| `make run-backend`              | Spring Boot only (uses `./mvnw`, requires Java 21)              |
| `make run-frontend TAG=web`     | Expo Web only (`TAG` is `web` (default), `android` or `ios`)    |
| `make test`                     | Jest + `mvnw verify`                                            |
| `make lint`                     | `pnpm lint` + `pnpm typecheck`                                  |
| `make build`                    | Backend jar (`mvnw -DskipTests package`) + `expo export` (web)  |

If either process in `make run` exits, the other is stopped and the exit code is propagated.
Windows: install Make with `choco install make` or `scoop install make`.

## Useful commands

| Where    | Command                                                                  |
| -------- | ------------------------------------------------------------------------ |
| backend  | `./mvnw verify` (compile + tests)                                        |
| frontend | `pnpm start` / `pnpm web` / `pnpm android` / `pnpm ios` (dev server)     |
| frontend | `pnpm typecheck`, `pnpm lint`, `pnpm format:check` (`pnpm format` fixes) |
| frontend | `pnpm test` (Jest: the `native` and `web` projects)                      |
| database | `docker compose down` (keeps data) / `down -v` (wipes data)              |

Frontend tests cover pure functions, the API client and screens/navigation; there are no end-to-end tests.
They run in two Jest projects (`frontend/jest.config.js`): `native`, with React Native's test renderer, and `web`,
which renders `*.dom.test.tsx` with `react-native-web` in jsdom for ARIA, keyboard and focus behaviour
(`pnpm test --selectProjects web`). jsdom has no layout or CSS cascade, so it does not replace checking in a browser.

Baseline at the close of Phase 5:

| Suite                               | Result                                                  |
| ----------------------------------- | ------------------------------------------------------- |
| Backend, offline                    | 2607 passing (last validated)                           |
| Backend, with PostgreSQL            | 3210 passing, 0 skipped (last validated)                |
| Frontend (83 suites)                | 1972 passing: 1942 React Native environment, 30 web DOM |

After Phase 6.2: backend 2690 offline and 3329 with PostgreSQL 18.1 (0 skipped); frontend 83 suites, 1990 tests
(1960 React Native environment, 30 web DOM).

After Phase 6.3: backend 2819 offline and 3462 with PostgreSQL 18.1 (0 skipped); frontend unchanged.

After Phase 6.4: backend 2822 offline and 3465 with PostgreSQL 18.1 (0 skipped); frontend 87 suites, 2100 tests
(2061 React Native environment, 39 web DOM). Its manual tests passed against the real backend and Geoapify (reported
by the user, 2026-11-27), before the activity form was reordered. After the reordering: frontend 87 suites, 2103
tests (2064 and 39); backend unchanged; the new layout is not manually validated yet.

Phase 6.4 is closed (functionally and visually approved). One run once failed in `usernameChange.test.tsx` and was not
reproduced (possibly flaky). After Phase 6.5A: frontend 90 suites, 2175 tests (2110 and 65); backend unchanged.
With an empty Jest cache the first `useToast` and `confirm` tests can exceed the 5 s timeout.

After Phase 6.6 (final automated baseline, 2026-11-28): frontend 92 suites, 2220 tests (2150 React Native
environment, 70 web DOM); typecheck, lint, formatting and web export clean. The backend was not changed or run in this
phase; its last validated results are 2822 offline and 3465 with PostgreSQL 18.1 (0 skipped).

After the Phase 6.7B backend: backend 2997 offline and 3671 with PostgreSQL 18.1 (0 skipped);
frontend unchanged and not rerun.

After Phase 6.7C (final baseline): backend 2997 offline and 3671 with PostgreSQL 18.1 (0 skipped); frontend 96 suites,
2324 tests (2250 React Native environment, 74 web DOM). The backend was not changed in 6.7C. Its automated browser
checks ran in headless Chrome with a mock API and drawn images.

Phase 6.7C is visually approved. In the actual application the user confirmed real Unsplash search results, a saved
cover on the Overview and the mobile presentation of My Trips. Changing and removing a cover, pagination, error and
quota states, image load failure and the non-owner view have not been confirmed by hand.

Phase 6.6 is visually approved. Its browser checks ran in headless Chrome against a mock API; functional behaviour on
real devices, touch gestures, screen readers, Firefox and Safari has not been manually validated.

After Phase 6.8 (final Phase 6 web baseline, awaiting approval): backend 2997 offline and 3671 with PostgreSQL 18.1
(0 skipped), packaging verified; frontend 96 suites, 2334 tests (2259 React Native environment, 75 web DOM); typecheck,
lint, formatting (ignoring line endings) and web export clean.

- Fixed: an owner can now remove or replace a saved cover whose data the app rejects. Nothing of it is ever shown.
- The `failure 360` result was an error in the temporary browser script (it checked for the cards before the view had
  switched), not in the app.
- Browser checks ran in headless Chrome against a mock API at widths from 320 to 1920 px, with no live Unsplash or
  Geoapify requests. Nothing in 6.8 has been validated by hand.
- `pnpm audit` reports moderate `glob` and `minimatch` advisories in test and build tooling; not upgraded.

Still open before production:

- Native Android and iOS maps (deferred), CI/CD and deployment, real invitation email delivery.
- Provider quota counters are in memory per instance; persistent or distributed protection is needed.
- Unsplash+ licensing eligibility is not established; trip card images all load at once.
- Intermittent Jest failures noted above.
- Trip covers, before any public release: a published privacy policy, a licensing review, written confirmation on
  storing photo metadata, reliable download-event delivery and Unsplash Production approval.
- Geoapify's written confirmation, and a licence check for the map data and tiles (OpenFreeMap has no uptime
  guarantee).
- A privacy review: search text goes to Geoapify, and the tile provider sees network data and the area viewed.
- Real-device validation, including touch gestures (two-finger map movement, swiping the day strip).
- Screen reader, Firefox and Safari testing; no accessibility conformance claim is made.
- PostgreSQL 17 unverified; searched names and addresses are kept without a recorded source once their pin is gone.

The full list of technical debt and production requirements is in section 15 of `PLAN.md`.

After Phase 7.2 (awaiting approval): backend 3025 offline and 3760 with PostgreSQL 18.1 (0 skipped), packaging
verified; the frontend was not changed or run (last validated: 2334).

After Phase 7.3 (awaiting approval): backend 3053 offline and 3820 with PostgreSQL 18.1 (0 skipped), packaging
verified; the frontend was not changed or run.

After Phase 7.4 and its visual polish: frontend 102 suites, 2470 tests (2392 React Native environment, 78 web DOM);
typecheck, lint, formatting (ignoring line endings) and web export clean. The backend was not changed or run.

After Phase 7.5: backend 3065 offline and 3876 with PostgreSQL 18.1 (0 skipped),
packaging verified; frontend 105 suites, 2548 tests (2470 React Native environment, 78 web DOM);
typecheck, lint, formatting (ignoring line endings) and web export clean. Browser checks used a mock API.

After Phase 7.6: frontend 106 suites, 2607 tests (2527 React Native environment, 80 web DOM);
typecheck, lint and web export clean; formatting clean in the changed files. The backend was not changed or run.
Browser checks used a mock API.

Final Phase 7 baseline (7.7B, approved for development closure): backend 3067 offline and 3898 with PostgreSQL 18.1 (0 skipped), packaging
verified; frontend 109 suites, 2656 tests (2573 React Native environment, 83 web DOM); typecheck, lint and web export
clean; formatting clean in the changed files (6 untouched files differ only by line endings). 16 workflow checks in
headless Chrome against the packaged backend on a throwaway database, with a local token issuer in place of Supabase.
The final safety check then added 2 database tests and 1 frontend test, run only in targeted suites (31 database, 38
recovery tests passed); the full suites were not rerun. Closure is not release readiness: cancellation capacity
exhaustion and the other items in PLAN.md section 15 remain blockers, and manual validation is limited to what is
listed under "Expenses".

After Phase 8.2 (awaiting approval): backend 3068 offline and 3937 with PostgreSQL 18.1 (0 skipped), packaging
verified; the frontend was not changed or run.

After Phase 8.3 (awaiting approval): frontend 114 suites, 2787 tests (2696 React Native environment, 91 web DOM);
typecheck, lint and web export clean; formatting clean apart from the same 6 untouched files that differ only by line
endings. The backend was not changed, so its suites were not rerun (3068 offline, 3937 with PostgreSQL 18.1).
Browser checks ran in headless Chrome against the packaged backend on a throwaway database, with a local token issuer in
place of Supabase: 49 workflow checks, 6 width checks (320, 390, 768, 1024, 1440px) and 6 large-list runs. With 499
items on one development PC the list was fully mounted in under 0.5 s with no long task; with the CPU slowed 4 times it
took 2.3 to 2.9 s, with tasks up to about 220 ms when mounting, opening a menu or hiding items. Nothing in 8.3 has been
validated by hand, on a phone or with a screen reader.

After Phase 8.4 (approved): frontend 114 suites, 2799 tests in one full run (the section file was then adjusted
for lint and the checklist, member and `useProgressive` suites passed again: 13 suites, 359 tests); typecheck, lint
and web export clean; formatting clean apart from the same 6 untouched files. Twelve tests were added for the 8.3 gaps
(dialog answers after unmount, reordering while rows mount in batches, a late read during recovery, the shared
`useProgressive` as expenses and payments use it, cache reads after a member removal or an ownership transfer).
Headless Chrome against the packaged backend on a throwaway database: 49 workflow checks and 17 accessibility and
layout checks passed. Memoising the cards gave a modest gain on the 500-item list with the CPU slowed 4 times (menu
about 410 to 320-380 ms; mounting about 2.2-2.9 s to 2.1-2.6 s; hiding completed 0.3-0.4 s with tasks up to about
214 ms), within run-to-run variation; without throttling 499 items mount in 0.35-0.45 s with no long task. No
virtualisation. The backend was not changed or run. Still not validated by hand, on a phone or with a screen reader,
and the public-release blockers in PLAN.md section 15 are unchanged.

Backend database tests need Docker (Testcontainers) or a `tripsync_test` database set through `TRIPSYNC_TEST_DB_URL`,
`_USER` and `_PASSWORD`; without either they are skipped.

## Trip workspace

- All sections share one compact header (back arrow, trip name, destination, trip menu) and tab row, in a centred
  workspace of up to 1440 px that never moves between sections. The itinerary (list and map) fills the workspace; the
  other sections keep 1120 px content centred inside it.
- Days are chosen in one row: a horizontal strip (swipe or scroll; arrows at its ends on wide screens), each day with
  its weekday, date and a count in the corner, then the calendar button ("Jump to a date"). There is no month row; the
  day heading adds the year when a trip spans two years.
- Activity cards (UX.6): a box on the left completes a planned activity in one press (and plans it again); the "⋯" menu
  holds Edit, scheduling, Move up/down, a Status group (Planned, Completed, Cancelled) and Delete. Only Cancelled has a
  chip (struck through, no box); a completed card is the same size as a planned one, with its box checked and a grey
  marker number, as on the map. The time is on the
  line above the title; the location is left out when it only repeats the title.
- Web, wide: list (about 40%) and map side by side once the section is at least 900 px wide (a window of about 1211 px
  with a space-taking scrollbar), with the map staying on screen while the list scrolls. There, a located card's text
  selects its marker (pointer, Enter or Space) and a marker highlights its card; the box and the menu stay separate.
  Web, narrow: a List/Map switch at the top of the list, and a small map button on located cards that opens the map
  with that marker selected. On phones the trip's bar is hidden in the map view; the List/Map row stays at the top
  of the screen (sticky) as the way back, and the list keeps its place when you return.
- Insights is a one-line summary above the days (warnings, suggestions, "Showing x of y" when truncated) that expands
  in place; its row is reserved while loading ("Checking for insights…") and when empty ("No warnings or
  suggestions"). The trip-wide count and reload share that row ("13 in trip · 1 cancelled"). A map with nothing to show
  says why (nothing planned, or everything cancelled) rather than asking for locations. Selecting never asks for routes; "Show routes" does. Native apps show the list only.

## Trip covers

- The owner adds, changes or removes a cover from the trip's Overview. The search starts with the destination and runs
  only when asked; choosing a photo changes nothing until "Save cover".
- Covers show on My Trips cards and the Overview, each with "Photo by … on Unsplash". Without a cover, or when the image
  does not load, the teal fallback shows. Images come straight from Unsplash at the size needed.

## Web maps

- MapLibre GL JS (`maplibre-gl`, exact version in `frontend/package.json`) with OpenFreeMap's Positron style. No key
  and no uptime guarantee. `EXPO_PUBLIC_MAP_STYLE_URL` (https, read at build time) replaces the style.
- MapLibre's worker cannot be bundled by Metro: `frontend/metro.config.js` copies it from the installed package into
  `frontend/public/maplibre-gl/` on every start and export. The copy is not committed; nothing is maintained by hand.
- The attribution inside the map is required (OpenFreeMap, OpenMapTiles, OpenStreetMap): do not hide or cover it.
- Needs WebGL 2. The map provider receives the usual network data and which area is being viewed, never account,
  trip or activity data.

## Icons

Icons use [`@react-native-vector-icons/ionicons`](https://github.com/oblador/react-native-vector-icons)
14.0.0 with `expo-font` ~58.0.12, not `@expo/vector-icons`, which the Expo docs mark as to be
deprecated and not recommended ([Expo Vector Icons guide](https://docs.expo.dev/guides/icons/),
[migration post](https://expo.dev/blog/moving-away-from-expo-vector-icons)). The package loads its
font through `expo-font` at runtime, so it needs no config plugin and works in Expo Go and on web
(dynamic loading is supported on Expo SDK 52 and later; see its
[Expo setup guide](https://github.com/oblador/react-native-vector-icons/blob/master/docs/SETUP-EXPO.md)).
Current project: Expo SDK 58 (`expo` ~58.0.26).

## Configuration notes

- Backend profiles: `dev` (default) and `prod` (`SPRING_PROFILES_ACTIVE=prod`).
- The backend reads the repo-root `.env` automatically when started from `backend/`; real
  environment variables take precedence.
- `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` (a `sb_publishable_...` key only, never secret/service_role; required
  in `prod`) configure Supabase. Email verification is described in
  `docs/supabase-email-verification-check.md`.
- Email verification throttle (`tripsync.auth.email-verification.throttle.*` in `backend/src/main/resources/application.yml`):
  `per-user-per-minute` (30), `max-tracked-users` (10000), `global-concurrent` (20), `global-per-minute` (120).
  Allowed ranges: 1..300, 100..100000, 1..200, 1..10000; additionally `per-user-per-minute` x `max-tracked-users`
  must not exceed 1000000 (startup validation fails otherwise).
  Applied before every Supabase verification call; excess requests get `429 verification_throttled` with
  `Retry-After`. Counters are per backend instance (N instances allow N times the limits; there is no shared store).
- Place search (`tripsync.places.*`): `GEOAPIFY_API_KEY` is a backend secret; never put it in the frontend. Without
  it the application starts and search answers `503 place_search_unavailable`. Limits on requests to Geoapify (one
  credit each): 30 per user per minute, 200 per user and 1500 in all per sliding 24 hours, 4 per second, 4 at once.
  They are in memory per instance, reset on restart, and are not a spending cap. Tests never see the key
  (`backend/src/test/resources/config/application.properties`). Before commercial use, get Geoapify's written
  confirmation on storing results and review privacy: what is searched for is sent to Geoapify.
- Trip cover photos (`tripsync.unsplash.*`, Phases 6.7B and 6.7C): `UNSPLASH_ACCESS_KEY` is the Unsplash
  **Access Key**, a backend secret (no Secret Key or OAuth). Without it the application starts, saved covers are still
  served and can be removed, and search and choosing answer `503 cover_unavailable`. Owner only:
  `POST /api/v1/trips/{id}/cover/search` `{query, page}`, `PUT /api/v1/trips/{id}/cover` `{photoId}`,
  `DELETE /api/v1/trips/{id}/cover`; every trip response carries `cover` (or null). Limits on requests to Unsplash,
  per rolling hour or minute: 45 in all (searches stop at 41), 20 per user per hour and 8 per minute, 2 operations at
  once; choosing costs two requests. They are in memory per instance, reset on restart, and are not a guaranteed cap
  (the Demo limit is 50 an hour). Choosing a cover sends Unsplash's download event once, after saving; if that fails the
  cover stays and the event is lost. Wherever a photo is shown it credits the photographer and Unsplash with the links
  the API returns, and is loaded from the Unsplash URL. Tests never see the key. A live smoke test on 2026-11-28
  (3 requests) confirmed the response format; whether Unsplash+ photos can be returned is still not established.
  Before any public release: a published privacy policy, a licensing review, written confirmation on storing
  photo metadata, reliable download-event delivery and Unsplash Production approval.
- Outbound HTTP: `main` sets `jdk.httpclient.redirects.retrylimit=1`, because the JDK client otherwise sends a GET
  again by itself when a connection closes before any answer. Set it yourself if you start the application any other way.
- Username throttle (`tripsync.username.throttle.*` in the same file): `per-user-per-minute` (20),
  `max-tracked-users` (10000), `global-per-minute` (300). Allowed ranges: 1..300, 100..100000, 1..10000; global must be
  at least per-user, and `per-user-per-minute` x `max-tracked-users` at most 1000000. One budget is shared by username
  claim/change and invitation by username; excess requests get `429 username_throttled` with `Retry-After`. Counters
  are per backend instance, not distributed.
- Email invitation resend records the send (and applies a 60 s cooldown and the 30-per-hour limit) but sends no email
  until a real `InvitationNotifier` is installed. A user-bound invitation answers `409 invitation_not_resendable`.
- Database schema changes go in `backend/src/main/resources/db/migration` (`V1__name.sql`, ...).
  Hibernate only validates the schema (`ddl-auto: validate`).
- Migration V5 (invitation send events) needs a stop-and-migrate deploy: stop all pre-V5 backend instances before applying
  it, and only resume invitation create/resend once every instance runs V5-compatible code (no rolling deploy).
- Migrations V6 (usernames) and V7 (invitations bound to a user ID): deploy a V7-compatible backend before a frontend
  that expects the new invitation fields (`inviteeType`, `inviteeUsername`), and a backend that accepts invitation by
  username before a frontend that offers it. Do not run instances that create username invitations alongside older
  ones. Once user-bound invitations exist, do not roll back to code from before V7 support; rolling back to a version
  without username invitations also loses the cleanup of duplicate invitations on accept.
- Migration V8 (membership departures) is additive. Update all backend instances together: older ones remove members
  without recording the departure and accept invitations without checking it.
- Migration V12 (expenses) is additive: trips get a currency (EUR for existing ones) and an optional budget, plus
  the participant, expense and share tables. The expense and finance routes (7.3) need it.
- Migration V13 (settlements) is additive: one new table. Deploy the backend **before** the 7.5 frontend, which
  refuses a summary without the new fields; an older frontend ignores them.
- Migration V14 (cancellation tombstones) is additive. **Update every backend instance before deploying the 7.7B
  frontend**, and ship that frontend with it: the new backend refuses a settings write without `expected`, so an older
  frontend (also a cached one) can no longer change currency or budget until reloaded, and may meet
  `similar_settlement` without being able to confirm. A new frontend against an old backend cannot settle uncertain
  submissions.
- Migration V15 (checklists) is additive: two tables. It needs **PostgreSQL 15 or later** (`ON DELETE SET NULL` of
  one column). Older instances ignore the tables, and their member removals and trip deletions are handled by the
  database. Deploy the backend before the checklist screens.
- Migration V11 (trip cover) is additive. Deploy the backend before a frontend that offers covers.
- Migration V10 (activity location) is additive. Deploy the backend **before** any frontend that sends `place`: an
  older backend ignores it without an error, and an older instance that changes an address leaves the old location
  behind, so none should still be running by then.
