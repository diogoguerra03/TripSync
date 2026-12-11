# Phase 12.3B live validation — Geoapify run once (12.3C.1), Gemini NOT approved

The Geoapify harness was run once on 2026-12-09 with the user's approval (40 credits; report `D:\tmp\tripsync-phase-12.3C.1-report.md`). Any further run, and every Gemini run, needs the user's explicit new approval of each harness. Both programs live in the **test**
source tree, are not reachable from the application, have no endpoint, and default to a **dry run** that sends nothing.

Limits: Geoapify **40 credits** (public destinations only); Gemini **5 requests** (synthetic data only).

## Preparation (no network)

```
cd backend
./mvnw -B -o test-compile
./mvnw -B -o dependency:build-classpath -Dmdep.outputFile=target/cp.txt   # run with the JDK 21 of JAVA_HOME
JAVA="$JAVA_HOME/bin/java"
CP="target/test-classes;target/classes;$(cat target/cp.txt)"     # use ':' instead of ';' outside Windows
```

Output directories must be **outside the repository** and new or empty (a refusal otherwise).

## 1. Geoapify (max 40 credits)

1. Check the remaining credits on the Geoapify dashboard (the day's remaining credits must be ≥ 340: the harness
   refuses otherwise). The key comes only from the environment: `GEOAPIFY_API_KEY`.
2. Dry run (prints the plan, sends nothing):
   `"$JAVA" -cp "$CP" com.tripsync.places.GeoapifyLiveValidation --out D:/tmp/live-geoapify`
3. Live (only after approval):
   ```
   export TRIPSYNC_LIVE_VALIDATION_APPROVAL=geoapify-40-credits
   "$JAVA" -cp "$CP" com.tripsync.places.GeoapifyLiveValidation --live --remaining-credits <N> --out D:/tmp/live-geoapify
   ```
   8 destinations x (1 geocoding + 4 interests x 20 places) = 40 credits. Counted **before** each request, paced at
   ≥1.1 s, no retry; it stops at the first failure, malformed answer, or answer larger than asked.
4. Outputs: `raw/` (answers, key-scanned), `report.json`, `report.md`. The harness scans every output for the key.
5. Offline replay of the ranking over the saved answers (no network, no key):
   `"$JAVA" -cp "$CP" com.tripsync.planning.CandidateReplay D:/tmp/live-geoapify/raw D:/tmp/live-geoapify/quality.md`

Questions the run must answer (open points): does `/v2/places` return `datasource.attribution` (if not, **every**
result is rejected, see the report); the real shape of `place_id`; whether the structured `filter` JSON of the POST
body is accepted; whether the geocoder's English city names match the trip's `destination_city`; what a small town yields.

## 2. Gemini (max 5 requests)

1. Check quota and billing state in AI Studio by hand first. The key comes only from `GOOGLE_GEMINI_API_KEY` in
   the environment (never from `.env`).
2. Dry run: `"$JAVA" -cp "$CP" com.tripsync.ai.GeminiLiveValidation --out D:/tmp/live-gemini`
3. Live (only after approval):
   ```
   export TRIPSYNC_LIVE_VALIDATION_APPROVAL=gemini-5-requests
   "$JAVA" -cp "$CP" com.tripsync.ai.GeminiLiveValidation --live --quota-checked --out D:/tmp/live-gemini
   ```
   5 synthetic requests, 3 s apart, no retry, a hard counter refuses a sixth send. It stops on the first failure.
4. The report records, per request, reserved tokens against the usage the provider reports
   (`reservationHeldForEveryRequest`). A `false` means the reservation assumption is broken: stop and report.

The internal limits (daily tokens, credits) are **not spending caps**; set the provider-side budget alerts before any run.

Since 12.3C.1H the harness sends the hybrid model input (`CandidateSet.modelInput()` over synthetic fixtures: multilingual
names, an instruction-like name with limited coverage, a sparse stale set, 60 places). Prepared request sizes: 431, 1,341,
1,134, 976 and 7,607 bytes; the application would reserve 31,969 tokens in all (request bytes + 4,096 output each).

## 3. Candidate quality gates and how they are measured (fixed in Phase 12.3C.1B, before any further live answer is read)

A candidate set is acceptable for Gemini validation and Phase 12.4 only when ALL of these hold. Reference lists and
rubrics are frozen before a live experiment; they are never edited after its answers are seen.

| # | Gate | How it is measured (reproducible) |
|---|---|---|
| 1 | 100% valid provider responses | every answer parses (`GeoapifyCandidates`), expected shape, never larger than asked; any exception stops the run |
| 2 | 100% required attribution | every returned feature has its own `datasource.attribution`; a feature without it is rejected, nothing is invented |
| 3 | 100% correct destination resolution | the geocoded city is the intended one in the intended country (checked per destination against the reference list's city) |
| 4 | At least 80% candidate relevance | manual audit of the first 12 landmarks (first 8 where fewer) of each selected set, plus 6 of each other interest, for the representative cities. Rubric: *relevant* = a visitor planning sightseeing, eating, shopping or going out could plausibly add it as a stop for that interest; *not relevant* = plaque or minor memorial, infrastructure or office, advertising sign, a bare street object, an unnamed or mis-categorised place. The auditor writes the label before comparing strategies; the lists are produced by `CandidateEvaluation --lists` |
| 5 | At least 60% recall against independent reference lists | `backend/src/test/resources/candidate-eval/references.json` (10-11 well-known places per city, with aliases, written from general knowledge, never read by production code). Recall = references whose folded alias is contained in the folded name of a candidate. Reported twice: **source recall** (in the provider's answers: a miss is a RETRIEVAL failure) and **final recall** (in the selected set: a miss that is present in the source is a RANKING failure) |
| 6 | At least 15 usable candidates per 20 returned places, for applicable large-city pools | per interest and city, usable (parsed, named, attributed) places divided by returned; applicable = a city whose pool returned 20; a pool that returned fewer than 20 (a sparse destination) is judged on honesty instead (gate 10), never padded |
| 7 | Zero duplicate candidates in independently audited final sets | `CandidateEvaluation` audits every selected set with an algorithm other than the production one (same place id; same folded name within 150 m); any pair fails |
| 8 | Accurate credit accounting | credits counted by the harness before each request equal the dashboard's delta for the run (read before and after by hand); the cost model (1 credit per geocoding request, 1 per 20 places returned, rounded up per request) is confirmed |
| 9 | Zero invented places | every candidate's name, coordinates, place id and attribution appear in a saved provider answer (the evaluation holds the place index; a candidate without a source feature fails) |
| 10 | Sparse destinations handled honestly | a sparse destination returns what exists, is not padded, and large-city minimums (gates 4 to 6) are not imposed on it; it is reported with its actual counts |

Evaluation tools (test tree, offline, no network or key): `CandidateReplay` (top places per pool),
`CandidateEvaluation <raw-dir> <out.md> [--lists <lists.md>]` (source and final recall, composition, duplicate audit,
sensitivity, leave-one-city-out) and `CandidateEvaluation --bench` (timing).

Status after Phase 12.3C.1 / 12.3C.1B on the saved answers of 2026-12-09: gates 1, 2, 3, 7 and 9 hold; gate 5 fails
(source recall 20.9% of 86 references, so no ranking could reach 60%); gate 4 was 65% on the audited sample; gate 6 holds
for 23 of 28 applicable pools; gate 8 is unverified (dashboard); gate 10 holds. See the 12.3C.1B report.

## 4. Retrieval experiment harness (Phase 12.3C.1C) — built and tested offline, NOT executed

Live execution is **not authorised**. The harness lives in the test tree (`backend/src/test/java/com/tripsync/places/experiment/`);
production retrieval, the production budget and `GeoapifyCandidateProvider` are unchanged.

**Matrix (worst case 37 credits, hard cap 40, 4 phases, saved destination resolution reused, 0 geocoding):**
Phase 1 Paris (13): L1 targeted categories + `named` + proximity bias; L2 current categories + `named`, no bias; L3 targeted + `named`,
no bias, limit 40; L4 limit 60 control; Shopping; Nightlife; four quadrant requests (NE/NW/SE/SW). Phase 2 Lisbon (12): L1-L4, Shopping,
Nightlife, Museums, Food, Nature (named-condition checks). Phase 3 Kyoto (9): L1-L4, Shopping, Nightlife. Phase 4 Obidos (3): L1, L3.
Cost = 1 credit per 20 places, rounded up per request; every request is booked at its worst case before it is sent. A zero-result
answer has undocumented cost, so the ledger keeps a min-max credit range and the dashboard delta decides.
Quadrants are exact spherical squares clipped to the original 8 km circle: candidates outside the circle are dropped and counted, never kept.

**Safeguards:** dry-run by default; live needs `TRIPSYNC_LIVE_VALIDATION_APPROVAL=geoapify-retrieval-experiment-37-credits`, `GEOAPIFY_API_KEY`,
and a hand-read remaining quota `--measured-remaining` >= 340 (the plan allowance is never a substitute); ledger written before each send;
lock file; matrix hash and centres digest checked on every run; max one request per second (the CLI paces 1.1 s); no retries; the first
anomaly writes a terminal `STOPPED` (no continuation); a completed or attempted phase cannot be run again; a later phase is refused
until the previous one is confirmed against the dashboard (readings are validated; a typo is refused, not counted as a mismatch); an empty answer for a large city or any square, or any malformed, oversized, wrong-country, unattributed or out-of-area answer, is a stop; the 40-credit cap is global to the saved destinations (`experiment-started.marker` in the centres folder refuses a second experiment in a new output folder); the key is sent only to `https://api.geoapify.com`; interrupted runs are not resumed and are evaluated offline from what was saved.

**Commands** (from `backend`, `CP="target/test-classes;target/classes;$(cat target/cp.txt)"`, `$JAVA_HOME/bin/java`):

```
# dry run (no network, no key)
java -cp "$CP" com.tripsync.places.experiment.RetrievalExperiment --out D:/tmp/live-geoapify-12.3C1C --centres D:/tmp/live-geoapify-12.3C1/raw
# one live phase, ONLY after written approval
java -cp "$CP" com.tripsync.places.experiment.RetrievalExperiment --live --phase N --out D:/tmp/live-geoapify-12.3C1C \
  --centres D:/tmp/live-geoapify-12.3C1/raw --measured-remaining R --read-at <ISO time of the dashboard reading>
# after each phase: read the dashboard, then
java -cp "$CP" com.tripsync.places.experiment.RetrievalExperiment --confirm-phase N --used-before U --used-after V --out D:/tmp/live-geoapify-12.3C1C
java -cp "$CP" com.tripsync.places.experiment.RetrievalExperiment --status --out D:/tmp/live-geoapify-12.3C1C
```

**Dashboard procedure:** before phase 1 read credits used and remaining (note the time); after each phase read used again, confirm with
`--confirm-phase`; the delta must fall inside the ledger's min-max range, otherwise stop. The consumption of the earlier 40-credit run
must be read first, because it is still unverified.

**Evaluation (offline, no requests)** `com.tripsync.planning.RetrievalExperimentEvaluation --control <raw> --centres <raw> [--experiment <dir>] --out <report.md>
[--sheet-dir <dir> --seed N]`, then `--score-relevance labelled.csv --key relevance-key.json`.
Reference lists and their SHA-256 stay frozen; each reference is classified landmark or museum (field `interest`), and recall is reported
separately for each; **source recall** (in the answers) and **final recall** (in the selected set) are separate; variants are compared on
equivalent reference sets (only references whose city was queried by both arms); results are pooled and per destination; a destination is
sparse only when it is small by nature, never merely because one request returned fewer than 20. Thresholds are NOT lowered:
landmark source recall >= 60%, usable >= 15 of 20, minor-memorial share <= 20%, blind relevance >= 80%, <= 3 credits per interest;
museums source recall >= 60%. Unmeasured criteria (blind relevance until a human labels the sheet) keep the verdict PENDING, never PASS.
Limitations: the reference lists were written by the same author as the strategies (independence is limited); the relevance audit so far
had a single reviewer; the sheet shuffles and anonymises candidates for a later blind review.
Not verified until run: the provider's rect corner order, the cost of limits above 20, the cost of zero-result answers and the
order of filter-only requests.

## 5. Controlled recovery after one transport timeout (Phase 12.3C.1D) — built and tested offline, NOT executed

Paris phase 1 stopped after L1 (OK, 20 places, 1 credit) and a TIMEOUT of L2 (10 s limit, billing unknown, counted 0 to 1). Nothing else was
sent. The stopped ledger is evidence and is never edited by hand.

**Transport (experiment only, production unchanged):** one 30 s deadline for headers and body together; the size cap is enforced while
reading (never more than cap + 1 byte requested; a declared length above the cap is refused before reading); every request records its
elapsed time with a monotonic clock, also when it failed.

**Recovery rules** (`--live --recover-timeout`): only a stop whose reason is exactly `REQUEST_FAILED:TIMEOUT` on `paris-L2` can be recovered, once,
with a second explicit authorisation (`TRIPSYNC_LIVE_VALIDATION_RECOVERY=geoapify-paris-l2-timeout-recovery-12-credits` besides the main approval),
a fresh dashboard reading taken after the original run (<= 20 minutes old, >= 340 remaining, and explained by the original run: with an original
reading R0 of 2,960 the fresh one must be 2,958 or 2,959), and the original reading. The original ledger, matrix hash, destination digest, frozen reference
hash and global marker are verified and kept; the stop is appended to `stopHistory`; the timed-out request stays counted at its worst case; successful
requests are never repeated; the replacement is a separate entry `paris-L2#2` with its own saved answer; at most 12 additional credits (L2' 1, L3 2, L4 3,
Shopping 1, Nightlife 1, four quadrants 4); the global cap of 40 still applies; a second timeout, any other stop reason, a second recovery, a held lock or a
malformed, unattributed or out-of-area answer is final. Nothing is automatic and there are no retries.

**Credits:** counted so far 1 to 2; recovery worst case 12 more; Paris worst case 14 (13 approved + the possibly billed timeout); all four phases worst case 38 of 40.
Dashboard: before the recovery used 41 or 42 (remaining 2,959 or 2,958); after it at most 54 used. Confirm with `--confirm-phase 1 --used-before 40 --used-after V`.

```
export TRIPSYNC_LIVE_VALIDATION_APPROVAL=geoapify-retrieval-experiment-37-credits
export TRIPSYNC_LIVE_VALIDATION_RECOVERY=geoapify-paris-l2-timeout-recovery-12-credits   # GEOAPIFY_API_KEY from the environment
java -cp "$CP" com.tripsync.places.experiment.RetrievalExperiment --live --recover-timeout --phase 1 --out D:/tmp/live-geoapify-12.3C1D \
  --centres D:/tmp/live-geoapify-12.3C1/raw --measured-remaining <FRESH> --read-at <ISO time of the fresh reading> \
  --original-remaining 2960 --original-read-at 2026-12-09T17:49:00Z
java -cp "$CP" com.tripsync.places.experiment.RetrievalExperiment --confirm-phase 1 --used-before 40 --used-after <V> --out D:/tmp/live-geoapify-12.3C1D
```

**Evidence safety:** before a recovery the stopped ledger is copied byte for byte to `ledger.pre-recovery.json` (never replaced; its existence refuses a second recovery), and the replacement `paris-L2#2` is written as SENT in the same atomic save as the recovery record, so a crash right after it leaves an interrupted experiment (refused, evaluated offline), not a wasted recovery. Also copy the whole `D:\tmp\live-geoapify-12.3C1D` folder before running. The fresh dashboard reading must be taken after the original run ended (the harness can only check it is after the run started; this is on the operator). The frozen reference hash is a code constant, not stored in the ledger.
