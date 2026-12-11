# Hybrid candidates: Geoapify + Wikidata destination snapshots (Phases 12.3C.1G and 1H)

**Current versions (12.3C.1H):** class policy `wd-classes-2`, query `wd-sparql-2`, ranking `significance-2`, migrations
`V17` and `V18`. Section 7 says what 1H changed.

Status: **implemented, tested offline and run live once (2026-12-11); formally INCOMPLETE** because the human blind
relevance review is pending. Section 8 has the results. If that gate fails, the predefined fallback is B (reduced AI
scope); there is no further provider research cycle.

## 1. Architecture in one page

```
 user request ──► CandidateService ──► Geoapify (unchanged: 1 geocoding + 1 Places request per interest, same credits)
                         │
                         ├──► LandmarkSnapshots.find(...)   our database only: no network, nothing started
                         │        └ FRESH / STALE / EXPIRED / MISSING / MISMATCH / INVALID / UNAVAILABLE
                         ▼
        pools: LANDMARKS = Geoapify sights + snapshot landmarks;  MUSEUMS = Geoapify museums + snapshot museums
                         ▼
        CandidateRules (existing, deterministic): filter, dedupe (provider id, QID, folded name or label + 150 m, trip), rank, select
                         ▼
        CandidateSet (+ landmarkCoverage: SNAPSHOT | STALE_SNAPSHOT | LIMITED | NOT_APPLICABLE)

 operator ──► SnapshotCli (manual, explicit)  ──► ONE Wikidata Query Service request ──► parse ──► validate ──► activate (one transaction)
```

* **Wikidata snapshots** supply landmark and museum discovery; **Geoapify** still supplies every interest, including the
  nearest landmarks and museums. Keeping the Geoapify requests unchanged preserves the credit limits and the Geoapify-only
  behaviour exactly when no snapshot exists, and gives the exact QID duplicate check something to work on.
* **No Wikidata request on the user path.** `WikidataTransport` and the SPARQL endpoint are referenced only from the
  `snapshot` package's command classes (a test scans the source tree for this). The request path reads two tables of our own
  database through `LandmarkSnapshots`.
* **No scheduler, no queue, no endpoint.** Nothing enqueues a refresh when a snapshot is missing. The result says
  `landmarkCoverage = LIMITED` instead, and the model input carries the same word so that no suggestion claims a complete
  survey of the destination's landmarks.
* **Provider-neutral identity.** `FoundPlace` and `Candidate` carry `source` (GEOAPIFY or WIKIDATA), `placeId` (the provider's
  identifier: a Geoapify `place_id` or a QID), `wikidataId` (the QID when known, from either provider), `labels` per language and
  `sitelinks`. `ref` ("p1", "p2"...) stays the only thing the model may return. Geoapify answers contribute their
  `wiki_and_media.wikidata` QID in memory (strict `Q` + digits form); it is never stored.
* **Sitelinks are documentation breadth, not popularity.** They add at most 1.5 to a Wikidata place's score (log scaled, full at
  100 pages) next to category weights of 1 to 3; every Geoapify place has 0 (section 7).
* **Untrusted data.** Labels are cleaned to one line (`TextRules.sanitizeLine`) at ingest and again at read, QIDs and
  coordinates are validated at ingest, in the database CHECKs and again in the reader, and a snapshot whose rows do not match
  its stored checksum is not used.

## 2. Classification policy (`WikidataClassPolicy`, version `wd-classes-2`, query `wd-sparql-2`)

A rule, written before and independently of any evaluation list: *include the generic classes of places a visitor can walk up
to and see, at the level of the kind of place, across cultures and religions; exclude the generic classes that are not such a
place*. Matching is `wdt:P31/wdt:P279*`, so a subclass of a listed class is found too. There is no landmark, destination or
reference entry in production code; a test checks that no query contains any name, alias or city of any evaluation list.

Every identifier below was read on its own Wikidata item page on 2026-12-09 (label as printed there):

| included | | | |
|---|---|---|---|
| Q33506 museum | Q570116 tourist attraction | Q4989906 monument | Q1081138 historic site |
| Q839954 archaeological site | Q23413 castle | Q16560 palace | Q57821 fortification |
| Q24398318 religious building | Q1370598 structure of worship | Q16970 church building | Q2977 cathedral |
| Q163687 basilica | Q44613 monastery | Q160742 abbey | Q44539 temple |
| Q5393308 Buddhist temple | Q845945 Shinto shrine | Q842402 Hindu temple | Q697295 shrine |
| Q32815 mosque | Q34627 synagogue | Q174782 square | Q1107656 garden |
| Q12518 tower | | | |

| excluded (an instance of one of these is left out even if also included) | |
|---|---|
| Q27686 hotel | Q56061 administrative territorial entity |
| Q486972 human settlement | Q15661340 ancient city |
| Q159719 power station | Q55488 railway station |
| Q43501 zoo | Q2281788 public aquarium |

Two guesses made from memory were **wrong** and were caught by the page check: Q160742 is "abbey" (not a Buddhist temple; the
Buddhist temple is Q5393308) and Q93352 is "coast" (not a triumphal arch; no triumphal-arch class is used). A QID is never
written from memory.

World Heritage status (P1435 = Q9259) is **not a way in on its own**: it stays a flag (`heritage`, `unesco`) on places that are
also an instance of a listed class. This drops aggregate listings (a serial "Historic Monuments of ..." item is an instance
of "World Heritage Site" only), at the possible cost of a World Heritage item that has no listed class. That cost is measured
by the acceptance run, not assumed. The missing Kyoto classes of Phase 12.3C.1F are **not** assumed to be the cause of its low
recall: the list is judged on destinations it was not tuned on.

The exclusion is written as `BIND(EXISTS { VALUES ?excluded { ... } ?item wdt:P31/wdt:P279* ?excluded } AS ?isExcluded)` and
`FILTER(!?isExcluded)` (the `BIND(EXISTS{})` form was confirmed on Query Service v2 in 12.3C.1F; the `FILTER` on its boolean is
standard SPARQL but has **not** been run against v2 yet: the acceptance run is its first test, as a dry run that writes nothing).

## 3. Persistence (Flyway `V17__create_destination_snapshots.sql`)

* `activities.location_source` accepts `WIKIDATA` as well as `GEOAPIFY` (constraint replaced in one transaction; existing rows
  untouched and re-validated by the new constraint). `place_id` (512) holds a QID; `place_attribution` (300) holds
  "Wikidata (CC0 1.0)".
* `destination_snapshots`: destination key (the folded `city|country` key already used by the candidate pipeline), source
  (`WIKIDATA` only), status (`ACTIVE` | `PREVIOUS`), centre and radius, `query_version`, `class_policy_version`, languages, endpoint
  host, `fetched_at`, `activated_at`, counts, checksum, licence (`CC0-1.0` only), attribution.
* `snapshot_places`: QID (`Q[1-9][0-9]{0,15}`), latitude, longitude (range CHECKs), kind (`LANDMARK` | `MUSEUM`), sitelinks
  (>= 0), `heritage`, `unesco`, labels (jsonb object by language). **Nothing else**: no Geoapify column exists, and a test
  lists the columns.
* **Atomic activation**: one transaction takes the destination's advisory lock (`pg_try_advisory_xact_lock`: a second refresh
  of the same destination that reaches activation meanwhile fails with `LOCKED` instead of waiting; the lock is taken at
  activation, after the fetch, so two concurrent runs may both have made their one request: do not run two refreshes of one
  destination at once), reads the active snapshot's size, applies the rules, deletes
  the old `PREVIOUS`, demotes `ACTIVE` to `PREVIOUS`, inserts the new `ACTIVE` with its places. Any failure rolls everything
  back. Partial unique indexes make two `ACTIVE` (or two `PREVIOUS`) snapshots of a destination impossible even without
  the lock. Retention: the last valid snapshot plus one previous, nothing older. The previous one is a copy for manual recovery: the reader
  never serves it and there is no rollback command yet.
* Validation (`SnapshotRules`): at least 10 usable places; at most half of the rows dropped; at least half the active
  snapshot's size (a refresh must not silently lose most of what we had); no more rows than the query's `LIMIT` (500); at most a
  tenth of the places outside the radius that was asked (it would reveal a unit or position error of the service). Reaching the query's row limit is reported, not
  refused (rows are cut by documentation breadth, which is also the ranking's order).

`V18__add_snapshot_secondary_classification.sql` adds `snapshot_places.also_landmark` (default `FALSE`, allowed only on a
museum). The checksum covers the metadata that decides serving (destination, centre, radius, versions, languages, fetch
time, count) as well as the rows. It detects damage and hand edits; it is not a signature.

## 4. Snapshot management (explicit, manual)

Run from the packaged application (no endpoint, no scheduler, no background job):

```
java -Dloader.main=com.tripsync.snapshot.SnapshotCli -cp backend.jar org.springframework.boot.loader.launch.PropertiesLauncher \
    refresh --city Lisbon --country PT --lat 38.7077507 --lon -9.1365919 --languages pt,en [--dry-run] [--force] [--save-raw DIR]
```

Commands: `refresh` (fetch, validate, activate), `refresh --dry-run` (fetch and validate, nothing written; the active snapshot
is only read for the regression check), `print-query` (the exact request, no network, no database), `status`.
Options: `--radius-m` (default 8000), `--languages` (up to 6 tags, English is always added), `--fresh-days` (default 30),
`--force` (refresh even if fresh), `--save-raw DIR` (keep the public answer for review), `--replace-location` (replace the
snapshot of a same-named city whose centre is more than 5 km away; without it the refresh fails with
`OTHER_LOCATION_SAME_NAME` and sends nothing). A damaged active snapshot is never treated as fresh: it is fetched again,
removed at activation, and the intact previous copy is kept.

* **Freshness**: 30 days (a fresh snapshot is not requested again unless `--force`); the reader serves a snapshot up to 180
  days old as `STALE` and treats an older one as missing. Both are configurable (`tripsync.snapshots.fresh-for`,
  `tripsync.snapshots.max-stale`).
* **User-Agent** from the environment variable `WIKIDATA_USER_AGENT`, in the form `Name/version (contact)` (Wikimedia asks for
  a contact). It is never printed, logged or stored, and is not in any file of the repository. Use a role mailbox or a public
  project URL as the contact.
* **Database** from the application's own variables (`DB_HOST`, `DB_PORT`, `POSTGRES_DB`, `POSTGRES_USER`,
  `POSTGRES_PASSWORD`), never printed.
* **Bounds**: one request per run, 4 MiB maximum body (enforced while reading), 75 s deadline over headers and body, no
  redirect, no retry, HTTP 429/503 is reported as `RATE_LIMITED` and ends the run. Run several destinations at least 5
  seconds apart (Wikimedia's etiquette): the command never waits or loops by itself.
* **Output**: `outcome=... rows=... places=... rejected=... limitReached=...` and bare categories only; no credential, no
  User-Agent, no answer text, no place name.

## 5. Compatibility

| area | finding |
|---|---|
| Activity persistence | V17 widens the CHECK; `ActivityRequest` already maps the source by enum name, so `WIKIDATA` is accepted and anything else is refused (unchanged). |
| Place search API / maps / routing | Coordinate based; no Geoapify identifier is required. Place search is Geoapify only and unchanged. |
| Candidate validation / AI grounding | `ref` is the only thing returned; the model input now also says `landmarkCoverage` (the one contract change; an existing test was updated). No coordinates, identifiers or credits go to the model. |
| Frontend | `PLACE_SOURCES` allowed only `GEOAPIFY`, so `isPlace` would have rejected a saved `WIKIDATA` location and the **whole activity list** with it. Widened, with a test; the saved-credits line shows "Wikidata (CC0 1.0)" linked to wikidata.org. No UI redesign. |
| Credits | Geoapify requests and credits are unchanged with and without a snapshot (a test). |

## 6. Final live acceptance procedure (run once on 2026-12-11; results in section 8)

Held-out evaluation set `backend/src/test/resources/candidate-eval/heldout-references.json` (SHA-256
`eb30c2db7181213ab249e81a587d2e033daa618a28443eec2818baf0378c0033`, pinned by a test), written before any response of this run
existed and never used to choose the class list: six destinations not used before (Istanbul, Bangkok, Mexico City, Marrakesh,
Prague, Seoul; 8 landmarks and 2 museums each, with approximate centres so no geocoding request or Geoapify credit is needed)
plus four destinations of the frozen list whose Wikidata answers were never examined (Madrid, Rome, Porto, Reykjavik). The
original frozen lists are unchanged (`references.json`, SHA-256 `f24eaef1...5d5a`, pinned by a test). Paris, Lisbon, Kyoto and
Óbidos were examined in 12.3C.1F: they are run only as a **regression** table and count toward no gate.

1. `HybridAcceptance plan --out DIR --jar JAR --raw RAWDIR` writes `acceptance-commands.sh` and the SHA-256 of every query
   (`query-hashes.txt`); save both **before** the first request.
2. Run the script with `WIKIDATA_USER_AGENT` set. **14 requests** (10 held-out + 4 regression), one per destination, dry run,
   6 s apart, no retry, no Geoapify, no Gemini, no billing. It stops at the first failure.
3. `HybridAcceptance evaluate --raw RAWDIR --out report.md --sheet-dir SHEETDIR` parses the saved answers with the **production**
   parser, rules and ranking and measures every gate on the held-out destinations only. An unrun or refused destination makes
   a gate `INCOMPLETE`, never `PASS`. The sheet is anonymised and randomised.
4. A person labels the sheet Y/N (rubric included); `HybridAcceptance score-relevance --labelled FILE --key KEY` gives the relevance share.
5. All gates must pass with the unchanged thresholds. If any fails: **B** (reduced AI scope: the user's own places and
   Geoapify food, shopping, nightlife and nature; no landmark-discovery claim). No threshold is lowered and no further
   provider research is done.

The command, even with `--dry-run`, reads the active snapshot first, so it needs a database migrated to V17 (use an
empty throwaway one, never a development database). `score-relevance` also takes `--key relevance-key.json` and refuses a
file that is not exactly the sheet's rows for all ten held-out destinations.

What the run does and does not show: the final candidates are the snapshot's landmarks and museums through the production
selection, with no Geoapify places (no credit is spent). Geoapify can only add to the source, so SOURCE recall is a lower
bound. The final set is capped at 60 and Geoapify places compete for the slots, so final-set recall is not. The duplicate,
provenance, invented-place and usable-landmark gates are consistency checks, not an independent audit. It is
not a measurement of the full hybrid or of the Geoapify side's noise. The references are written by one author from general
knowledge (limited independence), and Wikidata is notable-by-construction, so a pass does not prove that the suggestions are
good: it clears the pre-registered gates only.

## 7. Phase 12.3C.1H refinement (offline; NOT validated)

**Several interests, one place.** The query also asks whether a museum is an instance of an included class that is a sight
in its own right (every included class except "museum" and "tourist attraction"). Such a museum is offered under museums
when museums are requested, otherwise under landmarks. It is one row and one candidate, and the balance between interests is
unchanged. Wikidata's default-language label (`mul`) is read as the last fallback.

**Ranking `significance-2`** (set from principles before it was measured): nearness at most 0.3 (was 1.0), heritage 0.4
(was 0.1), sitelinks at most 1.5 (was 1.0). The 40% sub-category share no longer applies to the generic labels
(`tourism.sights`, `entertainment.museum`, `heritage.unesco`). When both providers have places for an interest, one supplies
at most two thirds of its first picks. **The two-thirds rule was added after the comparison showed provider places being
crowded out**, so the figures below are not independent evidence.

Saved responses of Phase 12.3C.1F (Paris, Lisbon, Kyoto: the regression destinations, hand-verified matches, pooled
landmarks):

| | previous | revised |
|---|---|---|
| in the source | 13/24 | 13/24 |
| final set, snapshot only | 10/24 | 13/24 |
| final set, merged with saved Geoapify answers | 11/24 | 14/24 |

Museums are unchanged (5/6) and Óbidos is unchanged in both modes. The classification change cannot be measured on these
answers, which have no second-classification flag. A cap of 100 or 200 instead of 60 added at most one reference.

**Duplicates.** Besides the earlier rules, two places of the same sort within 50 m are one when their names (Latin script)
are equal after articles, prepositions and a trailing destination city name are removed, with two or more words left. No
fuzzy matching. Still duplicated: different spellings, different wordings of one institution, and aggregate listings next
to their parts. Wikidata and provider aliases are not requested.

**AI answers (prepared, unwired).** `planning/SuggestionRules` accepts an answer only whole: the exact count, distinct known
references, a day of the trip, `morning`/`afternoon`/`evening`, and no other field.

**Limit for Phase 12.4.** With worst-case long CJK names the model input is 22 KB at the default cap of 60 and 37 KB at 100,
over the 32 KB request limit of the Gemini provider.

## 8. Live acceptance results (2026-12-11)

14 of 14 Wikidata requests completed (dry run, nothing written). Held-out destinations, hand-verified matches:

| gate | result | verdict |
|---|---|---|
| Landmark recall, source / final (>= 60%) | 54/76 = 71.1% / 51/76 = 67.1% | PASS |
| Museum recall, source / final (>= 60%) | 20/21 = 95.2% / 20/21 = 95.2% | PASS |
| Usable, duplicates (frozen definition), coordinates, provenance, invented places, provider failures | consistency checks; one probable duplicate found by hand | PASS |
| Blind human relevance (>= 80%) | not done | **PENDING** |

AI-assisted preliminary relevance (not independent human validation, does not close the gate): 168/180 = 93.3%.

Known weaknesses: final landmark recall below 60% in Prague, Porto, Reykjavik and Rome (the gates are pooled); office
buildings ranked high in some capitals; 8 of 14 answers reached the 500-row limit, effect not analysed.

Next: Phase 12.3C.2, Gemini smoke test (at most 5 requests, synthetic data; `docs/live-validation-12.3B.md`, section 2).
Prepared, not run, needs approval.
