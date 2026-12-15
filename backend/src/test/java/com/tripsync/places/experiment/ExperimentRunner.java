package com.tripsync.places.experiment;

import com.tripsync.places.CandidateProvider.DestinationMatch;
import com.tripsync.places.GeoapifyCandidates;
import com.tripsync.places.experiment.ExperimentLedger.State;
import com.tripsync.places.experiment.ExperimentPlan.City;
import com.tripsync.places.experiment.ExperimentPlan.Step;
import com.tripsync.places.experiment.ExperimentRequests.Rect;
import com.tripsync.planning.DestinationRules;
import com.tripsync.planning.DestinationRules.Resolution;
import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Stream;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Runs one phase of the retrieval experiment, or refuses. All safeguards live here: authorisation, measured quota,
 * dashboard confirmation of the previous phase, a hard credit cap counted conservatively BEFORE every request, pacing,
 * no retry, a stop at the first anomaly with no way to continue, protection against running anything twice, and a key
 * scan of every file written. The network is the {@link ExperimentTransport}; the key never appears in a body, a log
 * line or a file.
 */
public final class ExperimentRunner {

    public static final String APPROVAL_VARIABLE = "TRIPSYNC_LIVE_VALIDATION_APPROVAL";
    public static final String APPROVAL_VALUE = "geoapify-retrieval-experiment-37-credits";
    public static final String KEY_VARIABLE = "GEOAPIFY_API_KEY";
    public static final URI PLACES = URI.create("https://api.geoapify.com/v2/places");
    static final Duration QUOTA_READ_MAX_AGE = Duration.ofMinutes(20);
    static final int PLAN_ALLOWANCE = 3_000;
    static final String STARTED_MARKER = "experiment-started.marker";
    /** The experimental request deadline (headers and body together); production transport is not touched. */
    public static final Duration EXPERIMENT_DEADLINE = Duration.ofSeconds(30);
    public static final String RECOVERY_VARIABLE = "TRIPSYNC_LIVE_VALIDATION_RECOVERY";
    public static final String RECOVERY_APPROVAL_VALUE = "geoapify-paris-l2-timeout-recovery-12-credits";
    static final String RECOVERABLE_ID = "paris-L2";
    static final String RECOVERABLE_STOP = "REQUEST_FAILED:TIMEOUT";
    /** The remaining Paris authorisation: the replacement L2 plus L3, L4, Shopping, Nightlife and four quadrants. */
    static final int RECOVERY_MAX_ADDITIONAL = 12;
    static final String FROZEN_REFERENCES_SHA256 = "f24eaef1223a66491d922237abfe8e4744851e2f9fa8ffca2f5d5a1fe4a85d5a";
    /** Monotonic time source for request latency; a test replaces it. */
    static volatile java.util.function.LongSupplier nanoClock = System::nanoTime;
    private static final double RADIUS_TOLERANCE_METERS = 100;
    private static final JsonMapper JSON = JsonMapper.builder().build();

    public record Centre(double latitude, double longitude) {
    }

    /** Everything a live phase needs; built from the environment and the arguments, or by a test. */
    public record Config(String approval, String apiKey, Path out, Path repositoryRoot, Path centres, Duration pacing,
            URI places, int phase, Integer measuredRemaining, Instant readAt, boolean noUsageToday, Clock clock) {
        @Override
        public String toString() { // never print the key
            return "Config[phase=" + phase + ", out=" + out + "]";
        }
    }

    /** The authorised replacement of the one timed-out request, with the readings that justify it. */
    record Recovery(String timedOutId, int originalRemaining, Instant originalReadAt) {
    }

    /** What a phase did. */
    public record Result(int requests, int creditsMin, int creditsMax, String stopReason, boolean phaseExecuted) {
    }

    /** Sleeping is a seam so that tests can check the pacing without waiting. */
    public interface Sleeper {
        void sleep(long millis) throws InterruptedException;
    }

    private ExperimentRunner() {
    }

    // ---- saved destination resolution ----------------------------------------------------------------------------

    /** Loads the saved geocoding answers of the four cities; each must still resolve to exactly the intended city. */
    public static Map<String, Centre> loadCentres(Path dir) throws IOException {
        Map<String, Centre> centres = new LinkedHashMap<>();
        for (City city : ExperimentPlan.CITIES) {
            Path file = dir.resolve(city.label() + "-geocoding.json");
            if (!Files.isRegularFile(file)) {
                throw new IllegalArgumentException("REFUSED: the saved geocoding answer of " + city.label() + " is missing.");
            }
            List<DestinationMatch> matches = GeoapifyCandidates.destinations(Files.readAllBytes(file));
            if (!(DestinationRules.resolve(city.name(), city.country(), matches) instanceof Resolution.Found found)) {
                throw new IllegalArgumentException("REFUSED: the saved answer of " + city.label() + " no longer resolves.");
            }
            centres.put(city.label(), new Centre(found.centre().latitude(), found.centre().longitude()));
        }
        return centres;
    }

    /** A digest of the saved geocoding files: a later phase refuses to run on different ones. */
    public static String centresDigest(Path dir) throws IOException {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            for (City city : ExperimentPlan.CITIES) {
                digest.update(Files.readAllBytes(dir.resolve(city.label() + "-geocoding.json")));
            }
            return HexFormat.of().formatHex(digest.digest());
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    // ---- dry run -------------------------------------------------------------------------------------------------

    /** The plan as text, per phase, with the exact commands. Sends nothing, reads no key. */
    public static String plan(Map<String, Centre> centres) {
        StringBuilder text = new StringBuilder("Retrieval experiment plan (nothing is sent in a dry run)\n");
        text.append("matrix hash: ").append(ExperimentPlan.hash()).append("\n");
        for (int phase = 1; phase <= ExperimentPlan.phases(); phase++) {
            List<Step> steps = ExperimentPlan.phase(phase);
            text.append("Phase ").append(phase).append(" (").append(steps.get(0).city().label()).append("), worst case ")
                    .append(ExperimentPlan.worstCredits(steps)).append(" credits\n");
            for (Step s : steps) {
                text.append("  ").append(s.id()).append(": ").append(s.variant()).append(", ").append(s.categories().size())
                        .append(" categories, named, ").append(s.quadrant() == null ? "circle " + ExperimentPlan.RADIUS_METERS
                                + " m" : "square " + s.quadrant()).append(", bias ").append(s.bias().name().toLowerCase(Locale.ROOT))
                        .append(", limit ").append(s.limit()).append(" -> ").append(s.worstCredits()).append(" credit(s)\n");
            }
        }
        text.append("Total worst case: ").append(ExperimentPlan.worstCredits(ExperimentPlan.steps())).append(" credits (cap ")
                .append(ExperimentPlan.MAX_CREDITS).append(", planned ").append(ExperimentPlan.PLANNED_CREDITS)
                .append("). Geocoding: 0 (saved resolution reused: ").append(centres.keySet()).append(").\n");
        return text.toString();
    }

    // ---- live phase ----------------------------------------------------------------------------------------------

    public static Result runPhase(Config config, ExperimentTransport transport, Sleeper sleeper)
            throws IOException, InterruptedException {
        refuseUnless(config.approval() != null && APPROVAL_VALUE.equals(config.approval()),
                "Missing approval: set " + APPROVAL_VARIABLE + " to the value the user approved.");
        refuseUnless(config.apiKey() != null && !config.apiKey().isBlank() && !config.apiKey().contains("replace_me"),
                KEY_VARIABLE + " is not set in the environment.");
        refuseUnless(config.phase() >= 1 && config.phase() <= ExperimentPlan.phases(), "Unknown phase.");
        refuseUnless(config.places() != null && (("https".equals(config.places().getScheme())
                && "api.geoapify.com".equals(config.places().getHost())) || isLoopback(config.places())),
                "The key is only ever sent to https://api.geoapify.com.");
        Path out = realish(config.out());
        refuseUnless(!out.startsWith(realish(config.repositoryRoot())),
                "The output directory must be outside the repository.");
        Map<String, Centre> centres = loadCentres(config.centres());
        String digest = centresDigest(config.centres());
        List<Step> steps = ExperimentPlan.phase(config.phase());
        boolean existing = Files.exists(out.resolve(ExperimentLedger.FILE));
        refuseUnless(existing || config.phase() == 1, "Phase 1 must run first.");
        refuseUnless(existing || !Files.exists(out) || isEmpty(out), "A new experiment needs a new or empty directory.");
        // Nothing is created until every refusal that does not need the ledger has been made.
        // First every refusal that can be made without touching the disk; then the lock; then the same checks again
        // under the lock, against the ledger as it is by then.
        ExperimentLedger before = existing ? ExperimentLedger.open(out, ExperimentPlan.hash(), digest,
                Instant.now(config.clock()).toString()) : null;
        preflight(config, before, steps);
        // The credit cap is global to the saved destinations, not to one output directory: a second experiment against the
        // same centres is refused, so a fresh --out cannot be used to spend the cap again.
        Path marker = config.centres().resolve(STARTED_MARKER);
        if (Files.exists(marker)) {
            refuseUnless(Files.readString(marker, StandardCharsets.UTF_8).strip().equals(out.toString()),
                    "An experiment was already started for these saved destinations (" + marker.getFileName() + "): the "
                    + ExperimentPlan.MAX_CREDITS + "-credit cap is global. Anything further needs a new written approval.");
        }
        Files.createDirectories(out.resolve("raw"));
        Path lock = out.resolve("run.lock");
        try {
            Files.createFile(lock);
        } catch (java.nio.file.FileAlreadyExistsException e) {
            throw new IllegalArgumentException("REFUSED: another run is active, or one crashed: inspect with --status; "
                    + "an interrupted experiment is evaluated offline, not resumed.");
        }
        try {
            if (!Files.exists(marker)) {
                Files.writeString(marker, out.toString(), StandardCharsets.UTF_8);
            }
            ExperimentLedger ledger = ExperimentLedger.open(out, ExperimentPlan.hash(), digest,
                    Instant.now(config.clock()).toString());
            preflight(config, ledger, steps);
            return execute(config, transport, sleeper, ledger, centres, steps, out, null);
        } finally {
            Files.deleteIfExists(lock);
        }
    }

    /** The refusals that depend on the ledger and the quota. Side-effect free. */
    private static void preflight(Config config, ExperimentLedger ledger, List<Step> steps) {
        if (ledger != null) {
            refuseUnless(!ledger.stopped(), "The experiment was stopped (" + ledger.stopReason() + "): it is never continued. "
                    + "Evaluate it offline; anything further needs a new approval and a new directory.");
            refuseUnless(!ledger.inFlight(), "A request has no recorded outcome: the experiment was interrupted. "
                    + "Evaluate it offline; it is not resumed.");
            refuseUnless(!ledger.executed(config.phase()), "Phase " + config.phase() + " was already executed.");
            refuseUnless(steps.stream().noneMatch(s -> ledger.attempted(s.id())), "A request of this phase was already attempted.");
        }
        if (config.phase() > 1) {
            refuseUnless(ledger != null && ledger.executed(config.phase() - 1) && ledger.confirmed(config.phase() - 1),
                    "Phase " + (config.phase() - 1) + " must be executed and its dashboard consumption confirmed first.");
        }
        checkQuota(config, ledger, ExperimentPlan.worstCredits(steps));
    }

    private static Result execute(Config config, ExperimentTransport transport, Sleeper sleeper, ExperimentLedger ledger,
            Map<String, Centre> centres, List<Step> steps, Path out, Recovery recovery)
            throws IOException, InterruptedException {
        Instant lastSent = null;
        int requests = 0;
        for (Step step : steps) {
            boolean replacement = recovery != null && step.id().equals(recovery.timedOutId());
            String entryId = replacement ? step.id() + "#2" : step.id();
            String fileName = replacement ? step.attemptFileName() : step.fileName();
            if (recovery != null && !replacement && ledger.entries().stream()
                    .anyMatch(e -> e.id().equals(step.id()) && e.state() == State.OK)) {
                continue; // a successful request is never repeated
            }
            if (ledger.creditsMax() + step.worstCredits() > ExperimentPlan.MAX_CREDITS) {
                ledger.stop("CREDIT_CAP");
                return new Result(requests, ledger.creditsMin(config.phase()), ledger.creditsMax(config.phase()),
                        "CREDIT_CAP", false);
            }
            Centre centre = centres.get(step.city().label());
            byte[] body = ExperimentRequests.body(step, centre.latitude(), centre.longitude(), ExperimentPlan.RADIUS_METERS);
            if (lastSent != null) {
                long wait = config.pacing().toMillis() - Duration.between(lastSent, Instant.now(config.clock())).toMillis();
                if (wait > 0) {
                    sleeper.sleep(wait);
                }
            }
            if (!replacement) {
                ledger.sent(entryId, step.phase(), step.worstCredits()); // counted at its worst case BEFORE the request
            } // (the replacement was written as SENT, atomically, together with the recovery record)
            lastSent = Instant.now(config.clock());
            requests++;
            byte[] answer;
            long started = nanoClock.getAsLong();
            try {
                answer = transport.post(config.places(), body, config.apiKey());
            } catch (ExperimentTransport.TransportException e) {
                long failedAfter = (nanoClock.getAsLong() - started) / 1_000_000;
                ledger.outcome(entryId, State.FAILED, 0, step.worstCredits(), 0, 0, e.category(), failedAfter);
                ledger.stop("REQUEST_FAILED:" + e.category());
                return result(ledger, config.phase(), requests, "REQUEST_FAILED:" + e.category());
            }
            long elapsed = (nanoClock.getAsLong() - started) / 1_000_000;
            String text = new String(answer, StandardCharsets.UTF_8);
            boolean leaked = text.contains(config.apiKey());
            if (leaked) {
                text = text.replace(config.apiKey(), "[REDACTED]");
            }
            Files.writeString(out.resolve("raw").resolve(fileName), text, StandardCharsets.UTF_8);
            Check check = validate(step, centre, answer);
            int min = (check.returned() + 19) / 20;
            int max = Math.max(1, min); // a zero-result request may or may not cost a credit: counted as one
            ledger.outcome(entryId, check.stop() == null ? State.OK : State.FAILED, min, max, check.returned(),
                    check.outOfCircle(), check.stop() == null ? "" : check.stop(), elapsed);
            String stop = leaked ? "KEY_IN_ANSWER" : check.stop();
            if (stop == null && ledger.creditsMax() > ExperimentPlan.MAX_CREDITS) {
                stop = "CREDIT_CAP";
            }
            if (stop != null) {
                ledger.stop(stop);
                assertNoKey(out, config.apiKey());
                return result(ledger, config.phase(), requests, stop);
            }
        }
        assertNoKey(out, config.apiKey());
        // After a recovery the phase's reference reading stays the ORIGINAL one: the dashboard delta of the phase is
        // measured from the reading taken before its first request.
        ledger.markExecuted(config.phase(), recovery == null ? config.measuredRemaining() : recovery.originalRemaining(),
                (recovery == null ? config.readAt() : recovery.originalReadAt()).toString());
        return new Result(requests, ledger.creditsMin(config.phase()), ledger.creditsMax(config.phase()), null, true);
    }

    // ---- controlled recovery after ONE transport timeout ---------------------------------------------------------

    /**
     * Continues a phase-1 experiment that stopped on a transport TIMEOUT of {@code paris-L2}, once, and only with a
     * second explicit authorisation, a fresh dashboard reading and the reading taken before the original run. The
     * original ledger, its timeout, matrix hash, destination digest, reference hash and the global marker are kept; the
     * timed-out request stays counted at its worst case; successful requests are never repeated; the replacement is a
     * separate entry ({@code paris-L2#2}) with its own saved answer. Any other stop reason, a second recovery, or a
     * second timeout is final. Nothing is automatic.
     */
    public static Result recoverAfterTimeout(Config config, String recoveryApproval, int originalRemaining,
            Instant originalReadAt, ExperimentTransport transport, Sleeper sleeper) throws IOException, InterruptedException {
        refuseUnless(originalReadAt != null, "The reading taken before the original run is required.");
        refuseUnless(RECOVERY_APPROVAL_VALUE.equals(recoveryApproval), "Missing recovery approval: set " + RECOVERY_VARIABLE
                + " to the value the user approved for this recovery.");
        refuseUnless(APPROVAL_VALUE.equals(config.approval()), "Missing approval: set " + APPROVAL_VARIABLE
                + " to the value the user approved.");
        refuseUnless(config.apiKey() != null && !config.apiKey().isBlank() && !config.apiKey().contains("replace_me"),
                KEY_VARIABLE + " is not set in the environment.");
        refuseUnless(config.phase() == 1, "Only phase 1 can be recovered.");
        refuseUnless(config.places() != null && (("https".equals(config.places().getScheme())
                && "api.geoapify.com".equals(config.places().getHost())) || isLoopback(config.places())),
                "The key is only ever sent to https://api.geoapify.com.");
        Path out = realish(config.out());
        refuseUnless(!out.startsWith(realish(config.repositoryRoot())), "The output directory must be outside the repository.");
        loadCentres(config.centres());
        refuseUnless(referencesSha256().equals(FROZEN_REFERENCES_SHA256), "The frozen reference list changed.");
        String digest = centresDigest(config.centres());
        refuseUnless(Files.exists(out.resolve(ExperimentLedger.FILE)), "There is no experiment to recover in this directory.");
        Path marker = config.centres().resolve(STARTED_MARKER);
        refuseUnless(Files.exists(marker) && Files.readString(marker, StandardCharsets.UTF_8).strip().equals(out.toString()),
                "The global experiment marker does not belong to this experiment.");
        Path lock = out.resolve("run.lock");
        try {
            Files.createFile(lock);
        } catch (java.nio.file.FileAlreadyExistsException e) {
            throw new IllegalArgumentException("REFUSED: another run is active, or one crashed: inspect with --status.");
        }
        try {
            ExperimentLedger ledger = ExperimentLedger.open(out, ExperimentPlan.hash(), digest,
                    Instant.now(config.clock()).toString());
            List<Step> steps = recoveryPreflight(config, ledger, originalRemaining, originalReadAt);
            Map<String, Centre> centres = loadCentres(config.centres());
            // The stopped ledger is copied byte for byte BEFORE anything changes; an existing snapshot is never replaced.
            try {
                Files.copy(out.resolve(ExperimentLedger.FILE), out.resolve("ledger.pre-recovery.json"));
            } catch (java.nio.file.FileAlreadyExistsException e) {
                throw new IllegalArgumentException("REFUSED: a pre-recovery snapshot already exists: the one recovery was used.");
            }
            Step replacementStep = steps.stream().filter(st -> st.id().equals(RECOVERABLE_ID)).findFirst().orElseThrow();
            ledger.recover(RECOVERABLE_ID, config.measuredRemaining(), config.readAt().toString(), originalRemaining,
                    originalReadAt.toString(), Instant.now(config.clock()).toString(), RECOVERABLE_ID + "#2",
                    replacementStep.worstCredits());
            return execute(config, transport, sleeper, ledger, centres, steps, out,
                    new Recovery(RECOVERABLE_ID, originalRemaining, originalReadAt));
        } finally {
            Files.deleteIfExists(lock);
        }
    }

    /** Side-effect free: every condition under which a recovery is allowed; returns the steps still to send. */
    private static List<Step> recoveryPreflight(Config config, ExperimentLedger ledger, int originalRemaining,
            Instant originalReadAt) {
        List<ExperimentLedger.Entry> entries = ledger.entries();
        refuseUnless(ledger.stopped() && RECOVERABLE_STOP.equals(ledger.stopReason()),
                "Only a stop caused by a transport timeout can be recovered (this one: " + ledger.stopReason() + ").");
        refuseUnless(ledger.recoveries() == 0, "The one authorised recovery was already used: a second timeout is final.");
        refuseUnless(!ledger.inFlight(), "A request has no recorded outcome: the experiment was interrupted, not timed out.");
        refuseUnless(!ledger.executed(1), "Phase 1 was already executed.");
        List<Step> remaining = ExperimentPlan.phase(1).stream().filter(step -> entries.stream()
                .noneMatch(e -> e.id().equals(step.id()) && e.state() == State.OK)).toList();
        int additional = ExperimentPlan.worstCredits(remaining);
        refuseUnless(additional <= RECOVERY_MAX_ADDITIONAL, "The remaining Paris requests would cost " + additional
                + " credits; at most " + RECOVERY_MAX_ADDITIONAL + " additional are authorised.");
        refuseUnless(ledger.creditsMax() + additional <= ExperimentPlan.MAX_CREDITS, "The cumulative credit cap would be exceeded.");
        ExperimentLedger.Entry last = entries.isEmpty() ? null : entries.get(entries.size() - 1);
        refuseUnless(last != null && last.id().equals(RECOVERABLE_ID) && last.state() == State.FAILED
                && "TIMEOUT".equals(last.note()), "The last request is not the timed-out " + RECOVERABLE_ID + ".");
        refuseUnless(entries.subList(0, entries.size() - 1).stream().allMatch(e -> e.state() == State.OK),
                "An earlier request did not succeed: nothing here is recoverable.");
        refuseUnless(!ledger.attempted(RECOVERABLE_ID + "#2"), "The replacement was already attempted.");
        // Readings: the one before the original run, and a fresh one taken after it.
        Instant created = Instant.parse(ledger.createdAt());
        refuseUnless(!originalReadAt.isAfter(created), "The original reading must predate the original run.");
        refuseUnless(config.readAt() != null && config.readAt().isAfter(created), "The fresh reading must be taken after the "
                + "original run (" + created + ").");
        checkQuota(config, null, additional);
        refuseUnless(originalRemaining <= PLAN_ALLOWANCE && originalRemaining >= config.measuredRemaining(),
                "The original reading is inconsistent with the fresh one.");
        int lowest = originalRemaining - ledger.creditsMax(1);
        int highest = originalRemaining - ledger.creditsMin(1);
        refuseUnless(config.measuredRemaining() >= lowest && config.measuredRemaining() <= highest, "The fresh remaining quota ("
                + config.measuredRemaining() + ") is outside what the original run can explain (" + lowest + " to " + highest
                + "): something else used the key, or the cost model is wrong. Nothing was sent.");
        return remaining;
    }

    /** The frozen hash is a code constant (not stored in the ledger): changing it takes a visible code change. */
    static String referencesSha256() {
        try (java.io.InputStream in = ExperimentRunner.class.getResourceAsStream("/candidate-eval/references.json")) {
            if (in == null) {
                return "missing";
            }
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(in.readAllBytes()));
        } catch (IOException | java.security.NoSuchAlgorithmException e) {
            return "unreadable";
        }
    }

    private static Result result(ExperimentLedger ledger, int phase, int requests, String stop) {
        return new Result(requests, ledger.creditsMin(phase), ledger.creditsMax(phase), stop, false);
    }

    // ---- the answer checks (stop conditions) ---------------------------------------------------------------------

    record Check(int returned, int outOfCircle, String stop) {
    }

    /**
     * Every stop condition that can be read from an answer. A square request legitimately returns places in the corners
     * of the square beyond the circle: those are COUNTED here and removed by the evaluation (never silently kept); a
     * place outside the square itself, or outside the circle for a circle request, stops the experiment.
     */
    static Check validate(Step step, Centre centre, byte[] answer) {
        JsonNode features;
        try {
            JsonNode root = JSON.readTree(answer);
            features = root != null && root.isObject() ? root.get("features") : null;
        } catch (RuntimeException e) {
            return new Check(0, 0, "MALFORMED_JSON");
        }
        if (features == null || !features.isArray()) {
            return new Check(0, 0, "MALFORMED_SHAPE");
        }
        int returned = features.size();
        // An empty answer is anomalous for a large city and always for a square (a wrong rect corner order would look
        // exactly like this); only the declared sparse destination may legitimately return nothing.
        if (returned == 0 && (step.quadrant() != null
                || step.city().destinationClass() == ExperimentPlan.DestinationClass.LARGE)) {
            return new Check(0, 0, "EMPTY_ANSWER");
        }
        if (returned > step.limit()) {
            return new Check(returned, 0, "ANSWER_LARGER_THAN_ASKED");
        }
        Rect rect = step.quadrant() == null ? null : ExperimentRequests.quadrant(centre.latitude(), centre.longitude(),
                ExperimentPlan.RADIUS_METERS, step.quadrant());
        int outside = 0;
        String stop = null;
        for (JsonNode feature : features) {
            JsonNode properties = feature.isObject() ? feature.get("properties") : null;
            if (properties == null || !properties.isObject()) {
                stop = stop == null ? "MALFORMED_FEATURE" : stop;
                continue;
            }
            JsonNode attribution = properties.path("datasource").path("attribution");
            if (!attribution.isString() || attribution.asString().isBlank()) {
                stop = stop == null ? "MISSING_ATTRIBUTION" : stop;
            }
            JsonNode lat = properties.get("lat");
            JsonNode lon = properties.get("lon");
            if (lat == null || lon == null || !lat.isNumber() || !lon.isNumber()) {
                stop = stop == null ? "MALFORMED_FEATURE" : stop;
                continue;
            }
            JsonNode country = properties.get("country_code");
            if (country == null || !country.isString()
                    || !country.asString().equalsIgnoreCase(step.city().country())) {
                stop = stop == null ? "WRONG_COUNTRY" : stop;
            }
            if (Math.abs(lat.asDouble()) > 90 || Math.abs(lon.asDouble()) > 180) {
                stop = stop == null ? "MALFORMED_FEATURE" : stop;
                continue;
            }
            double distance = ExperimentRequests.distance(centre.latitude(), centre.longitude(), lat.asDouble(), lon.asDouble());
            boolean beyond = distance > ExperimentPlan.RADIUS_METERS + RADIUS_TOLERANCE_METERS;
            if (rect == null) {
                if (beyond) {
                    stop = stop == null ? "FEATURE_OUTSIDE_CIRCLE" : stop;
                }
            } else {
                if (!rect.contains(lat.asDouble(), lon.asDouble())) {
                    stop = stop == null ? "FEATURE_OUTSIDE_SQUARE" : stop;
                }
                outside += beyond ? 1 : 0;
            }
        }
        return new Check(returned, outside, stop);
    }

    // ---- quota and dashboard -------------------------------------------------------------------------------------

    private static void checkQuota(Config config, ExperimentLedger ledger, int phaseWorst) {
        Integer remaining = config.measuredRemaining();
        refuseUnless(remaining != null && config.readAt() != null, "Pass the remaining credits read on the Geoapify "
                + "dashboard (--measured-remaining) and the time you read them (--read-at). The plan's allowance is never a substitute.");
        refuseUnless(remaining >= ExperimentPlan.MIN_REMAINING_CREDITS && remaining >= phaseWorst + ExperimentPlan.RESERVE_CREDITS,
                "The measured remaining quota must be at least " + ExperimentPlan.MIN_REMAINING_CREDITS
                        + " credits and leave the " + ExperimentPlan.RESERVE_CREDITS + "-credit reserve untouched.");
        refuseUnless(remaining <= PLAN_ALLOWANCE, "The measured remaining quota cannot exceed the daily allowance.");
        refuseUnless(remaining != PLAN_ALLOWANCE || config.noUsageToday(), "A reading equal to the daily allowance looks "
                + "like the allowance, not a measurement: pass --dashboard-shows-no-usage-today only if the dashboard does.");
        Instant now = Instant.now(config.clock());
        refuseUnless(!config.readAt().isAfter(now.plusSeconds(60)) && Duration.between(config.readAt(), now)
                .compareTo(QUOTA_READ_MAX_AGE) <= 0, "The dashboard reading must be at most "
                + QUOTA_READ_MAX_AGE.toMinutes() + " minutes old.");
        if (config.phase() > 1) {
            int previous = config.phase() - 1;
            int before = ledger.measuredRemaining(previous);
            Instant read = ledger.readAt(previous).isEmpty() ? null : Instant.parse(ledger.readAt(previous));
            if (read != null && read.atZone(ZoneOffset.UTC).toLocalDate().equals(now.atZone(ZoneOffset.UTC).toLocalDate())) {
                refuseUnless(remaining <= before - ledger.confirmedDelta(previous), "The remaining quota is higher than "
                        + "it can be after the previous phase: the readings are inconsistent. Stop and check the dashboard.");
            }
        }
    }

    /** Records the dashboard's consumption of an executed phase; a mismatch stops the experiment for good. */
    public static void confirmPhase(Path out, int phase, int usedBefore, int usedAfter, Clock clock) throws IOException {
        refuseUnless(usedBefore >= 0 && usedAfter >= usedBefore, "Both dashboard readings are required "
                + "(--used-before, --used-after), non-negative, and the second not below the first. Nothing was changed.");
        Path lock = out.resolve("run.lock");
        refuseUnless(Files.exists(out.resolve(ExperimentLedger.FILE)), "There is no experiment in this directory.");
        try {
            Files.createFile(lock);
        } catch (java.nio.file.FileAlreadyExistsException e) {
            throw new IllegalArgumentException("REFUSED: a run is active or crashed; inspect with --status.");
        }
        try {
            ExperimentLedger ledger = ExperimentLedger.read(out);
            refuseUnless(ledger != null, "There is no experiment in this directory.");
            refuseUnless(!ledger.stopped(), "The experiment was stopped (" + ledger.stopReason() + ").");
            refuseUnless(!ledger.inFlight(), "A request has no recorded outcome: the experiment was interrupted.");
            refuseUnless(ledger.executed(phase), "Phase " + phase + " was not executed.");
            refuseUnless(!ledger.confirmed(phase), "Phase " + phase + " was already confirmed.");
            int delta = usedAfter - usedBefore;
            if (delta < ledger.creditsMin(phase) || delta > ledger.creditsMax(phase)) {
                ledger.stop("DASHBOARD_MISMATCH:phase" + phase + ":delta" + delta + ":counted" + ledger.creditsMin(phase)
                        + "-" + ledger.creditsMax(phase));
                throw new IllegalStateException("STOPPED: the dashboard consumed " + delta + " credits, the experiment counted "
                        + ledger.creditsMin(phase) + " to " + ledger.creditsMax(phase) + ". The cost model is wrong or "
                        + "something else used the key. Nothing more will run.");
            }
            ledger.markConfirmed(phase, usedBefore, usedAfter);
        } finally {
            Files.deleteIfExists(lock);
        }
    }

    /** A text status of an experiment directory. */
    public static String status(Path out) throws IOException {
        ExperimentLedger ledger = ExperimentLedger.read(out);
        if (ledger == null) {
            return "No experiment in " + out + "\n";
        }
        StringBuilder text = new StringBuilder("status: ").append(ledger.stopped() ? "STOPPED (" + ledger.stopReason() + ")"
                : "ACTIVE").append(", in flight: ").append(ledger.inFlight()).append(", credits counted: ")
                .append(ledger.creditsMin()).append(" to ").append(ledger.creditsMax()).append(" of ")
                .append(ExperimentPlan.MAX_CREDITS).append("\n");
        text.append("recoveries used: ").append(ledger.recoveries()).append(" of 1; stops lifted: ")
                .append(ledger.stopHistory()).append("\n");
        for (ExperimentLedger.Entry e : ledger.entries()) {
            text.append("  ").append(e.id()).append(" ").append(e.state()).append(" returned ").append(e.returned())
                    .append(" credits ").append(e.min()).append("-").append(e.max()).append(" elapsed ")
                    .append(e.elapsedMillis() < 0 ? "not recorded" : e.elapsedMillis() + " ms")
                    .append(e.note().isEmpty() ? "" : " (" + e.note() + ")").append("\n");
        }
        for (int phase = 1; phase <= ExperimentPlan.phases(); phase++) {
            text.append("phase ").append(phase).append(": executed=").append(ledger.executed(phase)).append(" confirmed=")
                    .append(ledger.confirmed(phase)).append(" counted ").append(ledger.creditsMin(phase)).append("-")
                    .append(ledger.creditsMax(phase)).append("\n");
        }
        return text.toString();
    }

    // ---- helpers -------------------------------------------------------------------------------------------------

    private static boolean isLoopback(URI uri) {
        return "127.0.0.1".equals(uri.getHost()) || "localhost".equals(uri.getHost());
    }

    /** Absolute, normalised, and with links resolved on the nearest existing ancestor. */
    private static Path realish(Path path) {
        Path absolute = path.toAbsolutePath().normalize();
        Path existing = absolute;
        while (existing != null && !Files.exists(existing)) {
            existing = existing.getParent();
        }
        try {
            return existing == null ? absolute : existing.toRealPath().resolve(existing.relativize(absolute)).normalize();
        } catch (IOException e) {
            return absolute;
        }
    }

    static void refuseUnless(boolean condition, String message) {
        if (!condition) {
            throw new IllegalArgumentException(message.startsWith("REFUSED") ? message : "REFUSED: " + message);
        }
    }

    /** Empty, or holding only an empty {@code raw} folder (what an earlier refused attempt may have left). */
    private static boolean isEmpty(Path directory) throws IOException {
        try (Stream<Path> files = Files.list(directory)) {
            return files.allMatch(f -> f.getFileName().toString().equals("raw") && Files.isDirectory(f) && isNoFiles(f));
        }
    }

    private static boolean isNoFiles(Path directory) {
        try (Stream<Path> files = Files.list(directory)) {
            return files.findAny().isEmpty();
        } catch (IOException e) {
            return false;
        }
    }

    /** The last check: not one byte written contains the key. */
    static void assertNoKey(Path out, String key) throws IOException {
        try (Stream<Path> files = Files.walk(out)) {
            for (Path file : files.filter(Files::isRegularFile).toList()) {
                if (Files.readString(file, StandardCharsets.UTF_8).contains(key)) {
                    throw new IllegalStateException("The key was found in an output file; stop and delete the directory.");
                }
            }
        }
    }
}
