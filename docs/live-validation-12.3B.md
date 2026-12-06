# Phase 12.3B live validation — NOT approved yet

Nothing here may be run without the user's explicit approval of each harness. Both programs live in the **test**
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
